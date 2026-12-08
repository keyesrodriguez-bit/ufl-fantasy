-- UFL Fantasy — 010: every player's fantasy points for every week of the league's
-- season, under the league's scoring. Powers Coach Rating (best possible lineup vs
-- the one you set) and weekly awards. Runs as the caller: leagues are member-only.
-- Run AFTER 006–009. Safe to re-run.

create or replace function public.league_player_week_points(p_league uuid)
returns table (week int, player_id int, points numeric)
language sql stable set search_path = public as $$
  select s.week, s.player_id, player_points(s, lg.scoring)
  from leagues lg
  join player_week_stats s on s.season = lg.season
  where lg.id = p_league;
$$;

revoke execute on function public.league_player_week_points(uuid) from public, anon;
grant execute on function public.league_player_week_points(uuid) to authenticated;
