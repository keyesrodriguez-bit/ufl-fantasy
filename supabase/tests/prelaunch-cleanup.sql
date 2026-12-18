-- supabase/tools/prelaunch-cleanup.sql: removes every pre-2027 row, keeps 2027 and accounts,
-- and is all-or-nothing. Runs on its own fresh full schema (scripts/sql-full.mjs), because it
-- deletes the seeded 2026 players that other SQL tests' leagues use.
create schema t;
create function t.eq(actual anycompatible, expected anycompatible, label text) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAIL %: expected %, got %', label, expected, actual; end if;
end $$;
create table t.ids (k text primary key, v text);

do $$
declare
  v_admin uuid := gen_random_uuid(); v_owner uuid := gen_random_uuid();
  l26 uuid := gen_random_uuid(); l27 uuid := gen_random_uuid();
  ft26 uuid; ft26b uuid; ft27 uuid; p26 int; p26b int; ri int; col int; p27 int;
begin
  insert into auth.users (id, email) values (v_admin, 'admin@cleanup.test'), (v_owner, 'owner@cleanup.test');
  update profiles set is_admin = true where id = v_admin;

  -- 2026: a league with a bit of everything, on the seeded 2026 test players.
  select id into p26 from players where season = 2026 and is_test and position = 'QB' order by id limit 1;
  select id into p26b from players where season = 2026 and is_test and position = 'RB' order by id limit 1;
  insert into leagues (id, name, season, commissioner_id, invite_code, max_teams, settings, scoring)
  values (l26, 'Test 2026', 2026, v_admin, 'CLEAN26', 4, default_settings(), default_scoring());
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (l26, v_owner, 'Old', 1) returning id into ft26;
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (l26, null, 'Old B', 2) returning id into ft26b;
  insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via) values (l26, ft26, p26, 'draft');
  insert into draft_picks (league_id, overall_pick, round, fantasy_team_id, player_id, made_at) values (l26, 1, 1, ft26, p26, now());
  insert into lineups (fantasy_team_id, week, slot, player_id) values (ft26, 1, 'QB', p26);
  insert into matchups (league_id, week, home_team_id, away_team_id) values (l26, 1, ft26, ft26b);
  insert into transactions (league_id, type, fantasy_team_id, player_id) values (l26, 'drop', ft26, p26b);
  insert into waiver_claims (league_id, fantasy_team_id, week, add_player_id, team_rank) values (l26, ft26, 2, p26b, 1);
  insert into ufl_games (season, week, home_team_id, away_team_id, kickoff_at)
  select 2026, 1, h.id, a.id, '2026-03-27T20:00:00Z' from ufl_teams h, ufl_teams a
  where h.season = 2026 and a.season = 2026 and h.abbrev = 'ORL' and a.abbrev = 'CLB';
  insert into player_week_stats (player_id, season, week, pass_yds) values (p26, 2026, 1, 250);
  insert into stat_weeks (season, week, is_final) values (2026, 1, true);

  -- 2027: real-looking teams, a game, a league. All of this must survive.
  insert into ufl_teams (season, name, abbrev) values (2027, 'Rhode Island Breakers', 'RI') returning id into ri;
  insert into ufl_teams (season, name, abbrev) values (2027, 'Colorado Stampede', 'COL') returning id into col;
  insert into players (season, full_name, position, kind, ufl_team_id) values (2027, 'Rhode Island Breakers DST', 'DST', 'team_unit', ri);
  insert into players (season, full_name, position, ufl_team_id) values (2027, 'Real Quarterback', 'QB', col) returning id into p27;
  insert into ufl_games (season, week, home_team_id, away_team_id, kickoff_at) values (2027, 1, ri, col, '2027-03-27T00:00:00Z');
  insert into leagues (id, name, season, commissioner_id, invite_code, max_teams, settings, scoring)
  values (l27, 'Real 2027', 2027, v_admin, 'REAL27', 4, default_settings(), default_scoring());
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (l27, v_owner, 'New', 1) returning id into ft27;
  insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via) values (l27, ft27, p27, 'draft');

  insert into t.ids values ('l27', l27::text), ('ft27', ft27::text), ('p26', p26::text);
end $$;

-- 1) Guard: a 2027 league holding an old player -> error, and NOTHING is deleted.
insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via)
select (select v::uuid from t.ids where k = 'l27'), (select v::uuid from t.ids where k = 'ft27'),
       (select v::int from t.ids where k = 'p26'), 'trade';
\set ON_ERROR_STOP 0
\i supabase/tools/prelaunch-cleanup.sql
\set ON_ERROR_STOP 1
rollback;  -- no-op if the tool's transaction already ended
do $$ begin
  perform t.eq((select count(*) from leagues where season = 2026), 1::bigint, 'guard: 2026 league kept');
  perform t.eq((select count(*) from players where season = 2026) > 0, true, 'guard: 2026 players kept');
  perform t.eq((select count(*) from ufl_games where season = 2026), 1::bigint, 'guard: 2026 game kept');
end $$;
delete from roster_spots where player_id = (select v::int from t.ids where k = 'p26')
  and league_id = (select v::uuid from t.ids where k = 'l27');

-- 2) Real run.
\i supabase/tools/prelaunch-cleanup.sql

do $$
declare acct bigint;
begin
  perform t.eq((select count(*) from leagues where season < 2027), 0::bigint, 'old leagues gone');
  perform t.eq((select count(*) from fantasy_teams ft join leagues l on l.id = ft.league_id where l.season < 2027), 0::bigint, 'old teams gone');
  perform t.eq((select count(*) from lineups where player_id = (select v::int from t.ids where k = 'p26')), 0::bigint, 'old lineups gone');
  perform t.eq((select count(*) from players where season < 2027), 0::bigint, 'old players gone');
  perform t.eq((select count(*) from ufl_teams where season < 2027), 0::bigint, 'old UFL teams gone');
  perform t.eq((select count(*) from ufl_games where season < 2027), 0::bigint, 'old games gone');
  perform t.eq((select count(*) from stat_weeks where season < 2027), 0::bigint, 'old stat weeks gone');
  perform t.eq((select count(*) from player_week_stats where season < 2027), 0::bigint, 'old stats gone');

  perform t.eq((select count(*) from leagues where season = 2027), 1::bigint, '2027 league kept');
  perform t.eq((select count(*) from roster_spots where league_id = (select v::uuid from t.ids where k = 'l27')), 1::bigint, '2027 roster kept');
  perform t.eq((select count(*) from ufl_teams where season = 2027), 2::bigint, '2027 teams kept');
  perform t.eq((select count(*) from players where season = 2027), 2::bigint, '2027 players kept');
  perform t.eq((select count(*) from ufl_games where season = 2027), 1::bigint, '2027 game kept');
  select count(*) into acct from profiles where id in (select id from auth.users where email like '%@cleanup.test');
  perform t.eq(acct, 2::bigint, 'accounts kept');
end $$;

-- 3) Running it again is harmless.
\i supabase/tools/prelaunch-cleanup.sql
do $$ begin perform t.eq((select count(*) from leagues where season = 2027), 1::bigint, 'rerun keeps 2027'); end $$;

drop schema t cascade;
select 'prelaunch-cleanup: passed' as result;
