import { describe, expect, it } from "vitest";
import { matchTeam, parseSchedule, type SchedTeam } from "../schedule-import";

const TEAMS: SchedTeam[] = [
  { id: 1, name: "Colorado Stampede", abbrev: "COL" },
  { id: 2, name: "Columbus Aviators", abbrev: "CLB" },
  { id: 3, name: "Dallas Renegades", abbrev: "DAL" },
  { id: 4, name: "DC Defenders", abbrev: "DC" },
  { id: 5, name: "Louisville Kings", abbrev: "LOU" },
  { id: 6, name: "Orlando Storm", abbrev: "ORL" },
  { id: 7, name: "Rhode Island Breakers", abbrev: "RI" },
  { id: 8, name: "St. Louis Battlehawks", abbrev: "STL" },
];

const p = (t: string) => parseSchedule(t, 2027, TEAMS);

const WEEK1 = `Week 1 – March 26-29
RI @ COL, 2027-03-26 20:00
CLB @ DAL, 2027-03-27 15:00
DC @ LOU, 2027-03-27 18:00
ORL @ STL, 2027-03-28 13:00`;

describe("parseSchedule structure", () => {
  it("parses a header-style block", () => {
    const r = p(WEEK1);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.games).toEqual([
      { line: 2, week: 1, awayId: 7, homeId: 1, kickoffLocal: "2027-03-26T20:00" },
      { line: 3, week: 1, awayId: 2, homeId: 3, kickoffLocal: "2027-03-27T15:00" },
      { line: 4, week: 1, awayId: 4, homeId: 5, kickoffLocal: "2027-03-27T18:00" },
      { line: 5, week: 1, awayId: 6, homeId: 8, kickoffLocal: "2027-03-28T13:00" },
    ]);
  });

  it("accepts header variants (WEEK 3, Week 3:)", () => {
    const r = p("WEEK 3\nRI @ COL, 4/9 8pm\nWeek 4:\nDC @ LOU, 4/16 8pm");
    expect(r.errors).toEqual([]);
    expect(r.games.map((g) => g.week)).toEqual([3, 4]);
  });

  it("parses explicit-week CSV and lets it override the header", () => {
    const r = p("Week 1\n2, RI @ COL, 2027-04-02 20:00\nDC @ LOU, 2027-03-26 20:00");
    expect(r.errors).toEqual([]);
    expect(r.games.map((g) => [g.week, g.line])).toEqual([
      [2, 2],
      [1, 3],
    ]);
  });

  it("parses tab-separated lines and 'at'", () => {
    const r = p("1\tRhode Island Breakers at Colorado Stampede\tFri, Mar 26\t8:00 PM\tFOX");
    expect(r.errors).toEqual([]);
    expect(r.games[0]).toMatchObject({ week: 1, awayId: 7, homeId: 1, kickoffLocal: "2027-03-26T20:00" });
  });

  it("ignores comments, blank lines, and counts original line numbers", () => {
    const r = p("# schedule\n\nWeek 1\n  # note\nRI @ COL, 3/26 8pm\n\nDC @ LOU, 3/26 8pm");
    expect(r.games.map((g) => g.line)).toEqual([5, 7]);
  });

  it("ignores trailing TV fields", () => {
    const csv = p("1, RI @ COL, 2027-03-26, 8 PM ET, FOX");
    const csv2 = p("1, RI @ COL, Fri, Mar 26, 8:00 PM, ESPN");
    const tab = p("1\tRI @ COL\t3/26/2027 8:00 PM\tABC");
    for (const r of [csv, csv2, tab]) {
      expect(r.errors).toEqual([]);
      expect(r.games[0]?.kickoffLocal).toBe("2027-03-26T20:00");
    }
  });
});

describe("date formats", () => {
  it.each([
    "2027-03-26 8 PM",
    "3/26/2027 8 PM",
    "3/26 8 PM",
    "Mar 26 8 PM",
    "March 26 8 PM",
    "Fri, Mar 26 8 PM",
    "Friday March 26, 2027 8 PM",
    "Fri Mar 26th 8 PM",
  ])("parses %s", (dt) => {
    const r = p(`1\tRI @ COL\t${dt}`);
    expect(r.errors).toEqual([]);
    expect(r.games[0]?.kickoffLocal).toBe("2027-03-26T20:00");
  });

  it("uses explicit year when given and season otherwise", () => {
    expect(parseSchedule("1\tRI @ COL\t3/26/2028 8pm", 2027, TEAMS).games[0]?.kickoffLocal).toBe(
      "2028-03-26T20:00",
    );
  });

  it("rejects impossible dates", () => {
    const r = p("1, RI @ COL, 2/30 8pm");
    expect(r.games).toEqual([]);
    expect(r.errors).toEqual(['Line 1: bad or missing date: "1, RI @ COL, 2/30 8pm"']);
  });
});

