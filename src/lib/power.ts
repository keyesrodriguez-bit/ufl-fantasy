// All-play record, power rankings and manager stats. Pure, so it can be unit-tested.

export type Rec = { w: number; l: number; t: number };
export const pct = (r: Rec) => (r.w + r.l + r.t ? (r.w + r.t / 2) / (r.w + r.l + r.t) : 0);
export const recText = (r: Rec) => `${r.w}-${r.l}${r.t ? `-${r.t}` : ""}`;

/**
 * All-play ("breakdown") record: every finalized week, each team is compared with every
 * other team's score that week. Shows how a team would do without schedule luck.
 * Scores are rounded to cents first so float noise never makes a fake win.
 */
export function allPlay(weekScores: Record<number, Record<string, number>>): Record<string, Rec> {
  const out: Record<string, Rec> = {};
  for (const scores of Object.values(weekScores)) {
    const teams = Object.keys(scores);
    for (const a of teams) {
      const r = (out[a] ??= { w: 0, l: 0, t: 0 });
      const sa = Math.round(scores[a] * 100);
      for (const b of teams) {
        if (a === b) continue;
        const sb = Math.round(scores[b] * 100);
        if (sa > sb) r.w++;
        else if (sa < sb) r.l++;
        else r.t++;
      }
    }
  }
  return out;
}

/** Rank points: best gets n, worst gets 1; ties share the average. */
function rankPoints(values: Record<string, number>): Record<string, number> {
  const ids = Object.keys(values);
  const sorted = [...ids].sort((a, b) => values[a] - values[b]); // ascending
  const out: Record<string, number> = {};
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && Math.abs(values[sorted[j + 1]] - values[sorted[i]]) < 1e-9) j++;
    const avg = (i + 1 + (j + 1)) / 2;
    for (let k = i; k <= j; k++) out[sorted[k]] = avg;
    i = j + 1;
  }
  return out;
}

export type PowerRow = { teamId: string; rank: number; score: number; record: Rec; allPlay: Rec; pointsFor: number };

/**
 * Power rank (CBS-style): add up a team's rank points in three things — real win %,
 * points for, and all-play win % — so a lucky 5-1 team with low scoring falls below
 * an unlucky 3-3 team that scores every week. Ties: points for.
 */
export function powerRankings(input: { record: Record<string, Rec>; pointsFor: Record<string, number>; allPlay: Record<string, Rec> }): PowerRow[] {
  const teams = Object.keys(input.record);
  const winPts = rankPoints(Object.fromEntries(teams.map((t) => [t, pct(input.record[t])])));
  const pfPts = rankPoints(Object.fromEntries(teams.map((t) => [t, input.pointsFor[t] ?? 0])));
  const apPts = rankPoints(Object.fromEntries(teams.map((t) => [t, pct(input.allPlay[t] ?? { w: 0, l: 0, t: 0 })])));
  const rows = teams.map((t) => ({
    teamId: t,
    rank: 0,
    score: winPts[t] + pfPts[t] + apPts[t],
    record: input.record[t],
    allPlay: input.allPlay[t] ?? { w: 0, l: 0, t: 0 },
    pointsFor: input.pointsFor[t] ?? 0,
  }));
  rows.sort((a, b) => b.score - a.score || b.pointsFor - a.pointsFor || a.teamId.localeCompare(b.teamId));
  rows.forEach((r, i) => (r.rank = i + 1));
  return rows;
}

export type ManagerRow = {
  teamId: string;
  rating: number | null; // season Coach %
  left: number; // season points left on the bench
  winsLost: number; // losses (or ties) a best-possible lineup would have won
  perfect: number; // weeks with the best possible lineup started
  weeks: number;
};

/**
 * Manager stats from finalized weeks. "Wins lost" = games you lost or tied where your best
 * possible lineup would have beaten what your opponent actually scored.
 */
export function managerStats(
  byWeek: Record<number, Record<string, { actual: number; optimal: number; left: number; rating: number | null }>>,
  matchups: { week: number; home: string; away: string; homePts: number; awayPts: number }[],
): ManagerRow[] {
  const teams = new Set<string>();
  for (const w of Object.values(byWeek)) for (const t of Object.keys(w)) teams.add(t);
  const rows: Record<string, ManagerRow> = {};
  for (const t of teams) rows[t] = { teamId: t, rating: null, left: 0, winsLost: 0, perfect: 0, weeks: 0 };
  const actual: Record<string, number> = Object.fromEntries([...teams].map((t) => [t, 0]));
  const optimal: Record<string, number> = Object.fromEntries([...teams].map((t) => [t, 0]));
  const cents = (n: number) => Math.round(n * 100);
  for (const [wk, lines] of Object.entries(byWeek)) {
    for (const [t, c] of Object.entries(lines)) {
      actual[t] += c.actual;
      optimal[t] += c.optimal;
      rows[t].weeks++;
      if (c.rating === 100) rows[t].perfect++;
    }
    for (const m of matchups.filter((x) => x.week === Number(wk))) {
      const sides: [string, number, number][] = [
        [m.home, m.homePts, m.awayPts],
        [m.away, m.awayPts, m.homePts],
      ];
      for (const [me, mine, theirs] of sides) {
        const opt = lines[me]?.optimal;
        if (opt === undefined || !rows[me]) continue;
        if (cents(mine) <= cents(theirs) && cents(opt) > cents(theirs)) rows[me].winsLost++;
      }
    }
  }
  for (const t of teams) {
    rows[t].left = Math.round((optimal[t] - actual[t]) * 100) / 100;
    rows[t].rating = optimal[t] > 0 ? Math.round((actual[t] / optimal[t]) * 1000) / 10 : null;
  }
  return [...teams].map((t) => rows[t]).sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1) || a.left - b.left);
}
