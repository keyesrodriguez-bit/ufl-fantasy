import { describe, expect, it } from "vitest";
import { bestLineup, coachLine, rosterAt, weekAwards, type Tx } from "@/lib/coach";

const POS: Record<number, string> = { 1: "QB", 2: "RB", 3: "RB", 4: "WR", 5: "WR", 6: "WR", 7: "TE", 8: "K", 9: "DST", 10: "QB" };
const PTS: Record<number, number> = { 1: 20, 2: 12, 3: 9, 4: 15, 5: 8, 6: 11, 7: 6, 8: 7, 9: 5, 10: 25 };
const pos = (id: number) => POS[id];
const pts = (id: number) => PTS[id] ?? 0;

describe("bestLineup", () => {
  it("fills each slot with the top eligible player and FLEX with the best leftover", () => {
    const { lineup, total } = bestLineup([1, 2, 3, 4, 5, 6, 7, 8, 9], pos, pts);
    expect(lineup).toEqual({ QB: 1, RB: 2, WR1: 4, WR2: 6, TE: 7, K: 8, DST: 9, FLEX: 3 });
    expect(total).toBe(20 + 12 + 15 + 11 + 6 + 7 + 5 + 9);
  });

  it("leaves a slot empty when nobody fits", () => {
    const { lineup, total } = bestLineup([1, 4], pos, pts);
    expect(lineup.RB).toBeNull();
    expect(lineup.FLEX).toBeNull();
    expect(total).toBe(35);
  });

  it("only starts one QB even with two on the roster", () => {
    const { lineup } = bestLineup([1, 10], pos, pts);
    expect(lineup.QB).toBe(10);
    expect(Object.values(lineup)).not.toContain(1);
  });
});

describe("coachLine", () => {
  it("rates actual vs optimal and reports points left on the bench", () => {
    expect(coachLine([1, 4], 50, pts)).toEqual({ actual: 35, optimal: 50, left: 15, rating: 70 });
  });
  it("never rates above 100% and handles a zero week", () => {
    expect(coachLine([1], 10, pts).rating).toBe(100);
    expect(coachLine([], 0, pts).rating).toBeNull();
  });
  it("rounds to 2 decimals (matches the dry-run hand check)", () => {
    const p = (id: number) => ({ 1: 75.14 })[id] ?? 0;
    expect(coachLine([1], 82.94, p)).toEqual({ actual: 75.14, optimal: 82.94, left: 7.8, rating: 90.6 });
  });
});

describe("rosterAt", () => {
  const current = { A: [1, 2, 99], B: [4, 5] };
  const txs: Tx[] = [
    { id: 1, type: "draft", fantasy_team_id: "A", player_id: 1, details: null },
    { id: 2, type: "waiver_add", fantasy_team_id: "A", player_id: 99, details: { week: 3 } },
    { id: 3, type: "drop", fantasy_team_id: "A", player_id: 3, details: { week: 3 } },
    { id: 4, type: "trade", fantasy_team_id: null, player_id: null, details: { week: 2, team_a: "A", team_b: "B", gave: [6], got: [2] } },
  ];

  it("undoes moves after the requested week, newest first", () => {
    const wk1 = rosterAt(current, txs, 1);
    expect([...wk1.A].sort((a, b) => a - b)).toEqual([1, 3, 6]);
    expect([...wk1.B].sort((a, b) => a - b)).toEqual([2, 4, 5]);
  });

  it("keeps moves that happened on or before the week", () => {
    const wk2 = rosterAt(current, txs, 2);
    expect([...wk2.A].sort((a, b) => a - b)).toEqual([1, 2, 3]);
    const wk3 = rosterAt(current, txs, 3);
    expect([...wk3.A].sort((a, b) => a - b)).toEqual([1, 2, 99]);
  });

  it("does not mutate today's roster", () => {
    rosterAt(current, txs, 1);
    expect(current.A).toEqual([1, 2, 99]);
  });
});

describe("weekAwards", () => {
  const lines = {
    A: { actual: 75.14, optimal: 82.94, left: 7.8, rating: 90.6 },
    B: { actual: 60, optimal: 80.4, left: 20.4, rating: 74.6 },
    C: { actual: 50, optimal: 50, left: 0, rating: 100 },
  };
  const names = { A: "Keyes", B: "Bravo", C: "Charlie" };
  const awards = weekAwards({
    lines,
    names,
    matchups: [
      { home: "A", away: "B", homePts: 75.14, awayPts: 60 },
      { home: "C", away: "B", homePts: 50, awayPts: 50.2 },
    ],
    starters: { A: [1, 4], B: [2], C: [7] },
    waiverAdds: { A: new Set([4]) },
    pts,
    playerName: (id) => `Player ${id}`,
  });
  const by = Object.fromEntries(awards.map((a) => [a.key, a]));

  it("picks high score, closest game, bench blunder and best coach", () => {
    expect(by.high).toMatchObject({ team: "Keyes", value: "75.14" });
    expect(by.close).toMatchObject({ team: "Bravo", value: "by 0.20", detail: "over Charlie" });
    expect(by.bench).toMatchObject({ team: "Bravo", value: "20.40" });
    expect(by.coach).toMatchObject({ title: "Perfect lineup", team: "Charlie", value: "100%" });
  });

  it("finds the best starter acquired on waivers", () => {
    expect(by.steal).toMatchObject({ team: "Keyes", value: "15.00", detail: "Player 4" });
  });

  it("returns nothing for a league with no teams", () => {
    expect(weekAwards({ lines: {}, names: {}, matchups: [], starters: {}, waiverAdds: {}, pts, playerName: String })).toEqual([]);
  });
});