describe("time formats", () => {
  it.each([
    ["20:00", "20:00"],
    ["8:00 PM", "20:00"],
    ["8 PM", "20:00"],
    ["8pm", "20:00"],
    ["8:00 p.m.", "20:00"],
    ["8:30 PM ET", "20:30"],
    ["8:30 pm EST", "20:30"],
    ["1:05 PM EDT", "13:05"],
    ["09:15", "09:15"],
  ])("parses %s", (t, hhmm) => {
    const r = p(`1\tRI @ COL\t2027-03-26 ${t}`);
    expect(r.errors).toEqual([]);
    expect(r.games[0]?.kickoffLocal).toBe(`2027-03-26T${hhmm}`);
  });

  it("handles 12 AM and 12 PM", () => {
    expect(p("1\tRI @ COL\t3/26 12 AM").games[0]?.kickoffLocal).toBe("2027-03-26T00:00");
    expect(p("1\tRI @ COL\t3/26 12:30 AM").games[0]?.kickoffLocal).toBe("2027-03-26T00:30");
    expect(p("1\tRI @ COL\t3/26 12 PM").games[0]?.kickoffLocal).toBe("2027-03-26T12:00");
    expect(p("1\tRI @ COL\t3/26 12:30 pm").games[0]?.kickoffLocal).toBe("2027-03-26T12:30");
  });

  it("errors on missing or invalid time", () => {
    expect(p("1\tRI @ COL\t3/26").errors).toEqual(['Line 1: bad or missing time: "1\tRI @ COL\t3/26"']);
    expect(p("1\tRI @ COL\t3/26 13 PM").errors).toHaveLength(1);
    expect(p("1\tRI @ COL\t3/26 25:00").errors).toHaveLength(1);
  });
});

describe("matchTeam", () => {
  it("matches abbrev, full name, nickname and city, case-insensitively", () => {
    expect(matchTeam("ri", TEAMS)?.id).toBe(7);
    expect(matchTeam("Rhode Island Breakers", TEAMS)?.id).toBe(7);
    expect(matchTeam("  breakers ", TEAMS)?.id).toBe(7);
    expect(matchTeam("Rhode   Island", TEAMS)?.id).toBe(7);
    expect(matchTeam("DC", TEAMS)?.id).toBe(4);
    expect(matchTeam("D.C. Defenders", TEAMS)?.id).toBe(4);
    expect(matchTeam("Dallas", TEAMS)?.id).toBe(3);
  });

  it("treats St and Saint as the same", () => {
    expect(matchTeam("Saint Louis", TEAMS)?.id).toBe(8);
    expect(matchTeam("St. Louis", TEAMS)?.id).toBe(8);
    expect(matchTeam("St Louis Battlehawks", TEAMS)?.id).toBe(8);
    expect(matchTeam("Battlehawks", TEAMS)?.id).toBe(8);
  });

  it("returns null for unknown or ambiguous input", () => {
    expect(matchTeam("Seattle", TEAMS)).toBeNull();
    expect(matchTeam("", TEAMS)).toBeNull();
    const dup = [
      ...TEAMS,
      { id: 9, name: "New York Giants", abbrev: "NYG" },
      { id: 10, name: "New York Jets", abbrev: "NYJ" },
    ];
    expect(matchTeam("New York", dup)).toBeNull();
    expect(matchTeam("Jets", dup)?.id).toBe(10);
  });
});

describe("errors and warnings", () => {
  it("rejects vs / vs. and says to use @ or at", () => {
    for (const sep of ["vs", "vs."]) {
      const line = `1, RI ${sep} COL, 3/26 8pm`;
      const r = p(line);
      expect(r.games).toEqual([]);
      expect(r.errors).toHaveLength(1);
      expect(r.errors[0]).toMatch(/^Line 1: .*"@" or "at".*away/);
      expect(r.errors[0]).toContain(`"${line}"`);
    }
  });

  it("errors when no week is known", () => {
    const r = p("RI @ COL, 3/26 8pm");
    expect(r.games).toEqual([]);
    expect(r.errors[0]).toMatch(/^Line 1: missing week/);
  });

  it("errors on week out of range (explicit and header)", () => {
    expect(p("0, RI @ COL, 3/26 8pm").errors[0]).toMatch(/week out of range/);
    expect(p("11, RI @ COL, 3/26 8pm").errors[0]).toMatch(/week out of range/);
    const r = p("Week 11\nRI @ COL, 3/26 8pm");
    expect(r.errors).toHaveLength(2);
    expect(r.games).toEqual([]);
  });

  it("quotes unknown team names with the original line", () => {
    const line = "1, Seattle @ COL, 3/26 8pm";
    expect(p(line).errors).toEqual([`Line 1: unknown team "Seattle": "${line}"`]);
  });

  it("errors when a team plays itself", () => {
    expect(p("1, RI @ Breakers, 3/26 8pm").errors[0]).toMatch(/^Line 1: same team/);
  });

  it("errors on a team appearing twice in one week", () => {
    const r = p("Week 1\nRI @ COL, 3/26 8pm\nDC @ RI, 3/27 8pm");
    expect(r.games).toHaveLength(1);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/^Line 3: Rhode Island Breakers already plays in Week 1 \(line 2\)/);
  });

  it("allows the same team in different weeks but flags exact duplicates", () => {
    const ok = p("1, RI @ COL, 3/26 8pm\n2, RI @ COL, 4/2 8pm");
    expect(ok.errors).toEqual([]);
    const dup = p("1, RI @ COL, 3/26 8pm\n1, RI @ COL, 3/27 8pm");
    expect(dup.errors[0]).toMatch(/^Line 2: duplicate game \(same as line 1\)/);
  });

  it("warns when a week's game count differs from teams/2", () => {
    const r = p(
      "Week 1\nRI @ COL, 3/26 8pm\nCLB @ DAL, 3/26 8pm\nDC @ LOU, 3/26 8pm\n" +
        "Week 2\nRI @ COL, 4/2 8pm\nCLB @ DAL, 4/2 8pm\nDC @ LOU, 4/2 8pm\nORL @ STL, 4/2 8pm",
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual(["Week 1 has 3 games (expected 4)"]);
  });
});
