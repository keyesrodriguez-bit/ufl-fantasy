import { describe, expect, it } from "vitest";
import { playoffFormat, scoringTables, type Scoring } from "@/lib/rules";

// Same values as default_scoring() in supabase/003.
const DEFAULT: Scoring = {
  pass_yds: 0.04, pass_td: 4, pass_int: -2, rush_yds: 0.1, rush_td: 6, rec: 0.5, rec_yds: 0.1, rec_td: 6,
  fumbles_lost: -2, conv_2pt: 2, conv_3pt: 3, pat_made: 1, pat_missed: -1,
  fg_0_39: 3, fg_40_49: 4, fg_50_59: 5, fg_60_plus: 7, fg_missed: -1,
  sacks: 1, def_int: 2, fumble_rec: 2, def_td: 6, safeties: 2, blocked_kicks: 2,
  points_allowed: [
    { max: 0, pts: 10 }, { max: 6, pts: 7 }, { max: 13, pts: 4 }, { max: 20, pts: 1 },
    { max: 27, pts: 0 }, { max: 34, pts: -1 }, { max: 999, pts: -4 },
  ],
};

describe("scoringTables", () => {
  const t = scoringTables(DEFAULT);
  it("formats yardage as 1 point per N yards", () => {
    expect(t.offense.find((r) => r.stat === "Passing yards")?.pts).toBe("1 per 25 yds");
    expect(t.offense.find((r) => r.stat === "Rushing yards")?.pts).toBe("1 per 10 yds");
  });
  it("signs points and keeps half points", () => {
    expect(t.offense.find((r) => r.stat === "Reception")?.pts).toBe("+0.5");
    expect(t.offense.find((r) => r.stat === "Interception thrown")?.pts).toBe("-2");
    expect(t.kicker.map((r) => r.pts)).toEqual(["+1", "-1", "+3", "+4", "+5", "+7", "-1"]);
  });
  it("turns points-allowed tiers into ranges", () => {
    expect(t.dst.filter((r) => r.stat.startsWith("Points allowed")).map((r) => `${r.stat} ${r.pts}`)).toEqual([
      "Points allowed 0 +10", "Points allowed 1–6 +7", "Points allowed 7–13 +4", "Points allowed 14–20 +1",
      "Points allowed 21–27 0", "Points allowed 28–34 -1", "Points allowed 35+ -4",
    ]);
  });
  it("leaves out stats worth 0 and non-round yardage falls back", () => {
    const u = scoringTables({ ...DEFAULT, rec: 0, rush_yds: 0.15 });
    expect(u.offense.some((r) => r.stat === "Reception")).toBe(false);
    expect(u.offense.find((r) => r.stat === "Rushing yards")?.pts).toBe("+0.15 per yd");
  });
});

describe("playoffFormat", () => {
  it("6+ teams: top 4, semis then final", () => {
    const p = playoffFormat(8, 8, 10);
    expect(p.who).toBe("Top 4");
    expect(p.how[0]).toMatch(/^Week 9: semifinals/);
    expect(p.how[1]).toMatch(/^Week 10: the championship/);
  });
  it("4–5 teams: top 2, two-week final", () => {
    expect(playoffFormat(5, 8, 10)).toMatchObject({ who: "Top 2" });
    expect(playoffFormat(4, 8, 10).how[0]).toMatch(/^Weeks 9–10/);
  });
});
