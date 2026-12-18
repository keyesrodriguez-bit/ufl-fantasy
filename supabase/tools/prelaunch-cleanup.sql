-- PRE-LAUNCH CLEANUP: removes every row from seasons BEFORE 2027.
--   Fantasy leagues (with their teams, rosters, lineups, drafts, matchups, waivers,
--   trades and transactions, by cascade), UFL games, stat weeks, box-score stats,
--   players (test players and DST units) and UFL teams.
-- Kept: accounts/profiles, push devices + config, and everything from 2027 on.
--
-- Run ONLY when: the friend test is done AND a backup was downloaded
-- (Admin -> Users & backup -> Download backup). Restore = scripts/restore.mjs.
-- Paste into the Supabase SQL editor and Run (it asks to confirm "destructive operations").
-- All-or-nothing: any problem raises an error and nothing is deleted.
-- Tested in CI: supabase/tests/prelaunch-cleanup.sql.

begin;

create temp table prelaunch_cleanup_report (step int, what text, rows_deleted bigint) on commit drop;

do $$
declare
  keep_from constant int := 2027;
  n bigint;
begin
  -- A 2027+ league must never point at an old player (would break the deletes below).
  if exists (
    select 1 from roster_spots r join leagues l on l.id = r.league_id join players p on p.id = r.player_id
    where l.season >= keep_from and p.season < keep_from
    union all
    select 1 from draft_picks d join leagues l on l.id = d.league_id join players p on p.id = d.player_id
    where l.season >= keep_from and p.season < keep_from
  ) then
    raise exception 'A % or later league uses players from an older season. Nothing was deleted.', keep_from;
  end if;

  delete from leagues where season < keep_from;            get diagnostics n = row_count;
  insert into prelaunch_cleanup_report values (1, 'leagues (cascade: teams, rosters, lineups, drafts, matchups, waivers, trades)', n);
  delete from player_week_stats where season < keep_from;  get diagnostics n = row_count;
  insert into prelaunch_cleanup_report values (2, 'player_week_stats', n);
  delete from stat_weeks where season < keep_from;         get diagnostics n = row_count;
  insert into prelaunch_cleanup_report values (3, 'stat_weeks', n);
  delete from ufl_games where season < keep_from;          get diagnostics n = row_count;
  insert into prelaunch_cleanup_report values (4, 'ufl_games', n);
  delete from players where season < keep_from;            get diagnostics n = row_count;
  insert into prelaunch_cleanup_report values (5, 'players (test players + DST units)', n);
  delete from ufl_teams where season < keep_from;          get diagnostics n = row_count;
  insert into prelaunch_cleanup_report values (6, 'ufl_teams', n);

  if (select count(*) from leagues where season < keep_from) + (select count(*) from ufl_games where season < keep_from)
   + (select count(*) from players where season < keep_from) + (select count(*) from ufl_teams where season < keep_from)
   + (select count(*) from stat_weeks where season < keep_from) + (select count(*) from player_week_stats where season < keep_from) > 0 then
    raise exception 'Rows from before % are still there. Nothing was deleted.', keep_from;
  end if;
end $$;

select string_agg(format('%s. %s: %s', step, what, rows_deleted), E'\n' order by step) as removed
from prelaunch_cleanup_report;

commit;
