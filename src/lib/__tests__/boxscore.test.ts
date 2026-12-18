import { describe, expect, it } from "vitest";
import { extract, matchName, normName, parseBoxScore, teamsIn } from "@/lib/boxscore";

// Synthetic box score in ESPN's copy/paste layout (fake players).
const BOX = [
  "Home Hawks Passing",
  "Sam Arm",
  "#7",
  "TEAM",
  "C/ATT\tYDS\tAVG\tTD\tINT",
  "20/30\t250\t8.3\t2\t1",
  "20/30\t250\t8.3\t2\t1",
  "Home Hawks Rushing",
  "Sam Arm",
  "#7",
  "Rob Runner Jr.",
  "#22",
  "TEAM",
  "CAR\tYDS\tAVG\tTD\tLONG",
  "5\t30\t6.0\t0\t12",
  "15\t90\t6.0\t1\t30",
  "20\t120\t6.0\t1\t30",
  "Home Hawks Receiving",
  "Wes Wide",
  "#11",
  "Rob Runner Jr.",
  "#22",
  "TEAM",
  "REC\tYDS\tAVG\tTD\tLONG\tTGT",
  "8\t180\t22.5\t2\t60\t10",
  "2\t15\t7.5\t0\t9\t3",
  "10\t195\t19.5\t2\t60\t13",
  "Home Hawks Fumbles",
  "Rob Runner Jr.",
  "#22",
  "TEAM",
  "FUM\tLOST\tREC",
  "1\t1\t0",
  "1\t1\t0",
  "Home Hawks Defense",
  "Dee Fender",
  "#50",
  "TEAM",
  "TACKLES\t\t\t\t\t\t",
  "TOT\tSOLO\tSACKS\tTFL\tPD\tQB HTS\tTD",
  "9\t6\t2.5\t2\t1\t3\t1",
  "9\t6\t2.5\t2\t1\t3\t1",
  "Home Hawks Interceptions",
  "Dee Fender",
  "#50",
  "TEAM",
  "INT\tYDS\tTD",
  "1\t40\t1",
  "1\t40\t1",
  "Home Hawks Kicking",
  "Kai Kick",
  "#3",
  "TEAM",
  "FG\tPCT\tLONG\tXP\tPTS",
  "1/2\t50.0\t47\t3/3\t6",
  "1/2\t50.0\t47\t3/3\t6",
  "Away Owls Fumbles",
  "Al Away",
  "#1",
  "Bo Butter",
  "#2",
  "TEAM",
  "FUM\tLOST\tREC",
  "1\t1\t0",
  "2\t1\t0",
  "3\t2\t0",
].join("\n");

describe("parseBoxScore", () => {
  const secs = parseBoxScore(BOX);

  it("finds both teams and every section", () => {
    expect(teamsIn(secs)).toEqual(["Home Hawks", "Away Owls"]);
    expect(secs.filter((s) => s.team === "Home Hawks").map((s) => s.kind)).toEqual([
      "Passing", "Rushing", "Receiving", "Fumbles", "Defense", "Interceptions", "Kicking",
    ]);
  });

  it("lines numbers up with names and keeps the team total separate", () => {
    const rush = secs.find((s) => s.kind === "Rushing")!;
    expect(rush.rows.map((r) => r.name)).toEqual(["Sam Arm", "Rob Runner Jr."]);
    expect(rush.rows[1].cells).toEqual(["15", "90", "6.0", "1", "30"]);
    expect(rush.total?.[1]).toBe("120");
  });

  it("uses the last header row for Defense (two header rows)", () => {
    expect(secs.find((s) => s.kind === "Defense")!.columns).toContain("SACKS");
  });

  it("reads rows with the name inline", () => {
    const inline = parseBoxScore("Away Owls Passing\nPLAYER\tC/ATT\tYDS\tTD\tINT\nAl Away\t10/20\t120\t1\t0\nTEAM\t10/20\t120\t1\t0");
    expect(inline[0].rows).toEqual([{ name: "Al Away", cells: ["10/20", "120", "1", "0"] }]);
    expect(inline[0].columns).toEqual(["C/ATT", "YDS", "TD", "INT"]);
    expect(inline[0].total).toEqual(["10/20", "120", "1", "0"]);
  });
});

