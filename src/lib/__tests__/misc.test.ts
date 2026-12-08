import { afterEach, describe, expect, it, vi } from "vitest";
import { rankPlayers } from "@/lib/rankings";
import { easternLocalToIso, formatEastern } from "@/lib/time";
import { weekContext } from "@/lib/week";

describe("rankPlayers", () => {
  const players = [
    { id: 1, position: "WR", full_name: "Bee" },
    { id: 2, position: "WR", full_name: "Ace" },
    { id: 3, position: "QB", full_name: "Cee" },
    { id: 4, position: "RB", full_name: "Dee" },
  ];
  const season = {
    1: { games: 2, total: 30, avg: 15 },
    2: { games: 1, total: 15, avg: 15 },
    3: { games: 2, total: 40, avg: 20 },
    4: { games: 0, total: 0, avg: 0 },
  };

  it("ranks by PPG, then total, and labels position ranks", () => {
    const r = rankPlayers(players, season);
    expect(r[3]).toEqual({ overall: 1, pos: 1, label: "QB1" });
    expect(r[1]).toEqual({ overall: 2, pos: 1, label: "WR1" });
    expect(r[2]).toEqual({ overall: 3, pos: 2, label: "WR2" });
  });

  it("skips players with no games", () => {
    expect(rankPlayers(players, season)[4]).toBeUndefined();
  });
});

describe("Eastern time", () => {
  it("handles standard time (EST, UTC-5)", () => {
    expect(easternLocalToIso("2026-12-19T15:00")).toBe("2026-12-19T20:00:00.000Z");
  });
  it("handles daylight time (EDT, UTC-4) for the UFL season", () => {
    expect(easternLocalToIso("2027-03-26T20:00")).toBe("2027-03-27T00:00:00.000Z");
  });
  it("round-trips through the display format", () => {
    expect(formatEastern("2027-03-27T00:00:00.000Z")).toMatch(/Fri, Mar 26.*8:00\sPM ET/);
  });
});

describe("weekContext", () => {
  afterEach(() => vi.useRealTimers());
  const games = [
    { week: 1, home_team_id: 1, away_team_id: 2, kickoff_at: "2027-03-27T00:00:00Z" },
    { week: 1, home_team_id: 3, away_team_id: 4, kickoff_at: "2027-03-28T17:00:00Z" },
    { week: 2, home_team_id: 1, away_team_id: 3, kickoff_at: "2027-04-03T17:00:00Z" },
  ];

  it("current week = earliest week with a game still to play; locks teams that kicked off", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-03-27T12:00:00Z"));
    const ctx = weekContext(games, 10, undefined);
    expect(ctx.currentWeek).toBe(1);
    expect([...ctx.lockedUflTeams].sort()).toEqual([1, 2]);
  });

  it("falls back to the last week once everything has kicked off, and honors a valid ?week", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-05-01T00:00:00Z"));
    expect(weekContext(games, 10, undefined).currentWeek).toBe(2);
    expect(weekContext(games, 10, "1").week).toBe(1);
    expect(weekContext(games, 10, "11").week).toBe(2);
  });
});
