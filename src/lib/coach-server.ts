import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { League } from "@/lib/league";
import { bestLineup, coachLine, rosterAt, round2, weekAwards, type Award, type CoachLine, type Tx } from "@/lib/coach";

const PAGE = 1000; // PostgREST returns at most 1000 rows per request

/**
 * Coach Rating for every finalized week, a season rating per team, and awards for
 * the latest finalized week. Needs 010 SQL (league_player_week_points).
 */
export async function getCoach(league: League, teams: { id: string; name: string }[]) {
  const supabase = await createClient();
  const teamIds = teams.map((t) => t.id);

  const weekPts: { week: number; player_id: number; points: number }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .rpc("league_player_week_points", { p_league: league.id })
      .order("week")
      .order("player_id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Couldn't load weekly points: ${error.message}`);
    weekPts.push(...((data ?? []) as typeof weekPts));
    if (!data || data.length < PAGE) break;
  }

  const [rs, tx, lu, sw, mu] = await Promise.all([
    supabase.from("roster_spots").select("fantasy_team_id, player_id").eq("league_id", league.id),
    supabase.from("transactions").select("id, type, fantasy_team_id, player_id, details").eq("league_id", league.id).order("id"),
    supabase.from("lineups").select("fantasy_team_id, week, slot, player_id").in("fantasy_team_id", teamIds.length ? teamIds : [""]),
    supabase.from("stat_weeks").select("week").eq("season", league.season).eq("is_final", true).order("week"),
    supabase.from("matchups").select("week, home_team_id, away_team_id, home_points, away_points").eq("league_id", league.id),
  ]);
  const err = rs.error ?? tx.error ?? lu.error ?? sw.error ?? mu.error;
  if (err) throw new Error(`Couldn't load coach data: ${err.message}`);

  const finalWeeks = (sw.data ?? []).map((w) => w.week);
  const current: Record<string, number[]> = Object.fromEntries(teamIds.map((t) => [t, []]));
  for (const r of rs.data ?? []) (current[r.fantasy_team_id] ??= []).push(r.player_id);
  const txs = (tx.data ?? []) as Tx[];

  // Positions + names for everyone who appears on a roster or lineup.
  const ids = new Set<number>();
  for (const r of rs.data ?? []) ids.add(r.player_id);
  for (const l of lu.data ?? []) if (l.player_id) ids.add(l.player_id);
  for (const t of txs) {
    if (t.player_id) ids.add(t.player_id);
    for (const p of [...(t.details?.gave ?? []), ...(t.details?.got ?? [])]) ids.add(p);
  }
  const { data: players, error: pe } = ids.size
    ? await supabase.from("players").select("id, position, full_name").in("id", [...ids])
    : { data: [] as { id: number; position: string; full_name: string }[], error: null };
  if (pe) throw new Error(pe.message);
  const posOf = new Map((players ?? []).map((p) => [p.id, p.position as string]));
  const nameOf = new Map((players ?? []).map((p) => [p.id, p.full_name as string]));

  const ptsByWeek = new Map<number, Map<number, number>>();
  for (const r of weekPts) {
    if (!ptsByWeek.has(r.week)) ptsByWeek.set(r.week, new Map());
    ptsByWeek.get(r.week)!.set(r.player_id, Number(r.points));
  }

  const byWeek: Record<number, Record<string, CoachLine>> = {};
  const startersByWeek: Record<number, Record<string, number[]>> = {};
  /** Highest-scoring starter each finalized week (ties: lower player id). */
  const playerOfWeek: Record<number, { teamId: string; playerId: number; name: string; points: number } | null> = {};
  for (const w of finalWeeks) {
    const pts = (id: number) => ptsByWeek.get(w)?.get(id) ?? 0;
    const rosters = rosterAt(current, txs, w);
    const starters: Record<string, number[]> = Object.fromEntries(teamIds.map((t) => [t, []]));
    for (const l of lu.data ?? []) if (l.week === w && l.player_id) (starters[l.fantasy_team_id] ??= []).push(l.player_id);
    startersByWeek[w] = starters;
    byWeek[w] = {};
    for (const t of teamIds) {
      // Starters always count as on the roster that week (covers any gap in the log).
      const pool = new Set([...(rosters[t] ?? []), ...starters[t]]);
      const best = bestLineup(pool, (id) => posOf.get(id), pts);
      byWeek[w][t] = coachLine(starters[t], best.total, pts);
    }
    let top: (typeof playerOfWeek)[number] = null;
    for (const t of teamIds) {
      for (const id of starters[t] ?? []) {
        const p = pts(id);
        if (!top || p > top.points || (p === top.points && id < top.playerId)) {
          top = { teamId: t, playerId: id, name: nameOf.get(id) ?? "?", points: p };
        }
      }
    }
    playerOfWeek[w] = top;
  }

  const season: Record<string, CoachLine> = {};
  for (const t of teamIds) {
    const a = round2(finalWeeks.reduce((s, w) => s + (byWeek[w]?.[t]?.actual ?? 0), 0));
    const o = round2(finalWeeks.reduce((s, w) => s + (byWeek[w]?.[t]?.optimal ?? 0), 0));
    season[t] = { actual: a, optimal: o, left: round2(o - a), rating: o > 0 ? Math.round((a / o) * 1000) / 10 : null };
  }

  const latest = finalWeeks.length ? finalWeeks[finalWeeks.length - 1] : null;
  let awards: Award[] = [];
  if (latest !== null) {
    const waiverAdds: Record<string, Set<number>> = {};
    for (const t of txs) {
      if (t.type === "waiver_add" && t.fantasy_team_id && t.player_id && Number(t.details?.week ?? 0) <= latest) {
        (waiverAdds[t.fantasy_team_id] ??= new Set()).add(t.player_id);
      }
    }
    awards = weekAwards({
      lines: byWeek[latest],
      names: Object.fromEntries(teams.map((t) => [t.id, t.name])),
      matchups: (mu.data ?? [])
        .filter((m) => m.week === latest && m.home_points !== null && m.away_points !== null)
        .map((m) => ({ home: m.home_team_id, away: m.away_team_id, homePts: Number(m.home_points), awayPts: Number(m.away_points) })),
      starters: startersByWeek[latest],
      waiverAdds,
      pts: (id) => ptsByWeek.get(latest)?.get(id) ?? 0,
      playerName: (id) => nameOf.get(id) ?? "?",
    });
  }

  return { finalWeeks, byWeek, season, latest, awards, playerOfWeek };
}
