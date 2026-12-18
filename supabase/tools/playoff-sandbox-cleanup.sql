-- Removes everything supabase/tools/playoff-sandbox.sql made (season 2098 only).
delete from leagues where season = 2098;            -- teams, rosters, lineups, matchups, waivers, transactions cascade
delete from player_week_stats where season = 2098;
delete from stat_weeks where season = 2098;
delete from ufl_games where season = 2098;
delete from players where season = 2098;
delete from ufl_teams where season = 2098;
select (select count(*) from leagues where season = 2098) + (select count(*) from players where season = 2098)
     + (select count(*) from ufl_teams where season = 2098) + (select count(*) from stat_weeks where season = 2098)
  as rows_left_should_be_0;
