-- UFL Fantasy — 022: draft rankings, queue, pick clock and autopick. (Dec 21 review)
--   * players.draft_rank: overall draft ranking (1 = best), set in Admin → Players.
--   * draft_queue: each team's private wish list, in order.
--   * leagues.draft_clock: seconds per pick (null = no clock). When it runs out, the team gets its
--     top legal queued player, else the best-ranked legal player.
--   * fantasy_teams.autopick: picks for that team as soon as it's up (an absent friend).
--   * No background job: every open draft room calls draft_tick() every few seconds, and the
--     league row lock lets only one of them make the pick.
--   * make_pick() can name the pick it's for, so a click that lands just after the clock runs out
--     (or a commissioner's double tap) can't spill into the next team's pick.
-- Run AFTER 021, BEFORE deploying the app code that uses it. Safe to re-run.

alter table players       add column if not exists draft_rank int;
alter table fantasy_teams add column if not exists autopick boolean not null default false;
alter table leagues       add column if not exists draft_clock int;
alter table leagues       add column if not exists draft_clock_from timestamptz;
alter table leagues       add column if not exists draft_paused boolean not null default false;
alter table leagues drop constraint if exists draft_clock_range;
alter table leagues add constraint draft_clock_range check (draft_clock is null or draft_clock between 30 and 86400);

create table if not exists draft_queue (
  fantasy_team_id uuid not null references fantasy_teams (id) on delete cascade,
  player_id       int  not null references players (id) on delete cascade,
  rank            int  not null,
  primary key (fantasy_team_id, player_id)
);
alter table draft_queue enable row level security;
drop policy if exists "own team read" on draft_queue;
create policy "own team read" on draft_queue for select to authenticated using (can_manage_team(fantasy_team_id));
grant select on draft_queue to authenticated;

-- ---------------------------------------------------------------------------
-- The clock restarts whenever the draft opens or a pick is made. Undoing a pick pauses the draft
-- when a clock or autopick is in use; otherwise the same pick would come straight back.
create or replace function public.draft_clock_on_open() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.draft_status = 'in_progress' and old.draft_status is distinct from 'in_progress' then
    new.draft_clock_from := now();
    if old.draft_status = 'not_started' then new.draft_paused := false; end if;
  end if;
  return new;
end $$;
drop trigger if exists leagues_draft_clock on leagues;
create trigger leagues_draft_clock before update of draft_status on leagues
  for each row execute function public.draft_clock_on_open();

create or replace function public.draft_clock_on_pick() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update leagues l set
    draft_clock_from = now(),
    draft_paused = case when new.player_id is null
      then l.draft_clock is not null or exists (select 1 from fantasy_teams t where t.league_id = l.id and t.autopick)
      else l.draft_paused end
  where l.id = new.league_id;
  return new;
end $$;
drop trigger if exists picks_draft_clock on draft_picks;
create trigger picks_draft_clock after update of player_id on draft_picks
  for each row when (old.player_id is distinct from new.player_id) execute function public.draft_clock_on_pick();

-- ---------------------------------------------------------------------------
-- The pick itself (rules unchanged from 003), shared by make_pick() and draft_tick().
-- The caller has already locked the league and checked permission.
create or replace function public.apply_pick(p_league uuid, p_player int, p_auto boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_league leagues%rowtype;
  v_pick draft_picks%rowtype;
  v_player players%rowtype;
  v_left_after int;
  v_err text;
begin
  select * into v_league from leagues where id = p_league;
  select * into v_pick from draft_picks where league_id = p_league and player_id is null order by overall_pick limit 1;

  select * into v_player from players where id = p_player;
  if not found or v_player.season <> v_league.season then raise exception 'That player isn''t in this league''s season.'; end if;
  if v_player.status = 'released' then raise exception '% has been released by his UFL team.', v_player.full_name; end if;
  if exists (select 1 from roster_spots where league_id = p_league and player_id = p_player) then
    raise exception '% has already been drafted.', v_player.full_name;
  end if;

  select count(*) - 1 into v_left_after from draft_picks
  where league_id = p_league and fantasy_team_id = v_pick.fantasy_team_id and player_id is null;

  v_err := pick_is_legal(v_pick.fantasy_team_id, v_player.position, v_left_after, v_league.settings);
  if v_err is not null then raise exception '%', v_err; end if;

  update draft_picks set player_id = p_player, made_at = now()
  where league_id = p_league and overall_pick = v_pick.overall_pick;

  insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via)
  values (p_league, v_pick.fantasy_team_id, p_player, 'draft');

  insert into transactions (league_id, type, fantasy_team_id, player_id, details, created_by)
  values (p_league, 'draft', v_pick.fantasy_team_id, p_player,
          jsonb_build_object('overall_pick', v_pick.overall_pick, 'round', v_pick.round)
            || case when p_auto then '{"auto": true}'::jsonb else '{}'::jsonb end,
          case when p_auto then null else auth.uid() end);

  if not exists (select 1 from draft_picks where league_id = p_league and player_id is null) then
    update leagues set draft_status = 'done' where id = p_league;
    perform autofill_lineups(p_league);
    perform generate_schedule(p_league);
  end if;
end $$;

drop function if exists public.make_pick(uuid, int);
create or replace function public.make_pick(p_league uuid, p_player int, p_pick int default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_league leagues%rowtype; v_pick draft_picks%rowtype;
begin
  perform require_login();
  select * into v_league from leagues where id = p_league for update;  -- serializes picks
  if not found then raise exception 'League not found.'; end if;
  if v_league.draft_status <> 'in_progress' then raise exception 'The draft isn''t running.'; end if;
  select * into v_pick from draft_picks where league_id = p_league and player_id is null order by overall_pick limit 1;
  if p_pick is not null and p_pick <> v_pick.overall_pick then
    raise exception 'Pick % was already made. The draft has moved on to pick %.', p_pick, v_pick.overall_pick;
  end if;
  if not (can_manage_team(v_pick.fantasy_team_id) or v_league.commissioner_id = auth.uid()) then
    raise exception 'It''s not your pick.';
  end if;
  perform apply_pick(p_league, p_player, false);
end $$;

-- Who autopick would take: first legal player in the queue, else the best-ranked legal player.
-- With no rankings, it fills an empty position first.
create or replace function public.auto_pick_choice(p_league uuid, p_team uuid)
returns int language plpgsql stable security definer set search_path = public as $$
declare v_league leagues%rowtype; v_left int; v_id int;
begin
  select * into v_league from leagues where id = p_league;
  select count(*) - 1 into v_left from draft_picks where league_id = p_league and fantasy_team_id = p_team and player_id is null;

  with legal as (   -- legality depends only on the position
    select e.pos from unnest(enum_range(null::fantasy_pos)) e(pos)
    where pick_is_legal(p_team, e.pos, v_left, v_league.settings) is null
  )
  select p.id into v_id
  from players p
  join legal on legal.pos = p.position
  left join draft_queue q on q.player_id = p.id and q.fantasy_team_id = p_team
  where p.season = v_league.season and p.status <> 'released'
    and not exists (select 1 from roster_spots r where r.league_id = p_league and r.player_id = p.id)
  order by q.rank nulls last, p.draft_rank nulls last,
           exists (select 1 from roster_spots r join players x on x.id = r.player_id
                   where r.fantasy_team_id = p_team and x.position = p.position),
           p.position, p.id
  limit 1;
  return v_id;
end $$;

-- Called by every open draft room. Makes at most one automatic pick; returns true if it did.
create or replace function public.draft_tick(p_league uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_league leagues%rowtype; v_pick draft_picks%rowtype; v_auto boolean; v_player int;
begin
  perform require_login();
  if not is_league_member(p_league) then raise exception 'You''re not in this league.'; end if;
  select * into v_league from leagues where id = p_league for update;
  if v_league.draft_status <> 'in_progress' or v_league.draft_paused then return false; end if;
  select * into v_pick from draft_picks where league_id = p_league and player_id is null order by overall_pick limit 1;
  if not found then return false; end if;
  select autopick into v_auto from fantasy_teams where id = v_pick.fantasy_team_id;
  -- Autopick teams wait 2 seconds so everyone sees the board move; the clock gets 1 second of grace.
  if not ((v_auto and now() >= coalesce(v_league.draft_clock_from, '-infinity') + interval '2 seconds')
       or (v_league.draft_clock is not null
           and now() >= coalesce(v_league.draft_clock_from, now()) + make_interval(secs => v_league.draft_clock + 1))) then
    return false;
  end if;
  v_player := auto_pick_choice(p_league, v_pick.fantasy_team_id);
  if v_player is null then return false; end if;
  perform apply_pick(p_league, v_player, true);
  return true;
end $$;

-- ---------------------------------------------------------------------------
-- Settings
create or replace function public.set_draft_queue(p_team uuid, p_players int[])
returns void language plpgsql security definer set search_path = public as $$
declare v_season int;
begin
  perform require_login();
  if not can_manage_team(p_team) then raise exception 'That''s not your team.'; end if;
  if cardinality(p_players) > 100 then raise exception 'A queue can hold 100 players.'; end if;
  select l.season into v_season from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team;
  if exists (select 1 from unnest(p_players) x where not exists (select 1 from players p where p.id = x and p.season = v_season)) then
    raise exception 'A player in the queue isn''t in this league''s season.';
  end if;
  perform 1 from fantasy_teams where id = p_team for update;  -- two quick saves can't interleave
  delete from draft_queue where fantasy_team_id = p_team;
  insert into draft_queue (fantasy_team_id, player_id, rank)
  select p_team, x.id, min(x.ord) from unnest(p_players) with ordinality x(id, ord) group by x.id;
end $$;

create or replace function public.set_autopick(p_team uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform require_login();
  if not (can_manage_team(p_team) or exists (
    select 1 from fantasy_teams t join leagues l on l.id = t.league_id where t.id = p_team and l.commissioner_id = auth.uid())) then
    raise exception 'That''s not your team.';
  end if;
  update fantasy_teams set autopick = coalesce(p_on, false) where id = p_team;
end $$;

create or replace function public.set_draft_clock(p_league uuid, p_seconds int)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform require_login();
  if p_seconds is not null and p_seconds not between 30 and 86400 then raise exception 'The pick clock can be 30 seconds to 24 hours.'; end if;
  update leagues set draft_clock = p_seconds, draft_clock_from = now()
  where id = p_league and commissioner_id = auth.uid() and draft_status <> 'done';
  if not found then raise exception 'Only the commissioner can change the clock, before the draft ends.'; end if;
end $$;

create or replace function public.set_draft_paused(p_league uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform require_login();
  update leagues set draft_paused = coalesce(p_on, false), draft_clock_from = now()
  where id = p_league and commissioner_id = auth.uid() and draft_status = 'in_progress';
  if not found then raise exception 'Only the commissioner can pause a running draft.'; end if;
end $$;

-- Admin: save the draft ranking for a season, best first. Everyone else becomes unranked.
create or replace function public.admin_set_draft_ranks(p_season int, p_players int[])
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  update players p set draft_rank = x.ord
  from (select s.id, u.ord from (select id from players where season = p_season) s
        left join (select id, min(ord)::int as ord from unnest(p_players) with ordinality z(id, ord) group by id) u on u.id = s.id) x
  where p.id = x.id and p.draft_rank is distinct from x.ord;
  select count(*) into n from players where season = p_season and draft_rank is not null;
  return n;
end $$;

revoke execute on function public.draft_clock_on_open() from public, anon, authenticated;
revoke execute on function public.draft_clock_on_pick() from public, anon, authenticated;
revoke execute on function public.apply_pick(uuid, int, boolean) from public, anon, authenticated;
revoke execute on function public.auto_pick_choice(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.make_pick(uuid, int, int) from public, anon;
revoke execute on function public.draft_tick(uuid) from public, anon;
revoke execute on function public.set_draft_queue(uuid, int[]) from public, anon;
revoke execute on function public.set_autopick(uuid, boolean) from public, anon;
revoke execute on function public.set_draft_clock(uuid, int) from public, anon;
revoke execute on function public.set_draft_paused(uuid, boolean) from public, anon;
revoke execute on function public.admin_set_draft_ranks(int, int[]) from public, anon;
grant execute on function public.make_pick(uuid, int, int) to authenticated;
grant execute on function public.draft_tick(uuid) to authenticated;
grant execute on function public.set_draft_queue(uuid, int[]) to authenticated;
grant execute on function public.set_autopick(uuid, boolean) to authenticated;
grant execute on function public.set_draft_clock(uuid, int) to authenticated;
grant execute on function public.set_draft_paused(uuid, boolean) to authenticated;
grant execute on function public.admin_set_draft_ranks(int, int[]) to authenticated;

select 'ok' as "022 applied";
