import { describe, expect, it } from "vitest";
import { easternDate, parseScoreboard, parseSummaryLine, spreadFromDetails } from "../espn";

describe("ESPN lines", () => {
  it("reads the home spread from ESPN's details text", () => {
    expect(spreadFromDetails("DC -4.5", "DC", "STL")).toBe(-4.5);
    expect(spreadFromDetails("BHAM -2.5", "ORL", "BHAM")).toBe(2.5);
    expect(spreadFromDetails("EVEN", "DC", "STL")).toBe(0);
    expect(spreadFromDetails("XYZ -3", "DC", "STL")).toBeNull();
    expect(spreadFromDetails(undefined, "DC", "STL")).toBeNull();
  });

  it("parses scoreboard events (line from odds when present)", () => {
    const sb = {
      events: [
        {
          id: "401857538",
          competitions: [
            {
              competitors: [
                { homeAway: "home", team: { abbreviation: "DC" } },
                { homeAway: "away", team: { abbreviation: "STL" } },
              ],
              odds: [{ details: "DC -4.5", overUnder: 46.5 }],
            },
          ],
        },
        { id: "2", competitions: [{ competitors: [{ homeAway: "home", team: { abbreviation: "BHAM" } }, { homeAway: "away", team: { abbreviation: "ORL" } }] }] },
        { competitions: [] },
      ],
    };
    expect(parseScoreboard(sb)).toEqual([
      { id: "401857538", home: "DC", away: "STL", line: { home: "DC", away: "STL", spread: -4.5, total: 46.5 } },
      { id: "2", home: "BHAM", away: "ORL", line: null },
    ]);
    expect(parseScoreboard(null)).toEqual([]);
  });

  it("parses a summary's pickcenter, falling back to the numeric spread", () => {
    expect(parseSummaryLine({ pickcenter: [{ details: "BHAM -2.5", overUnder: 45.5, spread: -2.5 }] }, "BHAM", "ORL")).toEqual({
      home: "BHAM",
      away: "ORL",
      spread: -2.5,
      total: 45.5,
    });
    expect(parseSummaryLine({ pickcenter: [{ overUnder: 40, spread: 3 }] }, "LOU", "ORL")).toMatchObject({ spread: 3, total: 40 });
    expect(parseSummaryLine({}, "A", "B")).toBeNull();
  });

  it("dates games in Eastern time", () => {
    expect(easternDate("2026-04-18T16:30:00Z")).toBe("20260418");
    expect(easternDate("2026-05-11T02:00:00Z")).toBe("20260510"); // 10 PM ET Sunday
  });
});
