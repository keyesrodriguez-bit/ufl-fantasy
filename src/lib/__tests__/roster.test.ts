import { describe, expect, it } from "vitest";
import { dropChoices, moveError, type RosterLimits } from "@/lib/roster";

const LIMITS: RosterLimits = { roster_size: 12, position_max: { QB: 1, RB: 4, WR: 5, TE: 3, K: 1, DST: 1 } };
const mk = (spec: string) => spec.split(" ").map((pos, i) => ({ id: i + 1, position: pos }));
// Full legal roster: QB, 3 RB, 4 WR, 2 TE, K, DST = 12
const FULL = mk("QB RB RB RB WR WR WR WR TE TE K DST");
const ids = (ps: { id: number }[]) => ps.map((p) => p.id);

describe("moveError", () => {
  it("blocks +QB / -TE when already at the QB limit (the Dec 9 bug)", () => {
    expect(moveError(FULL, [9], [{ id: 99, position: "QB" }], LIMITS)).toBe("That would give the team 2 QB (max 1).");
  });
  it("allows +QB / -QB", () => {
    expect(moveError(FULL, [1], [{ id: 99, position: "QB" }], LIMITS)).toBeNull();
  });
  it("blocks adding to a full roster without a drop", () => {
    expect(moveError(FULL, [], [{ id: 99, position: "RB" }], LIMITS)).toMatch(/max out at 12/);
  });
  it("allows a free add when there's room and the position is under its limit", () => {
    expect(moveError(FULL.slice(0, 11), [], [{ id: 99, position: "RB" }], LIMITS)).toBeNull();
  });
  it("grandfathers an existing overage: 6 RBs can still swap WR for WR, but can't add a 7th RB", () => {
    const over = mk("QB RB RB RB RB RB RB WR WR TE K DST");
    expect(moveError(over, [8], [{ id: 99, position: "WR" }], LIMITS)).toBeNull();
    expect(moveError(over, [2], [{ id: 99, position: "RB" }], LIMITS)).toBeNull();
    expect(moveError(over, [8], [{ id: 99, position: "RB" }], LIMITS)).toBe("That would give the team 7 RB (max 4).");
  });
});

describe("dropChoices", () => {
  it("adding a QB at the QB limit: only your QB can go", () => {
    const c = dropChoices(FULL, { id: 99, position: "QB" }, LIMITS);
    expect(c.noDropOk).toBe(false);
    expect(ids(c.allowed)).toEqual([1]);
    expect(c.reason).toMatch(/only one you can drop/);
  });
  it("adding a TE with room under the TE limit on a full roster: anyone can go", () => {
    const c = dropChoices(FULL, { id: 99, position: "TE" }, LIMITS);
    expect(c.noDropOk).toBe(false);
    expect(c.allowed).toHaveLength(12);
    expect(c.reason).toMatch(/roster is full/);
  });
  it("adding a WR at the WR limit: only WRs", () => {
    const fiveWr = mk("QB RB RB WR WR WR WR WR TE K DST");
    const c = dropChoices(fiveWr, { id: 99, position: "WR" }, LIMITS);
    expect(c.noDropOk).toBe(false);
    expect(ids(c.allowed)).toEqual([4, 5, 6, 7, 8]);
    expect(c.reason).toMatch(/5 WR \(limit 5\)/);
  });
  it("open spot and under the limit: no drop needed, no restriction", () => {
    const c = dropChoices(FULL.slice(0, 11), { id: 99, position: "RB" }, LIMITS);
    expect(c).toMatchObject({ noDropOk: true, reason: null });
    expect(c.allowed).toHaveLength(11);
  });
});
