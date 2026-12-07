-- UFL Fantasy — Phase 2: profiles, leagues, draft, lineups, schedule
-- Run AFTER schema-v2.sql and policies-and-seed.sql.
--
-- Design: all writes to league data go through SECURITY DEFINER functions
-- (RPCs) that check who is calling and enforce the league rules. Tables are
-- read-only to clients (member-only SELECT policies), so the rules can't be
-- bypassed from the browser.

-- ============================================================
-- Schema tweaks
-- ============================================================
alter table players add column if not exists is_test boolean not null default false;

-- Teams can be "unclaimed" (no owner): the commissioner runs them.
-- Lets one person fill a 4-team test league, or draft for a friend who hasn't signed up.
alter table fantasy_teams alter column owner_id drop not null;
alter table fantasy_teams add column if not exists created_at timestamptz not null default now();

-- ============================================================
-- Profiles: auto-create one for every new login
-- ============================================================
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, display_name)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'), ''),
                  split_part(new.email, '@', 1)), 40)
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================
-- Helpers
-- ============================================================
create or replace function public.is_league_member(p_league uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from leagues l where l.id = p_league and l.commissioner_id = auth.uid())
      or exists (select 1 from fantasy_teams t where t.league_id = p_league and t.owner_id = auth.uid());
$$;

-- Can the caller manage this team? Owner, or commissioner for unclaimed teams.
create or replace function public.can_manage_team(p_team uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from fantasy_teams t join leagues l on l.id = t.league_id
    where t.id = p_team
      and (t.owner_id = auth.uid() or (t.owner_id is null and l.commissioner_id = auth.uid()))
  );
$$;

create or replace function public.require_login() returns uuid
language plpgsql stable as $$
begin
  if auth.uid() is null then raise exception 'You need to be signed in.'; end if;
  return auth.uid();
end $$;

create or replace function public.clean_name(p text, p_what text) returns text
language plpgsql immutable as $$
declare v text := trim(coalesce(p, ''));
begin
  if length(v) < 2 or length(v) > 40 then
    raise exception '% must be 2–40 characters.', p_what;
  end if;
  return v;
end $$;

-- Rules from docs/rules-spec-v2.md, stored per league so they can be tweaked later.
create or replace function public.default_settings() returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'starters', jsonb_build_array('QB','RB','WR1','WR2','TE','FLEX','K','DST'),
    'bench', 4,
    'roster_size', 12,
    'position_max', jsonb_build_object('QB',1,'K',1,'DST',1),
    'weeks', 10,
    'regular_season_weeks', 8,
    'playoff_teams_6_to_8', 4,
    'playoff_teams_4_to_5', 2,
    'waiver_runs_et', jsonb_build_array('Wed 09:00','Thu 09:00','Fri 09:00')
  );
$$;

create or replace function public.default_scoring() returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'pass_yds', 0.04, 'pass_td', 4, 'pass_int', -2,
    'rush_yds', 0.1, 'rush_td', 6,
    'rec', 0.5, 'rec_yds', 0.1, 'rec_td', 6,
    'fumbles_lost', -2, 'conv_2pt', 2, 'conv_3pt', 3,
    'pat_made', 1, 'pat_missed', -1,
    'fg_0_39', 3, 'fg_40_49', 4, 'fg_50_59', 5, 'fg_60_plus', 7, 'fg_missed', -1,
    'sacks', 1, 'def_int', 2, 'fumble_rec', 2, 'def_td', 6, 'safeties', 2, 'blocked_kicks', 2,
    'points_allowed', jsonb_build_array(
      jsonb_build_object('max', 0, 'pts', 10),  jsonb_build_object('max', 6, 'pts', 7),
      jsonb_build_object('max', 13, 'pts', 4),  jsonb_build_object('max', 20, 'pts', 1),
      jsonb_build_object('max', 27, 'pts', 0),  jsonb_build_object('max', 34, 'pts', -1),
      jsonb_build_object('max', 999, 'pts', -4))
  );
$$;

