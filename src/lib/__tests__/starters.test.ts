import { describe, expect, it } from "vitest";
import { parseStarters, resolveStarters } from "../starters";

const src = "https://example.com/a";
const file = (starters: unknown) => ({ season: 2027, week: 3, starters });

describe("parseStarters", () => {
  it("keeps complete rows and ignores the rest", () => {
    const rows = [{ team: "orl", qb: " Jack Plummer ", source: src }, { team: "DC", qb: "", source: src }, { team: "STL", qb: "Luis Perez" }, { team: "DAL", qb: null, source: src }, null];
    expect(parseStarters(file(rows), 2027, 3)).toEqual([{ team: "ORL", qb: "Jack Plummer" }]);
  });
  it("drops a team listed twice", () => {
    expect(parseStarters(file([{ team: "DC", qb: "A B", source: src }, { team: "DC", qb: "C D", source: src }]), 2027, 3)).toEqual([]);
  });
  it("refuses another week's file and junk", () => {
    expect(parseStarters(file([{ team: "DC", qb: "A B", source: src }]), 2027, 4)).toEqual([]);
    for (const x of [null, "x", {}, file("x")]) expect(parseStarters(x, 2027, 3)).toEqual([]);
  });
});

describe("resolveStarters", () => {
  const ids = new Map([["RI", 1], ["DC", 2]]);
  const qbs = [
    { id: 10, full_name: "Dorian Thompson-Robinson", ufl_team_id: 1 },
    { id: 11, full_name: "Jordan Ta'amu", ufl_team_id: 2 },
  ];
  it("matches hyphens and apostrophes on the right team only", () => {
    const named = [{ team: "RI", qb: "Dorian Thompson Robinson" }, { team: "DC", qb: "Jordan Ta’amu" }];
    expect(resolveStarters(named, qbs, ids)).toEqual([{ team: 1, playerId: 10 }, { team: 2, playerId: 11 }]);
    expect(resolveStarters([{ team: "RI", qb: "Jordan Ta'amu" }, { team: "XX", qb: "Jordan Ta'amu" }], qbs, ids)).toEqual([]);
  });
});
