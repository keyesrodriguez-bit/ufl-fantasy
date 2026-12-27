import { describe, expect, it } from "vitest";
import { autoSubOptions, autoSubRules, brokenPairs, type AutoSub } from "../auto-subs";

const P = (id: number, position: string) => ({ id, position });
const players = [P(1, "RB"), P(2, "WR"), P(3, "WR"), P(4, "RB"), P(5, "WR"), P(6, "TE"), P(7, "QB")];
const slots = { RB: 1, WR1: 2, FLEX: 3 };
const early = "2027-04-03T17:00:00Z", late = "2027-04-04T20:00:00Z";
const kick = { 1: early, 2: late, 3: late, 4: late, 5: early, 6: late };
const none = () => false;
const ids = (x: { id: number }[]) => x.map((p) => p.id);
const pair = (starterId: number, subId: number): AutoSub => ({ starterId, subId, state: "set" });

describe("auto-subs", () => {
  it("defaults to 3 a week, any kickoff", () => {
    expect(autoSubRules({})).toEqual({ max: 3, laterOnly: false });
    expect(autoSubRules({ auto_subs: 0, auto_sub_later_only: true })).toEqual({ max: 0, laterOnly: true });
  });
  it("offers bench players who fit the slot and have a game", () => {
    expect(ids(autoSubOptions("RB", slots, players, [], kick, none, false))).toEqual([4]);
    expect(ids(autoSubOptions("FLEX", slots, players, [], kick, none, false))).toEqual([4, 5, 6]);
    expect(ids(autoSubOptions("FLEX", slots, players, [], { ...kick, 6: undefined as unknown as string }, none, false))).toEqual([4, 5]);
  });
  it("skips subs used elsewhere, locked players and, if the league says so, earlier games", () => {
    expect(ids(autoSubOptions("FLEX", slots, players, [pair(1, 4)], kick, none, false))).toEqual([5, 6]);
    expect(ids(autoSubOptions("RB", slots, players, [pair(1, 4)], kick, none, false))).toEqual([4]);
    expect(ids(autoSubOptions("FLEX", slots, players, [], kick, (id) => id === 6, true))).toEqual([4]);
    expect(autoSubOptions("RB", slots, players, [], kick, (id) => id === 1, false)).toEqual([]);
  });
  it("finds pairs a lineup change would remove", () => {
    expect(brokenPairs(slots, players, [pair(1, 4), pair(3, 6)])).toEqual([]);
    expect(brokenPairs({ ...slots, RB: 4 }, players, [pair(1, 4)])).toHaveLength(1);
    expect(brokenPairs({ RB: 1, WR1: 3, FLEX: 2 }, players, [pair(3, 6)])).toHaveLength(1);
  });
});
