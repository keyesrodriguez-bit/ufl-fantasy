import { describe, expect, it } from "vitest";
import { backtest, projectWeek, type ModelGame, type ModelPlayer, type WeekPoints } from "../model";

// 4 UFL teams (1–4). Week w: 1 v 2, 3 v 4 (weeks 1–3); week 4: 1 v 3, 2 v 4; week 5: 1 v 4, 2 v 3.
const games: ModelGame[] = [
  ...[1, 2, 3].flatMap((w) => [
    { week: w, home: 1, away: 2 },
    { week: w, home: 3, away: 4 },
  ]),
  { week: 4, home: 1, away: 3 },
  { week: 4, home: 2, away: 4 },
  { week: 5, home: 1, away: 4 },
  { week: 5, home: 2, away: 3 },
];

// Each team has one QB (id 10+team) and one WR (id 20+team).
const players: ModelPlayer[] = [1, 2, 3, 4].flatMap((t) => [
  { id: 10 + t, position: "QB" as const, uflTeamId: t },
  { id: 20 + t, position: "WR" as const, uflTeamId: t },
]);

function line(week: number, id: number, points: number): WeekPoints {
  return { week, player_id: id, points };
}

// Weeks 1–3: every QB scores 15, every WR scores 8.
const steady: WeekPoints[] = [1, 2, 3].flatMap((w) => players.map((p) => line(w, p.id, p.position === "QB" ? 15 : 8)));

