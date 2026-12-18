import { describe, expect, it } from "vitest";
import { buildFeed, feedPlayerIds, type ActivityTx } from "../activity";
import { issueSummary, lineupIssues, suggestLineup, type HelpPlayer } from "../lineup-help";
import { allPlay, managerStats, powerRankings, recText } from "../power";
import { normCdf, projectTeam, winProbability } from "../projection";
import { statLine } from "../stats";

const tx = (id: number, type: string, team: string | null, player: number | null, details: ActivityTx["details"] = null): ActivityTx => ({
  id,
  type,
  fantasy_team_id: team,
  player_id: player,
  details,
  created_at: `2026-12-0${Math.min(9, id)}T12:00:00Z`,
});

describe("activity feed", () => {
  it("pairs a waiver drop with its add, collapses the draft, newest first", () => {
    const feed = buildFeed([
      tx(1, "draft", "A", 10, { round: 1 } as never),
      tx(2, "draft", "B", 11),
      tx(3, "drop", "A", 10, { week: 2, via: "waiver" }),
      tx(4, "waiver_add", "A", 12, { week: 2 }),
      tx(5, "drop", "B", 11, { week: 2 }),
      tx(6, "trade", "A", null, { team_a: "A", gave: [12], team_b: "B", got: [13], week: 3, offer: 4 }),
      tx(7, "commish_edit", "A", 10),
      tx(8, "waiver_add", "B", 14, { week: 3 }),
    ]);
    expect(feed.map((e) => e.kind)).toEqual(["claim", "trade", "drop", "claim", "draft"]);
    expect(feed[3]).toMatchObject({ kind: "claim", teamId: "A", add: 12, drop: 10, week: 2 });
    expect(feed[0]).toMatchObject({ kind: "claim", add: 14, drop: null });
    expect(feed[1]).toMatchObject({ kind: "trade", viaOffer: true, gave: [12], got: [13] });
    expect(feed[4]).toMatchObject({ kind: "draft", picks: 2 });
    expect(feedPlayerIds(feed).sort((a, b) => a - b)).toEqual([10, 11, 12, 13, 14]);
  });

  it("doesn't pair a waiver drop with another team's add", () => {
    const feed = buildFeed([tx(1, "drop", "A", 10, { week: 1, via: "waiver" }), tx(2, "waiver_add", "B", 12, { week: 1 })]);
    expect(feed.map((e) => e.kind)).toEqual(["claim", "drop"]);
  });
});

const P = (id: number, position: string): HelpPlayer => ({ id, position, full_name: `P${id}` });
const roster = [P(1, "QB"), P(2, "RB"), P(3, "RB"), P(4, "WR"), P(5, "WR"), P(6, "WR"), P(7, "TE"), P(8, "K"), P(9, "DST"), P(10, "RB")];

describe("lineup help", () => {
  it("flags empty slots and starters with no game, skipping locked ones", () => {
    const slots = { QB: 1, RB: 2, WR1: 4, WR2: null, TE: 7, FLEX: 3, K: 8, DST: 9 };
    const noGame = new Set([3, 8]);
    const issues = lineupIssues(slots, roster, (id) => !noGame.has(id), (id) => id === 8);
    expect(issues).toEqual([
      { kind: "empty", slot: "WR2" },
      { kind: "no_game", slot: "FLEX", playerId: 3, name: "P3" },
    ]);
    expect(issueSummary(issues)).toBe("1 empty slot (WR) and 1 starter with no game (P3)");
  });

  it("suggests the best lineup by projection, keeping locked starters", () => {
    const proj: Record<number, number> = { 1: 20, 2: 5, 3: 12, 4: 9, 5: 14, 6: 11, 7: 6, 8: 7, 9: 4, 10: 10 };
    const current = { QB: 1, RB: 2, WR1: 4, WR2: 5, TE: 7, FLEX: 10, K: 8, DST: 9 };
    const next = suggestLineup(current, roster, (id) => proj[id], (id) => id === 2); // RB 2 is locked
    expect(next).toEqual({ QB: 1, RB: 2, WR1: 5, WR2: 6, TE: 7, K: 8, DST: 9, FLEX: 3 });
    // Pressing it again changes nothing.
    expect(suggestLineup(next, roster, (id) => proj[id], (id) => id === 2)).toEqual(next);
  });

  it("leaves a slot empty when nobody unlocked fits", () => {
    const next = suggestLineup({}, [P(1, "QB"), P(2, "WR")], () => 5, () => false);
    expect(next.QB).toBe(1);
    expect(next.WR1).toBe(2);
    expect(next.TE).toBeNull();
    expect(next.FLEX).toBeNull();
  });
});

