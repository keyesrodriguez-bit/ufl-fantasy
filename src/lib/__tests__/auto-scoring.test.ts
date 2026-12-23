import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { autoPicks, type TeamPreview } from "../fox-import";
import { findFoxGame, parseFoxScores } from "../foxsports";
import { projectTeam } from "../projection";
import { weekPhase } from "../week-phase";

const team = (lines: TeamPreview["lines"], notes: string[] = []): TeamPreview => ({ teamId: 1, abbrev: "ORL", oppScore: 10, lines, dst: { playerId: 9, line: { sacks: 2 } }, notes, plays: false, settled: false });
const sheets = { 1: [{ id: 1, full_name: "John Smith", position: "WR" }, { id: 2, full_name: "Al Back", position: "RB" }] };

describe("automatic import picks", () => {
  it("saves clean matches and the DST, passes parser notes on", () => {
    const r = autoPicks([team([{ name: "John Smith", short: "J. Smith", playerId: 1, line: { rec: 3, rec_yds: 40 } }], ["K note"])], sheets);
    expect(r.picks).toEqual([{ playerId: 1, line: { rec: 3, rec_yds: 40 }, plays: false }, { playerId: 9, line: { sacks: 2 }, plays: false }]);
    expect(r.notes).toEqual(["ORL: K note"]);
  });

  it("two names for one player: the exact one wins, the other is reported, nothing is added up", () => {
    const r = autoPicks(
      [team([
        { name: "Jalen Smith", short: "J. Smith", playerId: 1, line: { rec: 9, rec_yds: 150 } },
        { name: "John Smith", short: "J. Smith", playerId: 1, line: { rec: 3, rec_yds: 40 } },
      ])],
      sheets,
    );
    expect(r.picks[0]).toEqual({ playerId: 1, line: { rec: 3, rec_yds: 40 }, plays: false });
    expect(r.notes).toEqual(["ORL: Jalen Smith could be John Smith, not saved (9 Rec, 150 Rec yds)."]);
  });

  it("two inexact names for one player: neither is saved", () => {
    const l = (name: string) => ({ name, short: "J. Smith", playerId: 1, line: { rec: 1, rec_yds: 5 } });
    const r = autoPicks([team([l("Jalen Smith"), l("Jim Smith")])], sheets);
    expect(r.picks.map((p) => p.playerId)).toEqual([9]);
    expect(r.notes).toHaveLength(2);
  });

  it("an unknown player is reported only if he'd have scored", () => {
    const r = autoPicks(
      [team([
        { name: "New Guy", short: "N. Guy", playerId: null, line: { rec: 2, rec_yds: 11, targets: 4 } },
        { name: "No Catch", short: "N. Catch", playerId: null, line: { targets: 2 } },
      ])],
      sheets,
    );
    expect(r.notes).toEqual(["ORL: New Guy isn't on the player list (2 Rec, 11 Rec yds)."]);
  });
});

describe("season guard on Fox links", () => {
  const links = parseFoxScores(readFileSync(new URL("./fixtures/fox-scores-reg-wk1.html", import.meta.url), "utf8"));
  it("ignores last year's game between the same teams", () => {
    expect(findFoxGame(links, "St. Louis Battlehawks", "DC Defenders", 2026)?.id).toBe(88);
    expect(findFoxGame(links, "St. Louis Battlehawks", "DC Defenders", 2027)).toBeNull();
  });
});

describe("week phase", () => {
  const now = Date.parse("2027-03-29T12:00:00Z");
  const g = (hoursAgo: number, is_final = false) => ({ kickoff_at: new Date(now - hoursAgo * 3600e3).toISOString(), is_final });
  it("walks upcoming → live → awaiting → unofficial → final", () => {
    expect(weekPhase(false, false, [g(-5)], now)).toBe("upcoming");
    expect(weekPhase(false, true, [g(1), g(-20)], now)).toBe("live");
    expect(weekPhase(false, true, [g(30, true), g(-3)], now)).toBe("live");
    expect(weekPhase(false, true, [g(30, true), g(5)], now)).toBe("awaiting");
    expect(weekPhase(false, true, [g(30, true), g(5, true)], now)).toBe("unofficial");
    expect(weekPhase(true, true, [g(30, true)], now)).toBe("final");
  });
});

it("a starter waiting on his box score keeps his projection", () => {
  const p = projectTeam([
    { status: "awaiting", points: 0, proj: { mean: 14, sd: 6 }, hasGame: true },
    { status: "played", points: 8, proj: { mean: 20, sd: 6 }, hasGame: true },
  ]);
  expect(p).toEqual({ projected: 22, sd: 6, known: true });
});
