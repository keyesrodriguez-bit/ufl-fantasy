// Coach Rating and weekly awards. Pure logic (no DB) so it can be unit-tested.
// Coach Rating = points your starters scored ÷ the best lineup you could have set
// from the players on your roster that week.

export const SLOTS = ["QB", "RB", "WR1", "WR2", "TE", "K", "DST", "FLEX"] as const; // FLEX last: best leftover
export type Slot = (typeof SLOTS)[number];
const SLOT_POS: Record<Slot, string[]> = {
  QB: ["QB"], RB: ["RB"], WR1: ["WR"], WR2: ["WR"], TE: ["TE"], K: ["K"], DST: ["DST"], FLEX: ["RB", "WR", "TE"],
};

export type Tx = {
  id: number;
  type: string;
  fantasy_team_id: string | null;
  player_id: number | null;
  details: { week?: number | string; team_a?: string; team_b?: string; gave?: number[]; got?: number[] } | null;
};

const txWeek = (t: Tx) => Number(t.details?.week ?? 0) || 0;

/**
 * Rosters as they were for `week`: start from today's rosters and undo every move that
 * took effect after that week (newest first). Draft picks have no week, so they stay.
 */
export function rosterAt(current: Record<string, number[]>, txs: Tx[], week: number): Record<string, Set<number>> {
  const r: Record<string, Set<number>> = {};
  for (const [t, ids] of Object.entries(current)) r[t] = new Set(ids);
  const team = (t: string) => (r[t] ??= new Set());
  for (const t of [...txs].sort((a, b) => b.id - a.id)) {
    if (txWeek(t) <= week) continue;
    if (t.type === "waiver_add" && t.fantasy_team_id && t.player_id) team(t.fantasy_team_id).delete(t.player_id);
    else if (t.type === "drop" && t.fantasy_team_id && t.player_id) team(t.fantasy_team_id).add(t.player_id);
    else if (t.type === "trade" && t.details?.team_a && t.details?.team_b) {
      const { team_a, team_b, gave = [], got = [] } = t.details;
      for (const p of gave) { team(team_b).delete(p); team(team_a).add(p); }
      for (const p of got) { team(team_a).delete(p); team(team_b).add(p); }
    }
  }
  return r;
}

/** Best possible lineup: each slot takes the top unused eligible player; FLEX gets the best leftover. */
export function bestLineup(roster: Iterable<number>, position: (id: number) => string | undefined, pts: (id: number) => number) {
  const pool = [...roster].sort((a, b) => pts(b) - pts(a) || a - b);
  const used = new Set<number>();
  const lineup = {} as Record<Slot, number | null>;
  let total = 0;
  for (const slot of SLOTS) {
    const pick = pool.find((id) => !used.has(id) && SLOT_POS[slot].includes(position(id) ?? ""));
    lineup[slot] = pick ?? null;
    if (pick !== undefined) {
      used.add(pick);
      total += pts(pick);
    }
  }
  return { lineup, total: round2(total) };
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

export type CoachLine = { actual: number; optimal: number; left: number; rating: number | null };

export function coachLine(starters: number[], optimal: number, pts: (id: number) => number): CoachLine {
  const actual = round2(starters.reduce((s, id) => s + pts(id), 0));
  const opt = Math.max(optimal, actual); // never below what you actually scored
  return { actual, optimal: opt, left: round2(opt - actual), rating: opt > 0 ? Math.round((actual / opt) * 1000) / 10 : null };
}

export type Award = { key: string; title: string; team?: string; value: string; detail?: string };

export function weekAwards(input: {
  lines: Record<string, CoachLine>;
  names: Record<string, string>;
  matchups: { home: string; away: string; homePts: number; awayPts: number }[];
  /** starters this week: team -> player ids */
  starters: Record<string, number[]>;
  /** player ids each team got on waivers (effective this week or earlier) */
  waiverAdds: Record<string, Set<number>>;
  pts: (id: number) => number;
  playerName: (id: number) => string;
}): Award[] {
  const { lines, names, matchups, starters, waiverAdds, pts, playerName } = input;
  const teams = Object.keys(lines);
  if (!teams.length) return [];
  const out: Award[] = [];
  const by = (f: (t: string) => number) => [...teams].sort((a, b) => f(b) - f(a))[0];

  const high = by((t) => lines[t].actual);
  out.push({ key: "high", title: "High score", team: names[high], value: lines[high].actual.toFixed(2) });

  if (matchups.length) {
    const close = [...matchups].sort((a, b) => Math.abs(a.homePts - a.awayPts) - Math.abs(b.homePts - b.awayPts))[0];
    const winner = close.homePts >= close.awayPts ? close.home : close.away;
    const loser = winner === close.home ? close.away : close.home;
    out.push({
      key: "close",
      title: "Closest game",
      team: names[winner],
      value: `by ${Math.abs(close.homePts - close.awayPts).toFixed(2)}`,
      detail: `over ${names[loser]}`,
    });
  }

  const blunder = by((t) => lines[t].left);
  if (lines[blunder].left > 0) {
    out.push({ key: "bench", title: "Bench blunder", team: names[blunder], value: lines[blunder].left.toFixed(2), detail: "points left on the bench" });
  }

  const coach = by((t) => lines[t].rating ?? -1);
  if (lines[coach].rating !== null) {
    const perfect = lines[coach].rating === 100;
    out.push({ key: "coach", title: perfect ? "Perfect lineup" : "Best coach", team: names[coach], value: `${lines[coach].rating}%`, detail: perfect ? "started the best possible lineup" : "of max points" });
  }

  let steal: { team: string; id: number; p: number } | null = null;
  for (const t of teams) for (const id of starters[t] ?? []) {
    if (waiverAdds[t]?.has(id) && (!steal || pts(id) > steal.p)) steal = { team: t, id, p: pts(id) };
  }
  if (steal && steal.p > 0) {
    out.push({ key: "steal", title: "Waiver steal", team: names[steal.team], value: steal.p.toFixed(2), detail: playerName(steal.id) });
  }
  return out;
}
