import "server-only";
import { createClient } from "@/lib/supabase/server";
import { GAME_MS, weekPhase } from "@/lib/week-phase";
import { PLAYER_SELECT, SLOTS, type League, type Player, type Slot } from "@/lib/league";

export type BoardPlayer = Player & { ufl_team_id: number | null };
export type LineupRow = { slot: Slot; player?: BoardPlayer; points: number; status: "final" | "played" | "awaiting" | "upcoming" | "none"; kickoff?: string; /** His UFL team's opponent this week, e.g. "@ LOU" or "vs CLB". */ opp?: string };
export type BoardMatchup = {
  id: number;
  home_team_id: string;
  away_team_id: string;
  is_playoff: boolean;
  homePts: number;
  awayPts: number;
};

/**
 * Everything a "week" view needs, in one place: matchups with totals (stored totals once
 * the week is final, live sums before), each team's starters with points, and kickoff
 * info for "left to play". Read-only; same queries the pages already ran.
 */
export async function getWeekBoard(league: League, week: number) {
  const supabase = await createClient();
  const [{ data: matchups, error: e1 }, { data: scores, error: e2 }, { data: sw, error: e3 }, { data: games, error: e4 }] =
    await Promise.all([
      supabase
        .from("matchups")
        .select("id, home_team_id, away_team_id, home_points, away_points, is_playoff")
        .eq("league_id", league.id)
        .eq("week", week)
        .order("id"),
      supabase.rpc("league_week_scores", { p_league: league.id, p_week: week }),
      supabase.from("stat_weeks").select("is_final").eq("season", league.season).eq("week", week).maybeSingle(),
      supabase
        .from("ufl_games")
        .select(
          "id, home_team_id, away_team_id, kickoff_at, is_final, home_score, away_score, home:ufl_teams!ufl_games_home_team_id_fkey(abbrev), away:ufl_teams!ufl_games_away_team_id_fkey(abbrev)",
        )
        .eq("season", league.season)
        .eq("week", week)
        .order("kickoff_at")
        .returns<
          {
            id: number;
            home_team_id: number;
            away_team_id: number;
            kickoff_at: string;
            is_final: boolean;
            home_score: number | null;
            away_score: number | null;
            home: { abbrev: string } | null;
            away: { abbrev: string } | null;
          }[]
        >(),
    ]);
  const err = e1 ?? e2 ?? e3 ?? e4;
  if (err) throw new Error(`Couldn't load week ${week}: ${err.message}`);

  type ScoreRow = { fantasy_team_id: string; slot: string; player_id: number; points: number };
  const rows = (scores ?? []) as ScoreRow[];
  const ids = [...new Set(rows.map((r) => r.player_id))];
  const { data: players, error: e5 } = ids.length
    ? await supabase.from("players").select(`${PLAYER_SELECT}, ufl_team_id`).in("id", ids).returns<BoardPlayer[]>()
    : { data: [] as BoardPlayer[], error: null };
  if (e5) throw new Error(e5.message);
  const playerById = new Map((players ?? []).map((p) => [p.id, p]));

  const isFinal = !!sw?.is_final;
  const now = Date.now();
  // Who has a box score this week? A started game with no stats yet is "awaiting", not a real 0.
  const { data: statRows, error: e6 } = ids.length
    ? await supabase.from("player_week_stats").select("player_id").eq("season", league.season).eq("week", week).in("player_id", ids)
    : { data: [] as { player_id: number }[], error: null };
  if (e6) throw new Error(e6.message);
  const hasStats = new Set((statRows ?? []).map((r) => r.player_id));
  const doneTeams = new Set((games ?? []).filter((g) => g.is_final).flatMap((g) => [g.home_team_id, g.away_team_id]));
  const kickoffByUflTeam = new Map<number, string>();
  const oppByUflTeam = new Map<number, string>();
  for (const g of games ?? []) {
    kickoffByUflTeam.set(g.home_team_id, g.kickoff_at);
    kickoffByUflTeam.set(g.away_team_id, g.kickoff_at);
    if (g.away) oppByUflTeam.set(g.home_team_id, `vs ${g.away.abbrev}`);
    if (g.home) oppByUflTeam.set(g.away_team_id, `@ ${g.home.abbrev}`);
  }

  const lineup = (teamId: string): LineupRow[] =>
    SLOTS.map((slot) => {
      const r = rows.find((x) => x.fantasy_team_id === teamId && x.slot === slot);
      const player = r ? playerById.get(r.player_id) : undefined;
      const kickoff = player?.ufl_team_id && player.status !== "released" ? kickoffByUflTeam.get(player.ufl_team_id) : undefined;
      const status: LineupRow["status"] = !player
        ? "none"
        : isFinal
          ? "final"
          : kickoff && new Date(kickoff).getTime() > now
            ? "upcoming"
            : kickoff
              ? hasStats.has(player.id) || doneTeams.has(player.ufl_team_id!)
                ? "played"
                : "awaiting"
              : "none";
      return { slot, player, points: r ? Number(r.points) : 0, status, kickoff, opp: kickoff ? oppByUflTeam.get(player!.ufl_team_id!) : undefined };
    });

  const liveTotal = (teamId: string) =>
    rows.filter((r) => r.fantasy_team_id === teamId).reduce((s, r) => s + Number(r.points), 0);
  const total = (teamId: string, stored: number | null) => (isFinal && stored !== null ? Number(stored) : liveTotal(teamId));

  const board: BoardMatchup[] = (matchups ?? []).map((m) => ({
    id: m.id,
    home_team_id: m.home_team_id,
    away_team_id: m.away_team_id,
    is_playoff: m.is_playoff,
    homePts: total(m.home_team_id, m.home_points),
    awayPts: total(m.away_team_id, m.away_points),
  }));

  const leftToPlay = (teamId: string) => lineup(teamId).filter((r) => r.status === "upcoming").length;
  const nextKickoff = (teamIds: string[]) => {
    const times = teamIds
      .flatMap((t) => lineup(t))
      .filter((r) => r.status === "upcoming" && r.kickoff)
      .map((r) => r.kickoff!)
      .sort();
    return times[0];
  };
  const anyStarted = (games ?? []).some((g) => new Date(g.kickoff_at).getTime() <= now) || rows.some((r) => Number(r.points) !== 0);

  const phase = weekPhase(isFinal, anyStarted, games ?? [], now);

  // Real UFL games this week, for the broadcast ticker.
  const ticker = (games ?? []).map((g) => {
    const a = g.away?.abbrev ?? "?";
    const h = g.home?.abbrev ?? "?";
    const final = g.is_final && g.home_score !== null && g.away_score !== null;
    return {
      id: g.id,
      final,
      home: h,
      away: a,
      kickoff_at: g.kickoff_at as string,
      tag: final ? "Final" : new Date(g.kickoff_at).getTime() <= now - GAME_MS ? "Awaiting stats" : new Date(g.kickoff_at).getTime() <= now ? "In play" : shortKickoff(g.kickoff_at),
      text: final ? `${a} ${g.away_score} · ${h} ${g.home_score}` : `${a} @ ${h}`,
    };
  });

  return { week, isFinal, phase, matchups: board, lineup, leftToPlay, nextKickoff, ticker };
}

