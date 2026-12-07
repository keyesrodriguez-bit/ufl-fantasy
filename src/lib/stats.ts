// Box-score fields, and which ones apply to each position (for the stat entry grid).
export const STAT_FIELDS = [
  "pass_yds", "pass_td", "pass_int", "rush_yds", "rush_td", "rec", "rec_yds", "rec_td",
  "fumbles_lost", "conv_2pt", "conv_3pt", "pat_made", "pat_missed", "fg_0_39", "fg_40_49",
  "fg_50_59", "fg_60_plus", "fg_missed", "sacks", "def_int", "fumble_rec", "def_td",
  "safeties", "blocked_kicks", "points_allowed",
] as const;
export type StatField = (typeof STAT_FIELDS)[number];

export const STAT_LABEL: Record<StatField, string> = {
  pass_yds: "Pass yds", pass_td: "Pass TD", pass_int: "INT", rush_yds: "Rush yds", rush_td: "Rush TD",
  rec: "Rec", rec_yds: "Rec yds", rec_td: "Rec TD", fumbles_lost: "Fum lost", conv_2pt: "2-pt",
  conv_3pt: "3-pt", pat_made: "PAT ✓", pat_missed: "PAT ✗", fg_0_39: "FG 0–39", fg_40_49: "FG 40–49",
  fg_50_59: "FG 50–59", fg_60_plus: "FG 60+", fg_missed: "FG ✗", sacks: "Sacks", def_int: "INT",
  fumble_rec: "Fum rec", def_td: "TD", safeties: "Safety", blocked_kicks: "Blocked", points_allowed: "Pts allowed",
};

const SKILL: StatField[] = ["rush_yds", "rush_td", "rec", "rec_yds", "rec_td", "fumbles_lost", "conv_2pt", "conv_3pt"];
export const FIELDS_BY_POS: Record<string, StatField[]> = {
  QB: ["pass_yds", "pass_td", "pass_int", "rush_yds", "rush_td", "fumbles_lost", "conv_2pt", "conv_3pt"],
  RB: SKILL,
  WR: SKILL,
  TE: SKILL,
  K: ["pat_made", "pat_missed", "fg_0_39", "fg_40_49", "fg_50_59", "fg_60_plus", "fg_missed"],
  DST: ["sacks", "def_int", "fumble_rec", "def_td", "safeties", "blocked_kicks", "points_allowed"],
};
