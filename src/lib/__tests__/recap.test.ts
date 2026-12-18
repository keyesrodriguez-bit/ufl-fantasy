import { describe, expect, it } from "vitest";
import { buildRecap, standingsThrough, type RecapMatchup, type RecapTeam } from "@/lib/recap";
import type { CoachLine } from "@/lib/coach";

const teams6: RecapTeam[] = ["A", "B", "C", "D", "E", "F"].map((n, i) => ({ id: n.toLowerCase(), name: n, draft_slot: i + 1 }));
const g = (week: number, home: string, away: string, h: number | null, a: number | null, is_playoff = false): RecapMatchup => ({
  week,
  home_team_id: home,
  away_team_id: away,
  home_points: h,
  away_points: a,
  is_playoff,
});
const line = (actual: number, optimal: number): CoachLine => ({
  actual,
  optimal,
  left: Math.round((optimal - actual) * 100) / 100,
  rating: optimal > 0 ? Math.round((actual / optimal) * 1000) / 10 : null,
});

describe("standingsThrough", () => {
  const ms = [
    g(1, "a", "b", 50, 40), g(1, "c", "d", 30, 30), g(1, "e", "f", 10, 20),
    g(2, "a", "c", 20, 60), g(2, "b", "d", "45.5" as unknown as number, 45), g(2, "e", "f", 10, 5),
    g(3, "a", "b", 99, 1), // week 3 not final
  ];
  it("orders by win % (ties = half), then points for, then draft slot", () => {
    const s = standingsThrough(teams6, ms, [1, 2], 2);
    expect(s.map((x) => `${x.teamId}${x.w}-${x.l}-${x.t}`)).toEqual(["c1-0-1", "b1-1-0", "a1-1-0", "f1-1-0", "e1-1-0", "d0-1-1"]);
  });
  it("uses points for as the tiebreak", () => {
    const s = standingsThrough(teams6, ms, [1, 2], 2);
    const order = s.map((x) => x.teamId);
    // a 70, b 85.5, e 20, f 25 — all 1-1.
    expect(order.slice(1, 5)).toEqual(["b", "a", "f", "e"]);
  });
  it("ignores weeks that aren't final, later weeks and playoff games", () => {
    const s = standingsThrough(teams6, [...ms, g(9, "a", "c", 1, 2, true)], [1, 2, 3, 9], 2);
    expect(s.find((x) => x.teamId === "a")).toMatchObject({ w: 1, l: 1, pf: 70 });
    expect(standingsThrough(teams6, ms, [1, 2], 1).find((x) => x.teamId === "a")).toMatchObject({ w: 1, l: 0, pf: 50 });
  });
});

describe("buildRecap", () => {
  const base = { league: "Friends League", season: 2027, regularWeeks: 8, teams: teams6 };

  it("regular season: results, highlights and standings movement", () => {
    const ms = [
      g(1, "a", "b", 50, 40), g(1, "c", "d", 30, 31), g(1, "e", "f", 10, 20),
      g(2, "a", "b", 20, 90), g(2, "c", "d", 70, 69.5), g(2, "e", "f", 44, 43),
    ];
    const r = buildRecap({
      ...base,
      week: 2,
      matchups: ms,
      finalWeeks: [1, 2],
      lines: { a: line(20, 40), b: line(90, 90), c: line(70, 80), d: line(69.5, 70), e: line(44, 50), f: line(43, 60) },
      playerOfWeek: { teamId: "b", name: "Big Back", points: 31.4 },
    });
    expect(r.stage).toBe("Regular season");
    expect(r.banner).toBeNull();
    expect(r.results[0]).toEqual({ winner: "B", winnerPts: 90, loser: "A", loserPts: 20, tie: false });
    expect(r.highlights.map((h) => h.label)).toEqual([
      "Player of the week", "High score", "Biggest blowout", "Closest game", "Perfect lineup", "Worst coach",
    ]);
    expect(r.highlights.find((h) => h.label === "Biggest blowout")).toMatchObject({ big: "+70.00", who: "B", detail: "over A" });
    expect(r.highlights.find((h) => h.label === "Closest game")).toMatchObject({ big: "by 0.50", who: "C", detail: "over D" });
    expect(r.highlights.find((h) => h.label === "Worst coach")).toMatchObject({ big: "50%", who: "A", detail: "left 20.00 on the bench" });
    // After week 1: A, D, F (1-0, by PF) then B, C, E. After week 2 all are 1-1, so PF decides.
    const st = r.standings!;
    expect(st.map((s) => s.name)).toEqual(["B", "D", "C", "A", "F", "E"]);
    expect(st.find((s) => s.name === "B")).toMatchObject({ record: "1-1", move: 3 });
    expect(st.find((s) => s.name === "D")).toMatchObject({ record: "1-1", move: 0 });
    expect(st.find((s) => s.name === "A")).toMatchObject({ record: "1-1", move: -3 });
  });

  it("week 1 has no movement arrows", () => {
    const r = buildRecap({ ...base, week: 1, matchups: [g(1, "a", "b", 5, 4)], finalWeeks: [1], lines: {}, playerOfWeek: null });
    expect(r.standings!.every((s) => s.move === null)).toBe(true);
  });

  it("semifinals: final regular-season table (no arrows), banner names the finalists", () => {
    const ms = [g(8, "a", "b", 50, 40), g(8, "c", "d", 30, 20), g(9, "a", "d", 70, 80, true), g(9, "b", "c", 90, 60, true)];
    const r = buildRecap({ ...base, week: 9, matchups: ms, finalWeeks: [8, 9], lines: {}, playerOfWeek: null });
    expect(r.stage).toBe("Semifinals");
    expect(r.standingsTitle).toBe("Final regular season");
    expect(r.standings!.slice(0, 2).map((s) => s.name)).toEqual(["A", "C"]);
    expect(r.standings!.every((s) => s.move === null)).toBe(true);
    expect(r.results).toHaveLength(2);
    expect(r.banner).toBe("D and B play for the title");
  });

  it("championship tie goes to the host (higher seed)", () => {
    const r = buildRecap({ ...base, week: 10, matchups: [g(10, "b", "d", 70, 70, true)], finalWeeks: [10], lines: {}, playerOfWeek: null });
    expect(r.stage).toBe("Championship");
    expect(r.banner).toBe("B win the title");
    expect(r.results[0].tie).toBe(true);
    expect(r.highlights.map((h) => h.label)).toEqual(["Margin"]);
  });

  it("4–5 teams: two-leg final adds both weeks", () => {
    const four = teams6.slice(0, 4);
    const legs = [g(9, "a", "b", 60, 70, true), g(10, "a", "b", 80, 65, true)];
    const r9 = buildRecap({ ...base, teams: four, week: 9, matchups: legs, finalWeeks: [9, 10], lines: {}, playerOfWeek: null });
    expect(r9.stage).toBe("Championship · leg 1 of 2");
    expect(r9.banner).toBe("B lead by 10.00 after leg 1");
    const r10 = buildRecap({ ...base, teams: four, week: 10, matchups: legs, finalWeeks: [9, 10], lines: {}, playerOfWeek: null });
    expect(r10.stage).toBe("Championship · leg 2 of 2");
    expect(r10.banner).toBe("A win the title, 140.00–135.00 over two weeks");
  });
});