describe("extract", () => {
  const secs = parseBoxScore(BOX);
  const home = secs.filter((s) => s.team === "Home Hawks");
  const away = secs.filter((s) => s.team === "Away Owls");
  const { players, dst, notes } = extract(home, away);

  it("maps offense stats per player", () => {
    const usage = ["pass_cmp", "pass_att", "rush_att", "targets"];
    const scoring = (o: Partial<Record<string, number>>) => Object.fromEntries(Object.entries(o).filter(([k]) => !usage.includes(k)));
    expect(scoring(players["Sam Arm"])).toEqual({ pass_yds: 250, pass_td: 2, pass_int: 1, rush_yds: 30 });
    expect(scoring(players["Rob Runner Jr."])).toEqual({ rush_yds: 90, rush_td: 1, rec: 2, rec_yds: 15, fumbles_lost: 1 });
    expect(scoring(players["Wes Wide"])).toEqual({ rec: 8, rec_yds: 180, rec_td: 2 });
  });

  it("captures usage (completions/attempts, carries, targets) for the projection model", () => {
    expect(players["Sam Arm"]).toMatchObject({ pass_cmp: 20, pass_att: 30, rush_att: 5 });
    expect(players["Rob Runner Jr."].rush_att).toBeGreaterThan(0);
  });

  it("buckets a single made FG by its long and counts misses and PATs", () => {
    expect(players["Kai Kick"]).toEqual({ pat_made: 3, fg_missed: 1, fg_40_49: 1 });
  });

  it("builds the DST line: sacks, INTs, TD, and the opponent's lost fumbles", () => {
    expect(dst).toEqual({ sacks: 2.5, def_int: 1, def_td: 1, fumble_rec: 2 });
  });

  it("asks for multi-FG distances by hand", () => {
    const k = parseBoxScore("Home Hawks Kicking\nKai Kick\nTEAM\nFG\tPCT\tLONG\tXP\tPTS\n3/3\t100\t52\t1/1\t10\n3/3\t100\t52\t1/1\t10");
    const out = extract(k, []);
    expect(out.players["Kai Kick"]).toEqual({ pat_made: 1 });
    expect(out.notes.some((n) => n.includes("made 3 field goals"))).toBe(true);
    expect(out.notes.some((n) => n.includes("No Defense section"))).toBe(true);
  });

  it("always reminds about stats a box score doesn't carry", () => {
    expect(notes.at(-1)).toMatch(/2-pt/);
  });
});

describe("name matching", () => {
  const sheet = [
    { id: 1, full_name: "Robert Runner" },
    { id: 2, full_name: "Wes Wide (test)" },
    { id: 3, full_name: "Sam Arm II" },
    { id: 4, full_name: "Rita Runner" },
  ];

  it("normalizes suffixes, (test) tags and punctuation", () => {
    expect(normName("Rob Runner Jr.")).toBe("rob runner");
    expect(normName("D'Andre O'Neal")).toBe("dandre oneal");
  });

  it("matches exact names first", () => {
    expect(matchName("Wes Wide", sheet)).toBe(2);
    expect(matchName("Sam Arm", sheet)).toBe(3);
  });

  it("falls back to first initial + last name only when unique", () => {
    expect(matchName("Rob Runner Jr.", sheet)).toBeNull(); // Robert and Rita both start with R
    expect(matchName("Rob Runner", sheet.filter((p) => p.id !== 4))).toBe(1);
    expect(matchName("Nobody Here", sheet)).toBeNull();
  });
});
