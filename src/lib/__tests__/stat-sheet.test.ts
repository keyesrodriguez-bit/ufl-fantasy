import { describe, expect, it } from "vitest";
import { readStatSheet } from "../stat-sheet";

const read = (f: Record<string, string>, ids = [1, 2]) => readStatSheet(ids, (k) => f[k] ?? null, 2026, 1);

describe("team stat sheet", () => {
  it("a player with every box blank or 0 gets no row", () => {
    const r = read({ "1.rec": "3", "1.rec_yds": "40", "2.rec": "", "2.rec_yds": "0" });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ player_id: 1, season: 2026, week: 1, rec: 3, rec_yds: 40, rush_yds: 0, points_allowed: null });
    expect(r.empty).toEqual([2]);
  });
  it("a target with no catch still counts as playing", () => {
    expect(read({ "1.targets": "1" }, [1]).rows).toHaveLength(1);
  });
  it("a defense's shutout is saved; one with no score yet isn't", () => {
    const r = read({ "1.points_allowed": "0", "2.points_allowed": "" });
    expect(r.rows.map((x) => [x.player_id, x.points_allowed])).toEqual([[1, 0]]);
    expect(r.empty).toEqual([2]);
  });
  it("refuses text and stray decimals", () => {
    expect(read({ "1.rec": "x" }).error).toMatch(/isn't a number/);
    expect(read({ "1.rec": "1.5" }).error).toMatch(/Only sacks/);
    expect(read({ "1.sacks": "1.5" }).error).toBeUndefined();
  });
});