describe("projectWeek", () => {
  it("projects a named starting QB as a starter and his teammates as sitting", () => {
    // Team 1's backup (id 15) played once in relief for 2 points, after sitting twice.
    const withBackup = [...players, { id: 15, position: "QB" as const, uflTeamId: 1 }];
    const points = [...steady, line(1, 15, 2)];
    const run = (starters?: { week: number; team: number; playerId: number }[]) => projectWeek({ players: withBackup, games, points, week: 4, starters });
    const before = run();
    const p = run([{ week: 4, team: 1, playerId: 15 }]);
    expect(p.get(15)).toMatchObject({ starter: true, pActive: 1 });
    expect(p.get(15)!.mean).toBeGreaterThan(12); // like the league's other starters, not like his relief game
    expect(p.get(11)!.starter).toBe(false);
    expect(p.get(11)!.mean).toBeLessThan(1);
    // Other teams, other positions and other weeks don't change.
    expect(p.get(12)).toEqual(before.get(12));
    expect(p.get(21)).toEqual(before.get(21));
    expect(run([{ week: 5, team: 1, playerId: 15 }])).toEqual(before);
  });

  it("projects a steady player near his average with a 2σ floor/ceiling", () => {
    const p = projectWeek({ players, games, points: steady, week: 4 }).get(11)!;
    expect(p.mean).toBeCloseTo(15, 0);
    expect(p.opp).toBe(3);
    expect(p.ceiling).toBeCloseTo(p.mean + 2 * p.sd, 1);
    expect(p.floor).toBeCloseTo(Math.max(0, p.mean - 2 * p.sd), 1);
    expect(p.pActive).toBe(1);
  });

  it("projects a future week like the next one: his own games keep their full weight", () => {
    // Same opponents every week, one player well above his position. Only the week differs.
    const all = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].flatMap((w) => [
      { week: w, home: 1, away: 2 },
      { week: w, home: 3, away: 4 },
    ]);
    const points = steady.map((x) => (x.player_id === 21 ? { ...x, points: 18 + x.week } : x));
    const at = (week: number) => projectWeek({ players, games: all, points, week });
    for (const w of [5, 8, 10]) expect(at(w)).toEqual(at(4));
    expect(at(10).get(21)!.mean).toBeGreaterThan(at(10).get(22)!.mean + 4);
  });

  it("still uses that week's own opponent", () => {
    // Team 4's defense gives up big QB games; QB 11 meets it in week 5, not week 4.
    const points = steady.map((x) => (x.player_id === 13 ? { ...x, points: 30 } : x));
    const at = (week: number) => projectWeek({ players, games, points, week }).get(11)!;
    expect([at(4).opp, at(5).opp]).toEqual([3, 4]);
    expect(at(5).mean).toBeGreaterThan(at(4).mean);
  });

  it("shrinks one huge game toward the position average", () => {
    const pts = steady.map((x) => (x.player_id === 21 && x.week === 3 ? { ...x, points: 40 } : x));
    // WR 21: 8, 8, 40 → raw recency-weighted mean ≈ 19.5; should land well below that, above 8.
    const p = projectWeek({ players, games, points: pts, week: 4 }).get(21)!;
    expect(p.mean).toBeGreaterThan(9);
    expect(p.mean).toBeLessThan(19);
  });

  it("boosts players facing a defense that gives up a lot (and caps it)", () => {
    // Team 4's defense lets the opposing WR (23) score 30 every week.
    const pts = steady.map((x) => (x.player_id === 23 ? { ...x, points: 30 } : x));
    const proj = projectWeek({ players, games, points: pts, week: 4 });
    // Week 4: WR 22 (team 2) plays team 4 → matchup boost; WR 21 plays team 3 (normal-ish).
    expect(proj.get(22)!.matchup).toBeGreaterThan(1);
    expect(proj.get(22)!.matchup).toBeLessThanOrEqual(1.25);
  });

  it("treats a player who missed his team's last game as probably out", () => {
    const pts = steady.filter((x) => !(x.player_id === 12 && x.week === 3));
    const proj = projectWeek({ players, games, points: pts, week: 4 });
    expect(proj.get(12)!.pActive).toBe(0.35);
    expect(proj.get(12)!.mean).toBeLessThan(proj.get(11)!.mean / 2);
  });

  it("gives 0 to a player with no game that week", () => {
    const proj = projectWeek({ players: [...players, { id: 99, position: "RB", uflTeamId: 9 }], games, points: steady, week: 4 });
    expect(proj.get(99)).toMatchObject({ mean: 0, sd: 0, opp: null, pActive: 0 });
  });

  it("uses default UFL priors before any stats exist (week 1)", () => {
    const p = projectWeek({ players, games, points: [], week: 1 }).get(11)!;
    expect(p.mean).toBeGreaterThan(5);
    expect(p.sd).toBeGreaterThan(0);
  });

  it("uses betting lines: favorites up, the DST facing them down", () => {
    const withDst: ModelPlayer[] = [...players, { id: 31, position: "DST", uflTeamId: 1 }, { id: 33, position: "DST", uflTeamId: 3 }];
    const lines = [
      { week: 4, home: 1, away: 3, spread: -10, total: 50 }, // team 1 implied 30, team 3 implied 20
      { week: 4, home: 2, away: 4, spread: 0, total: 40 }, // 20 / 20
    ];
    const proj = projectWeek({ players: withDst, games, points: steady, week: 4, lines });
    expect(proj.get(11)!.environment).toBeGreaterThan(1); // team 1 QB
    expect(proj.get(13)!.environment).toBeLessThan(1); // team 3 QB
    expect(proj.get(33)!.environment).toBeLessThan(1); // team 3 DST faces a 30-point offense
    expect(proj.get(31)!.environment).toBeGreaterThan(1); // team 1 DST faces a 20-point offense
  });

  it("applies game-day weather to both teams in the game only", () => {
    const factor = { QB: 0.92, WR: 0.92, TE: 0.92, K: 0.85, RB: 1.02, DST: 1.04 };
    const base = projectWeek({ players, games, points: steady, week: 4 });
    const proj = projectWeek({ players, games, points: steady, week: 4, weather: [{ week: 4, home: 1, away: 3, factor, label: "60° · 20 mph wind" }] });
    expect(proj.get(11)!.weather).toBe(0.92);
    expect(proj.get(13)!.weather).toBe(0.92); // the away team in the same game
    expect(proj.get(11)!.mean).toBeCloseTo(base.get(11)!.mean * 0.92, 1);
    expect(proj.get(11)!.conditions).toBe("60° · 20 mph wind");
    expect(proj.get(12)!.weather).toBe(1); // other game
    expect(proj.get(12)!.conditions).toBeNull();
  });

  it("ranks opponents against a position (1 = toughest) once they've played 3 weeks", () => {
    // Team 1's QB scores 25 every week, so team 2 is the easiest QB matchup; team 4's scores 5, so team 3 is the toughest.
    const pts = steady.map((x) => (x.player_id === 11 ? { ...x, points: 25 } : x.player_id === 14 ? { ...x, points: 5 } : x));
    const w4 = projectWeek({ players, games, points: pts, week: 4 }); // 1 v 3, 2 v 4
    expect(w4.get(11)!.oppRank).toEqual({ rank: 1, teams: 4 });
    expect(w4.get(14)!.oppRank).toEqual({ rank: 4, teams: 4 });
    expect(w4.get(21)!.oppRank).toEqual({ rank: 1, teams: 4 }); // every WR scored the same: all tied
    expect(projectWeek({ players, games, points: pts, week: 3 }).get(11)!.oppRank).toBeNull();
  });

  it("never puts the floor below 0", () => {
    const pts = steady.map((x) => (x.player_id === 24 ? { ...x, points: x.week === 2 ? 25 : 0 } : x));
    const p = projectWeek({ players, games, points: pts, week: 4 }).get(24)!;
    expect(p.floor).toBeGreaterThanOrEqual(0);
  });
});

describe("backtest", () => {
  it("scores the model against plain PPG on weeks it can re-run", () => {
    const pts = [...steady, ...players.map((p) => line(4, p.id, p.position === "QB" ? 16 : 7))];
    const r = backtest({ players, games, points: pts }, [2, 3, 4]);
    expect(r.n).toBeGreaterThan(0);
    expect(r.modelMae).not.toBeNull();
    expect(r.ppgMae).not.toBeNull();
  });
});
