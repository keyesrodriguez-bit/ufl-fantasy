import type { SeasonLine } from "@/lib/scoreboard";

export type Rank = { overall: number; pos: number; label: string };

/**
 * Rank players by points per game (ties: more total points, then name).
 * Only players with at least one game are ranked. `label` is the position rank
 * as fantasy players say it, e.g. "WR3".
 */
export function rankPlayers(
  players: { id: number; position: string; full_name: string }[],
  season: Record<number, SeasonLine>,
): Record<number, Rank> {
  const ranked = players
    .filter((p) => (season[p.id]?.games ?? 0) > 0)
    .sort(
      (a, b) =>
        season[b.id].avg - season[a.id].avg ||
        season[b.id].total - season[a.id].total ||
        a.full_name.localeCompare(b.full_name),
    );
  const posCount: Record<string, number> = {};
  const out: Record<number, Rank> = {};
  ranked.forEach((p, i) => {
    posCount[p.position] = (posCount[p.position] ?? 0) + 1;
    out[p.id] = { overall: i + 1, pos: posCount[p.position], label: `${p.position}${posCount[p.position]}` };
  });
  return out;
}