describe("power rankings and manager stats", () => {
  const weeks = { 1: { A: 100, B: 90, C: 80, D: 70 }, 2: { A: 60, B: 95, C: 95, D: 50 } };
  it("computes all-play records with ties", () => {
    const ap = allPlay(weeks);
    expect(recText(ap.A)).toBe("4-2");
    expect(recText(ap.B)).toBe("4-1-1");
    expect(recText(ap.C)).toBe("3-2-1");
    expect(recText(ap.D)).toBe("0-6");
  });

  it("ranks by win %, points for and all-play together", () => {
    const rows = powerRankings({
      record: { A: { w: 2, l: 0, t: 0 }, B: { w: 1, l: 1, t: 0 }, C: { w: 1, l: 1, t: 0 }, D: { w: 0, l: 2, t: 0 } },
      pointsFor: { A: 160, B: 185, C: 175, D: 120 },
      allPlay: allPlay(weeks),
    });
    expect(rows.map((r) => r.teamId)).toEqual(["B", "A", "C", "D"]);
    // B: win% 2.5 (shared with C) + PF 4 + all-play 4; A: 4 + 2 + 3.
    expect(rows.map((r) => r.score)).toEqual([10.5, 9, 7.5, 3]);
    expect(rows[0].rank).toBe(1);
  });

  it("counts wins lost to the bench and perfect weeks", () => {
    const byWeek = {
      1: { A: { actual: 80, optimal: 100, left: 20, rating: 80 }, B: { actual: 90, optimal: 90, left: 0, rating: 100 } },
      2: { A: { actual: 70, optimal: 70, left: 0, rating: 100 }, B: { actual: 60, optimal: 75, left: 15, rating: 80 } },
    };
    const rows = managerStats(byWeek, [
      { week: 1, home: "A", away: "B", homePts: 80, awayPts: 90 },
      { week: 2, home: "A", away: "B", homePts: 70, awayPts: 60 },
    ]);
    const a = rows.find((r) => r.teamId === "A")!;
    const b = rows.find((r) => r.teamId === "B")!;
    expect(a).toMatchObject({ winsLost: 1, perfect: 1, left: 20, weeks: 2, rating: 88.2 });
    expect(b).toMatchObject({ winsLost: 1, perfect: 1, left: 15, rating: 90.9 }); // lost 60–70 with a 75 bench
  });
});

describe("projections", () => {
  it("adds points scored to PPG for players still to play; no-game starters add nothing", () => {
    const p = projectTeam([
      { status: "final", points: 12.5, proj: { mean: 10, sd: 5 }, hasGame: true },
      { status: "upcoming", points: 0, proj: { mean: 15, sd: 7.5 }, hasGame: true },
      { status: "upcoming", points: 0, proj: { mean: 9, sd: 4.5 }, hasGame: false },
      { status: "none", points: 0, proj: null, hasGame: false },
    ]);
    expect(p.projected).toBe(27.5);
    expect(p.sd).toBeCloseTo(7.5);
    expect(p.known).toBe(true);
  });

  it("win probability is symmetric, clamped while games remain, certain when done", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
    expect(normCdf(1.96)).toBeCloseTo(0.975, 3);
    const a = { projected: 100, sd: 10 };
    const b = { projected: 90, sd: 10 };
    expect(winProbability(a, b)).toBe(76);
    expect(winProbability(b, a)).toBe(24);
    expect(winProbability({ projected: 200, sd: 1 }, { projected: 50, sd: 1 })).toBe(99);
    expect(winProbability({ projected: 80, sd: 0 }, { projected: 79, sd: 0 })).toBe(100);
    expect(winProbability({ projected: 80, sd: 0 }, { projected: 80, sd: 0 })).toBe(50);
  });
});

describe("stat line", () => {
  it("skips zeros but always shows points allowed for DST", () => {
    expect(statLine("QB", { pass_yds: 231, pass_td: 2, pass_int: 0, rush_yds: 12 })).toBe("231 Pass yds, 2 Pass TD, 12 Rush yds");
    expect(statLine("DST", { sacks: 3, points_allowed: 0 })).toBe("3 Sacks, 0 Pts allowed");
    expect(statLine("K", {})).toBe("No stats");
  });
});