-- Is this player's real game for the week already kicked off?
create or replace function public.player_locked(p_player int, p_season int, p_week int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from players p
    join ufl_games g on g.season = p_season and g.week = p_week
                    and p.ufl_team_id in (g.home_team_id, g.away_team_id)
    where p.id = p_player and g.kickoff_at <= now()
  );
$$;

-- ============================================================
-- Leagues
-- ============================================================
create or replace function public.create_league(p_name text, p_season int, p_max_teams int, p_team_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := require_login();
  v_league uuid;
  v_code text;
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- no 0/O/1/I confusion
begin
  if p_season not in (2026, 2027) then raise exception 'Season must be 2026 (dry run) or 2027.'; end if;
  if p_max_teams not between 4 and 8 then raise exception 'Leagues have 4–8 teams.'; end if;

  loop
    select string_agg(substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1), '')
      into v_code from generate_series(1, 6);
    exit when not exists (select 1 from leagues where invite_code = v_code);
  end loop;

  insert into leagues (name, season, commissioner_id, invite_code, max_teams, settings, scoring)
  values (clean_name(p_name, 'League name'), p_season, v_uid, v_code, p_max_teams,
          default_settings(), default_scoring())
  returning id into v_league;

  insert into fantasy_teams (league_id, owner_id, name)
  values (v_league, v_uid, clean_name(p_team_name, 'Team name'));

  return v_league;
end $$;

