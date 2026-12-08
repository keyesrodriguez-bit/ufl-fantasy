-- UFL Fantasy — 009: season points per player, scored with each league's rules.
-- Powers season totals / averages on the Players (waivers) and Team pages.
-- games = weeks with a box-score row (the admin stats sheet saves a row for every
-- player on a UFL team's sheet, so a player who didn't record stats counts as 0).
-- Runs as the caller: leagues are member-only, so non-members get no rows.
-- Run AFTER 006–008. Safe to re-run.

create or replace function public.league_player_season_points(p_league uuid)
returns table (player_id int, games int, total numeric, avg numeric)
language sql stable set search_path = public as $$
  select s.player_id,
         count(*)::int as games,
         sum(player_points(s, lg.scoring)) as total,
         round(avg(player_points(s, lg.scoring)), 2) as avg
  from leagues lg
  join player_week_stats s on s.season = lg.season
  where lg.id = p_league
  group by s.player_id;
$$;

revoke execute on function public.league_player_season_points(uuid) from public, anon;
grant execute on function public.league_player_season_points(uuid) to authenticated;
