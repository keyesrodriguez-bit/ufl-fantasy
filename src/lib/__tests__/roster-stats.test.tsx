import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { kickoffLabel, matchupTone, ordinal, shortConditions } from "../roster-stats";
import { LineupEditor } from "@/app/leagues/[id]/team/[teamId]/lineup-editor";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/app/leagues/[id]/actions", () => ({ saveLineup: vi.fn(), dropPlayer: vi.fn() }));

describe("roster stat helpers", () => {
  it("writes ordinals", () => {
    expect([1, 2, 3, 4, 8, 11, 12, 13, 21].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "8th", "11th", "12th", "13th", "21st"]);
  });
  it("colors the top and bottom quarter only", () => {
    expect([1, 2, 3, 6, 7, 8].map((r) => matchupTone(r, 8))).toEqual(["tough", "tough", null, null, "easy", "easy"]);
    expect(matchupTone(1, 2)).toBeNull();
  });
  it("drops calm wind from the weather", () => {
    expect(shortConditions("33° · 7 mph wind")).toBe("33°");
    expect(shortConditions("61° · 8 mph wind (gusts 19) · 45% rain")).toBe("61° · 45% rain");
    expect(shortConditions("61° · 16 mph wind (gusts 30) · storms")).toBe("61° · 16 mph wind · storms");
    expect(shortConditions("Dome")).toBe("Dome");
    expect(shortConditions(null)).toBeNull();
  });
  it("shortens on-the-hour kickoffs, in Eastern time", () => {
    expect(kickoffLabel("2026-12-20T21:00:00Z")).toBe("Sun 4 PM");
    expect(kickoffLabel("2027-04-03T00:30:00Z")).toBe("Fri 8:30 PM");
  });
});

describe("Team page roster", () => {
  const qb = { id: 1, full_name: "ORL QB1", position: "QB", status: "active", ufl_team: { abbrev: "ORL" } };
  const rb = { id: 2, full_name: "DAL RB1", position: "RB", status: "active", ufl_team: { abbrev: "DAL" } };
  const base = {
    leagueId: "l", teamId: "t", week: 5, players: [qb, rb] as never, initialSlots: { QB: 1 }, lockedIds: [1], canEdit: true,
    kickoffs: { 1: "2026-12-20T21:00:00Z", 2: "2026-12-19T18:00:00Z" }, weekFinal: false, weekHasGames: true,
    seasonAvg: { 1: 18.8, 2: 20.1 }, posRanks: { 1: "QB5", 2: "RB1" }, lastPoints: { 1: 21.4 },
    proj: { 1: { mean: 17.9, floor: 9, ceiling: 27 }, 2: { mean: 15.2, floor: 5, ceiling: 25 } },
    matchups: { 1: { opp: "vs STL", weather: "67°", rank: { rank: 3, teams: 8 } }, 2: { opp: "@ DC", weather: null, rank: { rank: 8, teams: 8 } } },
  };
  const text = (p: object) => renderToStaticMarkup(<LineupEditor {...base} points={{}} {...p} />).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

  it("keeps the projection for a locked player with no box score", () => {
    const t = text({});
    expect(t).toContain("|ORL vs STL · Sun 4 PM · 67°|");
    expect(t).toContain("|3rd|21.4|18.8|17.9|9–27|–|");
    expect(t).toContain("|17.90|Projected|");
  });
  it("shows the score beside the projection once it's in", () => {
    const t = text({ points: { 1: 22.5 } });
    expect(t).toContain("|17.9|9–27|22.50|");
    expect(t).toContain("|22.50|Proj 17.9|");
  });
  it("has no projection, opponent rank or last-week columns when there's nothing to put in them", () => {
    const t = text({ week: 1, weekFinal: true, canEdit: false, proj: {}, points: { 1: 22.5 }, lastPoints: {}, matchups: { 1: { opp: "vs STL", weather: null, rank: null } } });
    expect(t).toContain("|Player|Avg|Pts|");
    expect(t).not.toContain("Proj");
  });
});
