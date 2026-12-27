import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import type { League } from "@/lib/league";
import { projectWeek, type GameLine, type GameWeatherInput, type ModelGame, type ModelPlayer, type Pos, type Projection, type StarterInput } from "@/lib/model";
import { easternDate, getEspnLines } from "@/lib/espn";
import { getNamedStarters, resolveStarters } from "@/lib/starters";
import { getGameWeather } from "@/lib/weather-server";
import { weatherFactor, weatherLabel } from "@/lib/weather";

const PAGE = 1000; // PostgREST returns at most 1000 rows per request

/**
 * Model projections (mean, sd, floor, ceiling) for every player in the league's season for
 * one week. Inputs are all automatic: box-score points, the UFL schedule, ESPN lines,
 * game-day weather (Open-Meteo) and named starting QBs (starters.ts).
 * Cached per request (several components on one page can ask).
 */
export const getProjections = cache(async (league: League, week: number): Promise<Record<number, Projection>> => {
  const supabase = await createClient();
  const points: { week: number; player_id: number; points: number }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .rpc("league_player_week_points", { p_league: league.id })
      .lt("week", week)
      .order("week")
      .order("player_id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Couldn't load weekly points: ${error.message}`);
    points.push(...((data ?? []) as typeof points).map((r) => ({ ...r, points: Number(r.points) })));
    if (!data || data.length < PAGE) break;
  }
  const [{ data: pl, error: pe }, { data: gm, error: ge }, { data: tm, error: te }] = await Promise.all([
    supabase.from("players").select("id, full_name, position, ufl_team_id").eq("season", league.season).neq("status", "released").range(0, 4999),
    supabase.from("ufl_games").select("id, week, home_team_id, away_team_id, kickoff_at, is_final").eq("season", league.season),
    supabase.from("ufl_teams").select("id, abbrev").eq("season", league.season),
  ]);
  const err = pe ?? ge ?? te;
  if (err) throw new Error(`Couldn't load projection data: ${err.message}`);

  const players: ModelPlayer[] = (pl ?? []).map((p) => ({ id: p.id, position: p.position as Pos, uflTeamId: p.ufl_team_id }));
  const games: ModelGame[] = (gm ?? []).map((g) => ({ week: g.week, home: g.home_team_id, away: g.away_team_id }));

  // Lines for this week's games (test seasons / no network → none; the model doesn't need them).
  const abbrev = new Map((tm ?? []).map((t) => [t.id, t.abbrev as string]));
  const idOf = new Map((tm ?? []).map((t) => [t.abbrev as string, t.id]));
  const thisWeek = (gm ?? []).filter((g) => g.week === week);
  let lines: GameLine[] = [];
  let weather: GameWeatherInput[] = [];
  let starters: StarterInput[] = [];
  if (thisWeek.length) {
    starters = resolveStarters(await getNamedStarters(league.season, week), (pl ?? []).filter((p) => p.position === "QB"), idOf).map((s) => ({ week, ...s }));
    const wx = await getGameWeather(
      thisWeek.map((g) => ({ id: g.id, kickoff_at: g.kickoff_at, home: abbrev.get(g.home_team_id) ?? "", away: abbrev.get(g.away_team_id) ?? "", is_final: g.is_final })),
    );
    weather = thisWeek.flatMap((g) => {
      const w = wx[g.id];
      return w ? [{ week, home: g.home_team_id, away: g.away_team_id, factor: weatherFactor(w), label: weatherLabel(w) }] : [];
    });
    const espn = await getEspnLines(thisWeek.map((g) => easternDate(g.kickoff_at)));
    lines = espn.flatMap((l) => {
      const home = idOf.get(l.home);
      const away = idOf.get(l.away);
      const g = thisWeek.find((x) => x.home_team_id === home && x.away_team_id === away);
      return g && home && away && abbrev.has(home) ? [{ week, home, away, spread: l.spread, total: l.total }] : [];
    });
  }

  return Object.fromEntries(projectWeek({ players, games, points, week, lines, weather, starters }));
});
