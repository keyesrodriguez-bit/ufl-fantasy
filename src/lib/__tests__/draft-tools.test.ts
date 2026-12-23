import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clockText, secondsLeft } from "../draft-clock";
import { gameLines, parseRanking, rankFromLastSeason, type GameLineRow, type RankPlayer } from "../draft-ranks";
import { parseFoxBoxScore } from "../foxsports";
import { linePoints } from "../points";
import { parseRoster, planRoster, type ExistingPlayer } from "../roster-import";

describe("line points", () => {
  it("matches the database's hand-checked arithmetic", () => {
    expect(linePoints({ pass_yds: 250, pass_td: 2, pass_int: 1, rush_yds: 20 })).toBe(18);
    expect(linePoints({ sacks: 3, def_int: 1 }, 13)).toBe(9);
    expect(linePoints({}, 0)).toBe(10);
    expect(linePoints({}, 35)).toBe(-4);
  });
});

describe("last season → draft ranking", () => {
  it("reads both sides of a real box score, one QB-type passer and a DST each", () => {
    const rows = gameLines(parseFoxBoxScore(readFileSync(new URL("./fixtures/fox-boxscore-90.html", import.meta.url), "utf8")));
    const teams = [...new Set(rows.map((r) => r.team))];
    expect(teams).toHaveLength(2);
    for (const t of teams) {
      expect(rows.filter((r) => r.team === t && r.guess === "DST")).toHaveLength(1);
      expect(rows.filter((r) => r.team === t && r.guess === "QB").length).toBeGreaterThanOrEqual(1);
      expect(rows.filter((r) => r.team === t && r.guess === "K").length).toBeGreaterThanOrEqual(1);
    }
    expect(rows.every((r) => Number.isFinite(r.points))).toBe(true);
  });

  const g = (name: string, guess: GameLineRow["guess"], points: number, n = 1): GameLineRow[] =>
    Array.from({ length: n }, () => ({ name, short: name, team: "orlando-storm", guess, points, line: {} }));
  it("ranks by value over replacement, follows players to new teams, damps one-game wonders", () => {
    const players: RankPlayer[] = [
      { id: 1, full_name: "Star Back", position: "RB", team: "DC" },
      { id: 2, full_name: "One Game", position: "RB", team: "DC" },
      { id: 3, full_name: "Plain Back", position: "RB", team: "DC" },
      { id: 4, full_name: "Rookie", position: "WR", team: "DC" },
      { id: 5, full_name: "Orlando Storm DST", position: "DST", team: "ORL" },
    ];
    const r = rankFromLastSeason(players, [...g("Star Back", "RB", 18, 10), ...g("One Game", "RB", 22), ...g("Plain Back", "REC", 5, 10), ...g("orlando-storm", "DST", 8, 10)]);
    expect(r.filter((x) => x.id !== 5).map((x) => x.id)).toEqual([1, 2, 3]);
    expect(r[0]).toEqual({ id: 1, ppg: 18, games: 10 });
    expect(r.find((x) => x.id === 4)).toBeUndefined();
    expect(r.find((x) => x.id === 5)?.games).toBe(10);
  });

  it("parses an edited list and refuses unknown, doubled or ambiguous names", () => {
    const pool: RankPlayer[] = [
      { id: 1, full_name: "John Smith", position: "WR", team: "ORL" },
      { id: 2, full_name: "John Smith", position: "RB", team: "DC" },
      { id: 3, full_name: "Al Jones Jr.", position: "QB", team: "DC" },
    ];
    expect(parseRanking("1. Al Jones, QB, DC, 20/g in 9\nJohn Smith, RB\n\n# note\nJohn Smith, WR, ORL", pool)).toEqual({ ids: [3, 2, 1], problems: [] });
    expect(parseRanking("John Smith\nNobody\nAl Jones\nAl Jones", pool).problems).toHaveLength(3);
  });
});

describe("roster paste", () => {
  const T = new Map([["ORL", 1], ["DC", 2]]);
  const saved: ExistingPlayer[] = [
    { id: 1, full_name: "Jane Doe", position: "QB", ufl_team_id: 1, status: "active" },
    { id: 2, full_name: "John Smith", position: "WR", ufl_team_id: 1, status: "active" },
    { id: 3, full_name: "Old Vet Jr.", position: "RB", ufl_team_id: 2, status: "released" },
    { id: 4, full_name: "Cut Guy", position: "TE", ufl_team_id: 1, status: "active" },
    { id: 5, full_name: "Other Team", position: "TE", ufl_team_id: 2, status: "active" },
    { id: 6, full_name: "Orlando DST", position: "DST", ufl_team_id: 1, status: "active" },
  ];
  const plan = (text: string, ex = saved) => planRoster(ex, parseRoster(text, T).rows);

  it("adds, moves, brings back, and only offers to release players from pasted teams", () => {
    const p = plan("Jane Doe, QB, ORL\nold vet\tRB\tORL\nNew Kid, WR, ORL");
    expect(p.same).toBe(1);
    expect(p.add.map((r) => r.full_name)).toEqual(["New Kid"]);
    expect(p.update).toEqual([{ id: 3, full_name: "Old Vet Jr.", position: "RB", from: 2, to: 1, wasReleased: true }]);
    expect(p.release.map((r) => r.id)).toEqual([2, 4]);
    expect(p.problems).toEqual([]);
  });

  it("pasting the same list twice changes nothing", () => {
    const text = "Jane Doe, QB, ORL\nJohn Smith, WR, ORL\nCut Guy, TE, ORL\nOther Team, TE, DC";
    const p = plan(text);
    expect([p.add.length, p.update.length, p.release.length, p.same]).toEqual([0, 0, 0, 4]);
  });

  it("two saved players with one name: uses the one on that team, never guesses", () => {
    const twins = [...saved, { id: 7, full_name: "John Smith", position: "WR", ufl_team_id: 2, status: "active" }];
    expect(plan("John Smith, WR, ORL\nJohn Smith, WR, DC", twins)).toMatchObject({ same: 2, add: [], problems: [] });
    const p = planRoster(twins, [{ line: 1, full_name: "John Smith", position: "WR", ufl_team_id: 3 }]);
    expect(p.problems).toHaveLength(1);
    expect(p.add).toEqual([]);
  });

  it("reports repeats, changed positions and bad lines", () => {
    expect(plan("Jane Doe, QB, ORL\nJane Doe, QB, ORL").problems[0]).toContain("also on line 1");
    const pos = plan("Jane Doe, RB, ORL");
    expect(pos.problems[0]).toContain("already on this team as a QB");
    expect(pos.release.map((r) => r.id)).not.toContain(1);
    expect(parseRoster("Jane Doe, LB, ORL\nX, QB, ZZZ", T).problems).toHaveLength(2);
  });
});

describe("pick clock", () => {
  const at = "2027-03-23T00:00:00Z";
  const now = Date.parse(at) + 30_000;
  it("counts from the server's time; none when off or paused", () => {
    expect(secondsLeft({ draft_clock: 90, draft_clock_from: at, draft_paused: false }, now)).toBe(60);
    expect(secondsLeft({ draft_clock: 20, draft_clock_from: at, draft_paused: false }, now)).toBe(0);
    expect(secondsLeft({ draft_clock: 90, draft_clock_from: at, draft_paused: true }, now)).toBeNull();
    expect(secondsLeft({ draft_clock: null, draft_clock_from: at, draft_paused: false }, now)).toBeNull();
    expect([clockText(5), clockText(75), clockText(3700)]).toEqual(["0:05", "1:15", "1:01:40"]);
  });
});
