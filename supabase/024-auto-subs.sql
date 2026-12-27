-- UFL Fantasy — 024: auto-subs. (Keyes, Dec 27. Modeled on Sleeper's.)
-- A manager pairs a starter with a bench player for one week. If the starter doesn't play, the
-- sub takes his spot.
--   * "Doesn't play" = he has no box score when the week is finalized. There is no UFL inactives
--     feed, so a player who dressed but recorded no stat also counts as not playing.
--   * The swap happens in finalize_week(), before scoring. Finalizing again after a stat fix, or
--     reopening the week, puts the original lineup back first.
--   * Both players lock at the first of their two kickoffs. If neither played, nothing changes.
--   * League settings: auto_subs = how many per team per week (3 if missing, 0 = off);
--     auto_sub_later_only = the sub can't kick off before the starter (off if missing).
-- Run AFTER 023, BEFORE deploying the app code that uses it. Safe to re-run.

create table if not exists auto_subs (
  fantasy_team_id  uuid not null references fantasy_teams (id) on delete cascade,
  week             int  not null,
  starter_id       int  not null references players (id),
  sub_id           int  not null references players (id),
  applied_slot     text,                     -- set when he went in: the slot he took
  created_at       timestamptz not null default now(),
  primary key (fantasy_team_id, week, starter_id),
  unique (fantasy_team_id, week, sub_id),
  check (starter_id <> sub_id)
);
alter table auto_subs enable row level security;
drop policy if exists "members read" on auto_subs;
create policy "members read" on auto_subs for select to authenticated using (
  exists (select 1 from fantasy_teams t where t.id = fantasy_team_id and is_league_member(t.league_id)));
revoke insert, update, delete on auto_subs from anon, authenticated;
grant select on auto_subs to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
create or replace function public.player_kickoff(p_player int, p_season int, p_week int) returns timestamptz
language sql stable security definer set search_path = public as $$
  select min(g.kickoff_at) from players p
  join ufl_games g on g.season = p_season and g.week = p_week and p.ufl_team_id in (g.home_team_id, g.away_team_id)
  where p.id = p_player and p.status is distinct from 'released';
$$;

create or replace function public.has_week_stats(p_player int, p_season int, p_week int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from player_week_stats where player_id = p_player and season = p_season and week = p_week);
$$;

create or replace function public.week_is_final(p_season int, p_week int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from stat_weeks where season = p_season and week = p_week and is_final);
$$;

-- Is he half of a pair where either player has kicked off?
create or replace function public.auto_sub_locked(p_team uuid, p_player int, p_season int, p_week int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from auto_subs a
    where a.fantasy_team_id = p_team and a.week = p_week and p_player in (a.starter_id, a.sub_id)
      and (player_locked(a.starter_id, p_season, p_week) or player_locked(a.sub_id, p_season, p_week)));
$$;

-- After a lineup save: remove pairs that no longer make sense, refuse if one is locked.
create or replace function public.sync_auto_subs(p_team uuid, p_season int, p_from_week int)
returns void language plpgsql security definer set search_path = public as $$
declare a record;
begin
  for a in
    select x.* from auto_subs x join players s on s.id = x.sub_id
    where x.fantasy_team_id = p_team and x.week >= p_from_week and not week_is_final(p_season, x.week)
      and (not exists (select 1 from lineups l where l.fantasy_team_id = p_team and l.week = x.week
                         and l.player_id = x.starter_id and slot_accepts(l.slot, s.position))
           or exists (select 1 from lineups l where l.fantasy_team_id = p_team and l.week = x.week and l.player_id = x.sub_id))
  loop
    if auto_sub_locked(p_team, a.starter_id, p_season, a.week) then
      raise exception 'An auto-sub is locked: % and his sub can''t be moved once either game has started.',
        (select full_name from players where id = a.starter_id);
    end if;
    delete from auto_subs where fantasy_team_id = p_team and week = a.week and starter_id = a.starter_id;
  end loop;
end $$;

-- A player leaving a team (drop, waiver, trade) takes his open pairs with him; locked pairs block the move.
create or replace function public.roster_spot_auto_subs() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_season int; v_week int;
begin
  -- Nothing to do when the whole league or team is being deleted.
  select l.season, league_current_week(l.id) into v_season, v_week
  from fantasy_teams t join leagues l on l.id = t.league_id where t.id = old.fantasy_team_id;
  if found then
    if not week_is_final(v_season, v_week) and auto_sub_locked(old.fantasy_team_id, old.player_id, v_season, v_week) then
      raise exception '% is in an auto-sub that has already locked. Try after the week is final.',
        (select full_name from players where id = old.player_id);
    end if;
    delete from auto_subs a where a.fantasy_team_id = old.fantasy_team_id and old.player_id in (a.starter_id, a.sub_id)
      and a.week >= v_week and not week_is_final(v_season, a.week);
  end if;
  return null;
end $$;
drop trigger if exists auto_subs_on_delete on roster_spots;
create trigger auto_subs_on_delete after delete on roster_spots for each row execute function roster_spot_auto_subs();
drop trigger if exists auto_subs_on_move on roster_spots;
create trigger auto_subs_on_move after update of fantasy_team_id on roster_spots for each row
  when (old.fantasy_team_id is distinct from new.fantasy_team_id) execute function roster_spot_auto_subs();

-- ---------------------------------------------------------------------------
-- Managers: set, change or (p_sub null) remove a starter's auto-sub for one week.
create or replace function public.set_auto_sub(p_team uuid, p_week int, p_starter int, p_sub int)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_league leagues%rowtype; v_slot text; v_pos fantasy_pos; v_max int; v_kick timestamptz;
begin
  perform require_login();
  if not can_manage_team(p_team) then raise exception 'That''s not your team.'; end if;
  -- Locking the team row keeps two quick taps from going past the weekly limit.
  perform 1 from fantasy_teams where id = p_team for update;
  select l.* into v_league from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team;
  if v_league.draft_status <> 'done' then raise exception 'Lineups open after the draft.'; end if;
  if week_is_final(v_league.season, p_week) then
    raise exception 'Week % is final, so its lineup can''t change.', p_week;
  end if;
  if auto_sub_locked(p_team, p_starter, v_league.season, p_week) then
    raise exception 'That auto-sub is locked: one of the two games has started.';
  end if;
  if p_sub is null then
    delete from auto_subs where fantasy_team_id = p_team and week = p_week and starter_id = p_starter;
    return;
  end if;

  v_max := coalesce((v_league.settings->>'auto_subs')::int, 3);
  if v_max = 0 then raise exception 'Auto-subs are turned off in this league.'; end if;
  select slot into v_slot from lineups where fantasy_team_id = p_team and week = p_week and player_id = p_starter;
  if v_slot is null then raise exception 'He isn''t in your saved lineup for week %.', p_week; end if;
  if not exists (select 1 from roster_spots where fantasy_team_id = p_team and player_id = p_starter)
     or not exists (select 1 from roster_spots where fantasy_team_id = p_team and player_id = p_sub) then
    raise exception 'Both players have to be on your roster.';
  end if;
  if exists (select 1 from lineups where fantasy_team_id = p_team and week = p_week and player_id = p_sub) then
    raise exception 'An auto-sub has to come from your bench.';
  end if;
  select position into v_pos from players where id = p_sub;
  if not slot_accepts(v_slot, v_pos) then raise exception 'A % can''t play the % slot.', v_pos, v_slot; end if;
  v_kick := player_kickoff(p_sub, v_league.season, p_week);
  if v_kick is null then raise exception 'That player has no game in week %.', p_week; end if;
  if player_locked(p_starter, v_league.season, p_week) or player_locked(p_sub, v_league.season, p_week) then
    raise exception 'Too late: one of the two games has started.';
  end if;
  if coalesce((v_league.settings->>'auto_sub_later_only')::boolean, false)
     and v_kick < player_kickoff(p_starter, v_league.season, p_week) then
    raise exception 'In this league an auto-sub can''t play before the starter.';
  end if;
  if exists (select 1 from auto_subs where fantasy_team_id = p_team and week = p_week and sub_id = p_sub and starter_id <> p_starter) then
    raise exception 'He''s already the auto-sub for another starter.';
  end if;
  if (select count(*) from roster_spots where fantasy_team_id = p_team) > (v_league.settings->>'roster_size')::int then
    raise exception 'Your roster is over the limit. Drop someone before setting an auto-sub.';
  end if;
  if (select count(*) from auto_subs where fantasy_team_id = p_team and week = p_week and starter_id <> p_starter) >= v_max then
    raise exception 'You''ve used all % auto-subs for week %.', v_max, p_week;
  end if;

  insert into auto_subs (fantasy_team_id, week, starter_id, sub_id) values (p_team, p_week, p_starter, p_sub)
  on conflict (fantasy_team_id, week, starter_id) do update set sub_id = excluded.sub_id, created_at = now();
end $$;

-- Commissioner: how many per week (0 = off), and whether the sub must play at the same time or later.
create or replace function public.set_auto_sub_rules(p_league uuid, p_max int, p_later_only boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_season int;
begin
  perform require_login();
  if not exists (select 1 from leagues where id = p_league and commissioner_id = auth.uid()) then
    raise exception 'Only the commissioner can change auto-subs.';
  end if;
  if p_max is null or p_max not between 0 and 8 then raise exception 'Auto-subs per week must be 0–8.'; end if;
  update leagues set settings = settings || jsonb_build_object('auto_subs', p_max, 'auto_sub_later_only', coalesce(p_later_only, false))
  where id = p_league returning season into v_season;
  -- Pairs that break the new rules go away unless they've locked. Lowering the limit keeps existing ones.
  delete from auto_subs a using fantasy_teams t
  where t.id = a.fantasy_team_id and t.league_id = p_league and not week_is_final(v_season, a.week)
    and not auto_sub_locked(a.fantasy_team_id, a.starter_id, v_season, a.week)
    and (p_max = 0 or (coalesce(p_later_only, false)
         and player_kickoff(a.sub_id, v_season, a.week) < player_kickoff(a.starter_id, v_season, a.week)));
end $$;

-- Every pair in the league for a week, with where it stands:
--   set / locked / going_in (starter's game is over, no stats) / both_out / not_needed / in
create or replace function public.league_auto_subs(p_league uuid, p_week int)
returns table (fantasy_team_id uuid, starter_id int, sub_id int, state text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform require_login();
  if not is_league_member(p_league) then raise exception 'You''re not in this league.'; end if;
  return query
  select a.fantasy_team_id, a.starter_id, a.sub_id,
    case when a.applied_slot is not null then 'in'
         when has_week_stats(a.starter_id, l.season, p_week) or week_is_final(l.season, p_week) then 'not_needed'
         when done.starter and done.sub and not has_week_stats(a.sub_id, l.season, p_week) then 'both_out'
         when done.starter then 'going_in'
         when auto_sub_locked(a.fantasy_team_id, a.starter_id, l.season, p_week) then 'locked'
         else 'set' end
  from auto_subs a
  join fantasy_teams t on t.id = a.fantasy_team_id and t.league_id = p_league
  join leagues l on l.id = p_league
  cross join lateral (
    select coalesce(bool_or(g.is_final) filter (where p.id = a.starter_id), false) as starter,
           coalesce(bool_or(g.is_final) filter (where p.id = a.sub_id), false) as sub
    from players p join ufl_games g on g.season = l.season and g.week = p_week and p.ufl_team_id in (g.home_team_id, g.away_team_id)
    where p.id in (a.starter_id, a.sub_id)) done
  where a.week = p_week;
end $$;

-- ---------------------------------------------------------------------------
-- Making the swap
create or replace function public.revert_auto_subs(p_season int, p_week int)
returns void language plpgsql security definer set search_path = public as $$
begin
  update lineups l set player_id = a.starter_id
  from auto_subs a join fantasy_teams t on t.id = a.fantasy_team_id join leagues lg on lg.id = t.league_id and lg.season = p_season
  where a.week = p_week and a.applied_slot is not null
    and l.fantasy_team_id = a.fantasy_team_id and l.week = p_week and l.slot = a.applied_slot and l.player_id = a.sub_id;
  update auto_subs a set applied_slot = null
  from fantasy_teams t join leagues lg on lg.id = t.league_id and lg.season = p_season
  where t.id = a.fantasy_team_id and a.week = p_week and a.applied_slot is not null;
end $$;

create or replace function public.apply_auto_subs(p_season int, p_week int)
returns int language plpgsql security definer set search_path = public as $$
declare a record; n int := 0;
begin
  perform revert_auto_subs(p_season, p_week);
  for a in
    select x.*, l.slot from auto_subs x
    join fantasy_teams t on t.id = x.fantasy_team_id join leagues lg on lg.id = t.league_id and lg.season = p_season
    join lineups l on l.fantasy_team_id = x.fantasy_team_id and l.week = p_week and l.player_id = x.starter_id
    where x.week = p_week
      and not has_week_stats(x.starter_id, p_season, p_week) and has_week_stats(x.sub_id, p_season, p_week)
  loop
    update lineups set player_id = a.sub_id where fantasy_team_id = a.fantasy_team_id and week = p_week and slot = a.slot;
    update auto_subs set applied_slot = a.slot
      where fantasy_team_id = a.fantasy_team_id and week = p_week and starter_id = a.starter_id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Existing functions, each with one addition
-- 014 + the sync at the end.
create or replace function public.set_lineup(p_team uuid, p_week int, p_slots jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_league leagues%rowtype;
  v_slot text;
  v_new int; v_old int;
  v_pos fantasy_pos;
  v_seen int[] := '{}';
  v_weeks int;
begin
  perform require_login();
  if not can_manage_team(p_team) then raise exception 'That''s not your team.'; end if;
  select l.* into v_league from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team;
  if v_league.draft_status <> 'done' then raise exception 'Lineups open after the draft.'; end if;
  v_weeks := (v_league.settings->>'weeks')::int;
  if p_week not between 1 and v_weeks then raise exception 'Week must be 1–%.', v_weeks; end if;
  if exists (select 1 from stat_weeks where season = v_league.season and week = p_week and is_final) then
    raise exception 'Week % is final, so its lineup can''t change.', p_week;
  end if;

  foreach v_slot in array array['QB','RB','WR1','WR2','TE','FLEX','K','DST'] loop
    v_new := nullif(p_slots->>v_slot, '')::int;
    select player_id into v_old from lineups where fantasy_team_id = p_team and week = p_week and slot = v_slot;

    if v_new is not null then
      if not exists (select 1 from roster_spots where fantasy_team_id = p_team and player_id = v_new) then
        raise exception 'A player in your lineup isn''t on your roster.';
      end if;
      select position into v_pos from players where id = v_new;
      if not slot_accepts(v_slot, v_pos) then raise exception 'A % can''t play the % slot.', v_pos, v_slot; end if;
      if v_new = any(v_seen) then raise exception 'A player can only be in one slot.'; end if;
      v_seen := v_seen || v_new;
    end if;

    if v_new is distinct from v_old then
      if v_old is not null and player_locked(v_old, v_league.season, p_week) then
        raise exception 'A player in your % slot is locked (his game has started).', v_slot;
      end if;
      if v_new is not null and player_locked(v_new, v_league.season, p_week) then
        raise exception 'You can''t start a player whose game has already started.';
      end if;
    end if;
  end loop;

  -- Carry forward to this week and every later week that isn't final.
  delete from lineups l where l.fantasy_team_id = p_team and l.week >= p_week
    and not exists (select 1 from stat_weeks sw where sw.season = v_league.season and sw.week = l.week and sw.is_final);
  insert into lineups (fantasy_team_id, week, slot, player_id)
  select p_team, w, s.key, (s.value #>> '{}')::int
  from generate_series(p_week, v_weeks) w,
       jsonb_each(p_slots) s
  where s.key in ('QB','RB','WR1','WR2','TE','FLEX','K','DST')
    and nullif(s.value #>> '{}', '') is not null
    and not exists (select 1 from stat_weeks sw where sw.season = v_league.season and sw.week = w and sw.is_final);

  -- Auto-subs that no longer fit the new lineup go away; one that already kicked off can't be broken.
  perform sync_auto_subs(p_team, v_league.season, p_week);
end $$;

-- 023 + auto-subs count when checking the player to drop.
create or replace function public.run_waivers(p_league uuid, p_early boolean default false)
returns int language plpgsql security definer set search_path = public as $$
declare
  c_wait constant text := 'Waiting: the player to drop is locked until the week is final';
  v_league leagues%rowtype;
  v_week int;
  v_awarded int := 0;
  v_progress boolean;
  pr record;
  c record;
  v_err text;
begin
  select * into v_league from leagues where id = p_league for update;
  if not found or v_league.draft_status <> 'done' then return 0; end if;

  v_week := league_current_week(p_league);
  perform carry_claims(p_league);
  perform ensure_waiver_priority(p_league, v_week);

  loop
    v_progress := false;
    for pr in select fantasy_team_id from waiver_priority
              where league_id = p_league and week = v_week order by priority loop
      for c in select * from waiver_claims
               where fantasy_team_id = pr.fantasy_team_id and week = v_week and status = 'pending'
               order by team_rank loop
        -- Player already taken → lost
        if exists (select 1 from roster_spots where league_id = p_league and player_id = c.add_player_id) then
          update waiver_claims set status = 'lost', processed_at = now(), note = 'Another team got him first' where id = c.id;
          continue;
        end if;
        -- Drop player gone → invalid
        if c.drop_player_id is not null and not exists (
             select 1 from roster_spots where fantasy_team_id = c.fantasy_team_id and player_id = c.drop_player_id) then
          update waiver_claims set status = 'invalid', processed_at = now(), note = 'The player to drop is no longer on the roster' where id = c.id;
          continue;
        end if;
        -- Not off waivers yet: leave the claim alone.
        if exists (select 1 from waiver_wire(p_league, c.fantasy_team_id, c.add_player_id) w where w.locked or not p_early) then
          continue;
        end if;
        -- He's clear, but the player going out has already played: the claim waits for the week to be final.
        if c.drop_player_id is not null and (player_locked(c.drop_player_id, v_league.season, v_week)
             or auto_sub_locked(c.fantasy_team_id, c.drop_player_id, v_league.season, v_week)) then
          update waiver_claims set note = c_wait where id = c.id and note is distinct from c_wait;
          continue;
        end if;
        -- He's someone's auto-sub this week: the claim fails rather than quietly removing the backup.
        if exists (select 1 from auto_subs a where a.fantasy_team_id = c.fantasy_team_id and a.week = v_week
                   and a.sub_id = c.drop_player_id) then
          update waiver_claims set status = 'invalid', processed_at = now(), note = 'The player to drop was set as an auto-sub' where id = c.id;
          continue;
        end if;
        v_err := roster_change_error(c.fantasy_team_id,
                   case when c.drop_player_id is null then '{}'::int[] else array[c.drop_player_id] end,
                   array[c.add_player_id]);
        if v_err is not null then
          update waiver_claims set status = 'invalid', processed_at = now(), note = v_err where id = c.id;
          continue;
        end if;

        perform execute_add(p_league, c.fantasy_team_id, c.add_player_id, c.drop_player_id, v_league.season, v_week, 'waiver', c.id);
        update waiver_claims set status = 'won', processed_at = now(), note = 'Claim won' where id = c.id;
        v_awarded := v_awarded + 1;
        v_progress := true;
        exit;  -- one award per team per round
      end loop;
    end loop;
    exit when not v_progress;
  end loop;
  return v_awarded;
end $$;

-- 023 + the swap before scoring.
create or replace function public.finalize_week(p_season int, p_week int)
returns int language plpgsql security definer set search_path = public as $$
declare l record; n int := 0; v_reg int;
begin
  perform require_login();
  if not is_admin() then raise exception 'Only the admin can finalize weeks.'; end if;
  if p_week not between 1 and 10 then raise exception 'Week must be 1–10.'; end if;

  insert into stat_weeks (season, week, is_final) values (p_season, p_week, true)
  on conflict (season, week) do update set is_final = true;

  perform apply_auto_subs(p_season, p_week);  -- before scoring; safe to repeat after a stat fix

  for l in select * from leagues where season = p_season and draft_status = 'done' loop
    update matchups m set
      home_points = team_week_total(m.home_team_id, p_week),
      away_points = team_week_total(m.away_team_id, p_week)
    where m.league_id = l.id and m.week = p_week;

    v_reg := (l.settings->>'regular_season_weeks')::int;
    if p_week = v_reg then
      perform create_playoffs(l.id);
    elsif p_week = v_reg + 1 then
      perform create_final(l.id);
    end if;
    if p_week < (l.settings->>'weeks')::int then
      perform compute_waiver_priority(l.id, p_week + 1);
    end if;
    perform run_waivers(l.id);  -- carries claims over first; players still on waivers stay put
    n := n + 1;
  end loop;
  return n;
end $$;

-- 006 + the original lineup comes back.
create or replace function public.unfinalize_week(p_season int, p_week int)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform require_login();
  if not is_admin() then raise exception 'Only the admin can do that.'; end if;
  perform revert_auto_subs(p_season, p_week);  -- back to the lineup the manager set
  update stat_weeks set is_final = false where season = p_season and week = p_week;
end $$;

revoke execute on function public.player_kickoff(int, int, int) from public, anon, authenticated;
revoke execute on function public.has_week_stats(int, int, int) from public, anon, authenticated;
revoke execute on function public.week_is_final(int, int) from public, anon, authenticated;
revoke execute on function public.auto_sub_locked(uuid, int, int, int) from public, anon, authenticated;
revoke execute on function public.sync_auto_subs(uuid, int, int) from public, anon, authenticated;
revoke execute on function public.roster_spot_auto_subs() from public, anon, authenticated;
revoke execute on function public.revert_auto_subs(int, int) from public, anon, authenticated;
revoke execute on function public.apply_auto_subs(int, int) from public, anon, authenticated;
revoke execute on function public.set_auto_sub(uuid, int, int, int) from public, anon;
revoke execute on function public.set_auto_sub_rules(uuid, int, boolean) from public, anon;
revoke execute on function public.league_auto_subs(uuid, int) from public, anon;
grant execute on function public.set_auto_sub(uuid, int, int, int) to authenticated;
grant execute on function public.set_auto_sub_rules(uuid, int, boolean) to authenticated;
grant execute on function public.league_auto_subs(uuid, int) to authenticated;

select 'ok' as "024 applied";