export async function getCurrentWeek(leagueId: string): Promise<number> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("league_current_week", { p_league: leagueId });
  if (error) throw new Error(error.message);
  return (data as number) ?? 1;
}

/** "Sun 3:00 PM" in Eastern Time. */
export function shortKickoff(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });
}

/** Orient a matchup so the given team is on the left. */
export function orient(m: BoardMatchup, teamId?: string | null) {
  const flip = teamId && m.home_team_id === teamId;
  return flip
    ? { leftId: m.home_team_id, rightId: m.away_team_id, leftPts: m.homePts, rightPts: m.awayPts }
    : { leftId: m.away_team_id, rightId: m.home_team_id, leftPts: m.awayPts, rightPts: m.homePts };
}

export type SeasonLine = { games: number; total: number; avg: number };

/** Season totals per player under this league's scoring (needs 009 SQL). */
export async function getSeasonPoints(leagueId: string): Promise<Record<number, SeasonLine>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("league_player_season_points", { p_league: leagueId });
  if (error) throw new Error(`Couldn't load season points: ${error.message}`);
  return Object.fromEntries(
    ((data ?? []) as { player_id: number; games: number; total: number; avg: number }[]).map((r) => [
      r.player_id,
      { games: r.games, total: Number(r.total), avg: Number(r.avg) },
    ]),
  );
}