create or replace function public.join_league(p_code text, p_team_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := require_login();
  v_league leagues%rowtype;
begin
  select * into v_league from leagues where invite_code = upper(trim(p_code)) for update;
  if not found then raise exception 'No league with that invite code.'; end if;
  if exists (select 1 from fantasy_teams where league_id = v_league.id and owner_id = v_uid) then
    raise exception 'You''re already in this league.';
  end if;
  if v_league.draft_status <> 'not_started' then raise exception 'This league has already drafted.'; end if;
  if (select count(*) from fantasy_teams where league_id = v_league.id) >= v_league.max_teams then
    raise exception 'This league is full.';
  end if;

  insert into fantasy_teams (league_id, owner_id, name)
  values (v_league.id, v_uid, clean_name(p_team_name, 'Team name'));
  return v_league.id;
end $$;

-- Commissioner adds a team they run themselves (testing, or a friend not signed up yet).
create or replace function public.add_unclaimed_team(p_league uuid, p_team_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_league leagues%rowtype;
  v_team uuid;
begin
  perform require_login();
  select * into v_league from leagues where id = p_league for update;
  if not found or v_league.commissioner_id <> auth.uid() then raise exception 'Only the commissioner can add teams.'; end if;
  if v_league.draft_status <> 'not_started' then raise exception 'The draft has already started.'; end if;
  if (select count(*) from fantasy_teams where league_id = p_league) >= v_league.max_teams then
    raise exception 'This league is full.';
  end if;
  insert into fantasy_teams (league_id, owner_id, name)
  values (p_league, null, clean_name(p_team_name, 'Team name'))
  returning id into v_team;
  return v_team;
end $$;

-- Before the draft: commissioner removes a team (not their own).
create or replace function public.remove_team(p_team uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_league leagues%rowtype; v_owner uuid;
begin
  perform require_login();
  select l.* into v_league from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team for update of l;
  if not found or v_league.commissioner_id <> auth.uid() then raise exception 'Only the commissioner can remove teams.'; end if;
  if v_league.draft_status <> 'not_started' then raise exception 'Teams can''t be removed after the draft starts.'; end if;
  select owner_id into v_owner from fantasy_teams where id = p_team;
  if v_owner = auth.uid() then raise exception 'The commissioner''s own team can''t be removed.'; end if;
  delete from fantasy_teams where id = p_team;
end $$;

create or replace function public.rename_team(p_team uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform require_login();
  if not can_manage_team(p_team) then raise exception 'That''s not your team.'; end if;
  update fantasy_teams set name = clean_name(p_name, 'Team name') where id = p_team;
end $$;

-- ============================================================
-- Draft
-- ============================================================
create or replace function public.start_draft(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_league leagues%rowtype;
  v_n int; v_rounds int; r int; i int;
begin
  perform require_login();
  select * into v_league from leagues where id = p_league for update;
  if not found or v_league.commissioner_id <> auth.uid() then raise exception 'Only the commissioner can start the draft.'; end if;
  if v_league.draft_status <> 'not_started' then raise exception 'The draft has already started.'; end if;
  select count(*) into v_n from fantasy_teams where league_id = p_league;
  if v_n < 4 then raise exception 'You need at least 4 teams to draft (add unclaimed teams to test).'; end if;
  v_rounds := (v_league.settings->>'roster_size')::int;

  -- Random draft order
  update fantasy_teams t set draft_slot = s.slot
  from (select id, row_number() over (order by random()) as slot
        from fantasy_teams where league_id = p_league) s
  where t.id = s.id;

  -- Snake: odd rounds go 1→n, even rounds go n→1
  for r in 1..v_rounds loop
    for i in 1..v_n loop
      insert into draft_picks (league_id, overall_pick, round, fantasy_team_id)
      select p_league, (r - 1) * v_n + i, r, t.id
      from fantasy_teams t
      where t.league_id = p_league
        and t.draft_slot = case when r % 2 = 1 then i else v_n + 1 - i end;
    end loop;
  end loop;

  update leagues set draft_status = 'in_progress' where id = p_league;
end $$;

-- Roster needs check: after adding p_pos, can the team still fill a legal lineup
-- (QB, K, DST, 1 RB, 2 WR, 1 TE, 1 FLEX) with the picks it has left?
create or replace function public.pick_is_legal(p_team uuid, p_pos fantasy_pos, p_picks_left_after int, p_settings jsonb)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  c record;
  v_max int;
  need int;
  skill_need int;
begin
  select
    count(*) filter (where p.position = 'QB')  + (p_pos = 'QB')::int  as qb,
    count(*) filter (where p.position = 'K')   + (p_pos = 'K')::int   as k,
    count(*) filter (where p.position = 'DST') + (p_pos = 'DST')::int as dst,
    count(*) filter (where p.position = 'RB')  + (p_pos = 'RB')::int  as rb,
    count(*) filter (where p.position = 'WR')  + (p_pos = 'WR')::int  as wr,
    count(*) filter (where p.position = 'TE')  + (p_pos = 'TE')::int  as te
  into c
  from roster_spots rs join players p on p.id = rs.player_id
  where rs.fantasy_team_id = p_team;

  v_max := (p_settings->'position_max'->>p_pos::text)::int;
  if v_max is not null and (case p_pos when 'QB' then c.qb when 'K' then c.k when 'DST' then c.dst end) > v_max then
    return format('Teams can only have %s %s.', v_max, p_pos);
  end if;

  skill_need := greatest(
    greatest(0, 1 - c.rb) + greatest(0, 2 - c.wr) + greatest(0, 1 - c.te),
    5 - (c.rb + c.wr + c.te));
  need := greatest(0, 1 - c.qb) + greatest(0, 1 - c.k) + greatest(0, 1 - c.dst) + skill_need;
  if need > p_picks_left_after then
    return 'That pick would leave you unable to fill a full lineup (you still need a QB, K, DST, 1 RB, 2 WR, 1 TE and a FLEX).';
  end if;
  return null;
end $$;

create or replace function public.make_pick(p_league uuid, p_player int)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_league leagues%rowtype;
  v_pick draft_picks%rowtype;
  v_player players%rowtype;
  v_left_after int;
  v_err text;
begin
  perform require_login();
  select * into v_league from leagues where id = p_league for update;  -- serializes picks
  if not found then raise exception 'League not found.'; end if;
  if v_league.draft_status <> 'in_progress' then raise exception 'The draft isn''t running.'; end if;

  select * into v_pick from draft_picks
  where league_id = p_league and player_id is null
  order by overall_pick limit 1;

  if not (can_manage_team(v_pick.fantasy_team_id) or v_league.commissioner_id = auth.uid()) then
    raise exception 'It''s not your pick.';
  end if;

  select * into v_player from players where id = p_player;
  if not found or v_player.season <> v_league.season then raise exception 'That player isn''t in this league''s season.'; end if;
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
          jsonb_build_object('overall_pick', v_pick.overall_pick, 'round', v_pick.round), auth.uid());

  if not exists (select 1 from draft_picks where league_id = p_league and player_id is null) then
    update leagues set draft_status = 'done' where id = p_league;
    perform autofill_lineups(p_league);
    perform generate_schedule(p_league);
  end if;
end $$;

-- Commissioner fixes a mistake: removes the most recent pick.
create or replace function public.undo_last_pick(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_league leagues%rowtype;
  v_pick draft_picks%rowtype;
begin
  perform require_login();
  select * into v_league from leagues where id = p_league for update;
  if not found or v_league.commissioner_id <> auth.uid() then raise exception 'Only the commissioner can undo picks.'; end if;
  if v_league.draft_status not in ('in_progress', 'done') then raise exception 'There''s no pick to undo.'; end if;

  select * into v_pick from draft_picks
  where league_id = p_league and player_id is not null
  order by overall_pick desc limit 1;
  if not found then raise exception 'There''s no pick to undo.'; end if;

  if v_league.draft_status = 'done' then
    -- Re-opening a finished draft clears what the finish created.
    if exists (select 1 from transactions where league_id = p_league
               and type not in ('draft', 'commish_edit')) then
      raise exception 'The season has started (roster moves exist), so the draft can''t be reopened.';
    end if;
    delete from matchups where league_id = p_league;
    delete from lineups where fantasy_team_id in (select id from fantasy_teams where league_id = p_league);
    update leagues set draft_status = 'in_progress' where id = p_league;
  end if;

  delete from roster_spots where league_id = p_league and player_id = v_pick.player_id;
  update draft_picks set player_id = null, made_at = null
  where league_id = p_league and overall_pick = v_pick.overall_pick;
  insert into transactions (league_id, type, fantasy_team_id, player_id, details, created_by)
  values (p_league, 'commish_edit', v_pick.fantasy_team_id, v_pick.player_id,
          jsonb_build_object('action', 'undo_pick', 'overall_pick', v_pick.overall_pick), auth.uid());
end $$;

-- ============================================================
-- Lineups
-- ============================================================
create or replace function public.slot_accepts(p_slot text, p_pos fantasy_pos) returns boolean
language sql immutable as $$
  select case p_slot
    when 'QB' then p_pos = 'QB'
    when 'RB' then p_pos = 'RB'
    when 'WR1' then p_pos = 'WR'
    when 'WR2' then p_pos = 'WR'
    when 'TE' then p_pos = 'TE'
    when 'FLEX' then p_pos in ('RB', 'WR', 'TE')
    when 'K' then p_pos = 'K'
    when 'DST' then p_pos = 'DST'
    else false end;
$$;

-- After the draft: fill every team's starting lineup (weeks 1–10) in draft order.
create or replace function public.autofill_lineups(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  t record; s text; v_pid int; v_used int[]; v_weeks int;
begin
  select (settings->>'weeks')::int into v_weeks from leagues where id = p_league;
  for t in select id from fantasy_teams where league_id = p_league loop
    v_used := '{}';
    delete from lineups where fantasy_team_id = t.id;
    foreach s in array array['QB','K','DST','RB','WR1','WR2','TE','FLEX'] loop
      select rs.player_id into v_pid
      from roster_spots rs join players p on p.id = rs.player_id
      where rs.fantasy_team_id = t.id and slot_accepts(s, p.position) and not (rs.player_id = any(v_used))
      order by rs.acquired_at, rs.player_id limit 1;
      if v_pid is not null then
        v_used := v_used || v_pid;
        insert into lineups (fantasy_team_id, week, slot, player_id)
        select t.id, w, s, v_pid from generate_series(1, v_weeks) w;
      end if;
    end loop;
  end loop;
end $$;

-- Save a lineup for p_week. It also carries forward to every later week
-- (set it once, it sticks until you change it).
-- p_slots: {"QB": 12, "RB": 40, "WR1": 7, ...}; a missing/null slot = empty.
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

  delete from lineups where fantasy_team_id = p_team and week >= p_week;
  insert into lineups (fantasy_team_id, week, slot, player_id)
  select p_team, w, s.key, (s.value #>> '{}')::int
  from generate_series(p_week, v_weeks) w,
       jsonb_each(p_slots) s
  where s.key in ('QB','RB','WR1','WR2','TE','FLEX','K','DST')
    and nullif(s.value #>> '{}', '') is not null;
end $$;

-- ============================================================
-- Schedule: round robin for the fantasy regular season
-- ============================================================
create or replace function public.generate_schedule(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_teams uuid[];
  v_n int; v_weeks int; v_rounds int;
  w int; i int; r int;
  a uuid; b uuid;
  v_rot uuid[];
begin
  select array_agg(id order by draft_slot) into v_teams from fantasy_teams where league_id = p_league;
  if array_length(v_teams, 1) % 2 = 1 then v_teams := v_teams || null::uuid; end if;  -- bye slot
  v_n := array_length(v_teams, 1);
  v_rounds := v_n - 1;
  select (settings->>'regular_season_weeks')::int into v_weeks from leagues where id = p_league;

  delete from matchups where league_id = p_league and not is_playoff;

  for w in 1..v_weeks loop
    r := (w - 1) % v_rounds;
    -- Circle method: team 1 fixed, others rotate by r
    v_rot := array[v_teams[1]];
    for i in 0..v_n - 2 loop
      v_rot := v_rot || v_teams[2 + ((i + r) % (v_n - 1))];
    end loop;
    for i in 1..v_n / 2 loop
      a := v_rot[i]; b := v_rot[v_n + 1 - i];
      if a is not null and b is not null then
        if w % 2 = 0 then  -- alternate home/away
          insert into matchups (league_id, week, home_team_id, away_team_id) values (p_league, w, b, a);
        else
          insert into matchups (league_id, week, home_team_id, away_team_id) values (p_league, w, a, b);
        end if;
      end if;
    end loop;
  end loop;
end $$;

-- ============================================================
-- Row Level Security: members read their league; all writes go through RPCs
-- ============================================================
drop policy if exists "members read" on leagues;
drop policy if exists "members read" on fantasy_teams;
drop policy if exists "members read" on draft_picks;
drop policy if exists "members read" on roster_spots;
drop policy if exists "members read" on matchups;
drop policy if exists "members read" on transactions;
drop policy if exists "members read" on waiver_priority;
drop policy if exists "members read" on waiver_claims;
drop policy if exists "members read" on lineups;

create policy "members read" on leagues         for select to authenticated using (is_league_member(id));
create policy "members read" on fantasy_teams   for select to authenticated using (is_league_member(league_id));
create policy "members read" on draft_picks     for select to authenticated using (is_league_member(league_id));
create policy "members read" on roster_spots    for select to authenticated using (is_league_member(league_id));
create policy "members read" on matchups        for select to authenticated using (is_league_member(league_id));
create policy "members read" on transactions    for select to authenticated using (is_league_member(league_id));
create policy "members read" on waiver_priority for select to authenticated using (is_league_member(league_id));
create policy "members read" on waiver_claims   for select to authenticated using (is_league_member(league_id));
create policy "members read" on lineups         for select to authenticated using (
  is_league_member((select league_id from fantasy_teams t where t.id = fantasy_team_id)));

-- Only signed-in users can call the RPCs; internal helpers aren't callable at all.
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.create_league(text, int, int, text),
  public.join_league(text, text),
  public.add_unclaimed_team(uuid, text),
  public.remove_team(uuid),
  public.rename_team(uuid, text),
  public.start_draft(uuid),
  public.make_pick(uuid, int),
  public.undo_last_pick(uuid),
  public.set_lineup(uuid, int, jsonb),
  public.is_league_member(uuid),
  public.can_manage_team(uuid),
  public.is_admin(),
  public.player_locked(int, int, int)
to authenticated;
revoke execute on function
  public.autofill_lineups(uuid),
  public.generate_schedule(uuid),
  public.pick_is_legal(uuid, fantasy_pos, int, jsonb),
  public.handle_new_user()
from authenticated;
