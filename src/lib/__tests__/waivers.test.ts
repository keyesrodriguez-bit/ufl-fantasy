import { describe, expect, it } from "vitest";
import { claimRuns, shortEastern, waiverUntil } from "../waivers";
import { buildFeed } from "../activity";

const sun = Date.parse("2027-03-28T20:00:00Z");
const thu = Date.parse("2027-04-01T16:00:00Z");
const wed = "2027-03-31T13:00:00Z";

describe("waiver wording", () => {
  it("shows Eastern time, minutes only when needed", () => {
    expect(shortEastern(wed)).toBe("Wed 9 AM");
    expect(shortEastern("2027-04-01T19:12:00Z")).toBe("Thu 3:12 PM");
  });
  it("says Wednesday, or the end of the week when stats are late", () => {
    expect(waiverUntil({ clearsAt: wed, locked: true }, sun)).toBe("Wed 9 AM ET");
    expect(waiverUntil({ clearsAt: wed, locked: true }, thu)).toBe("the week is final");
    expect(claimRuns({ clearsAt: wed, locked: true }, thu)).toBe("as soon as the week is final");
    expect(claimRuns({ clearsAt: "2027-04-02T16:00:00Z", locked: false }, thu)).toBe("Fri 12 PM ET");
  });
});

it("activity tells free agent adds from claims", () => {
  const tx = (id: number, type: string, via: string) => ({ id, type, fantasy_team_id: "A", player_id: id, details: { week: 2, via }, created_at: "2027-04-01T16:00:00Z" });
  const feed = buildFeed([tx(1, "drop", "free_agent"), tx(2, "waiver_add", "free_agent"), tx(3, "drop", "waiver"), tx(4, "waiver_add", "waiver")]);
  expect(feed.map((e) => e.kind === "claim" && [e.add, e.drop, e.free])).toEqual([[4, 3, false], [2, 1, true]]);
});
