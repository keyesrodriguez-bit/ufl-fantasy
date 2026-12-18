// Box-score fields, and which ones apply to each position (for the stat entry grid).
export const STAT_FIELDS = [
  "pass_yds", "pass_td", "pass_int", "rush_yds", "rush_td", "rec", "rec_yds", "rec_td",
  "fumbles_lost", "conv_2pt", "conv_3pt", "pat_made", "pat_missed", "fg_0_39", "fg_40_49",
  "fg_50_59", "fg_60_plus", "fg_missed", "sacks", "def_int", "fumble_rec", "def_td",
  "safeties", "blocked_kicks", "points_allowed",
  // Usage (019): no points, used by the projection model.
  "pass_cmp", "pass_att", "rush_att", "targets",
] as const;
export type StatField = (typeof STAT_FIELDS)[number];

export const STAT_LABEL: Record<StatField, string> = {
  pass_yds: "Pass yds", pass_td: "Pass TD", pass_int: "INT", rush_yds: "Rush yds", rush_td: "Rush TD",
  rec: "Rec", rec_yds: "Rec yds", rec_td: "Rec TD", fumbles_lost: "Fum lost", conv_2pt: "2-pt",
  conv_3pt: "3-pt", pat_made: "PAT ✓", pat_missed: "PAT ✗", fg_0_39: "FG 0–39", fg_40_49: "FG 40–49",
  fg_50_59: "FG 50–59", fg_60_plus: "FG 60+", fg_missed: "FG ✗", sacks: "Sacks", def_int: "INT",
  fumble_rec: "Fum rec", def_td: "TD", safeties: "Safety", blocked_kicks: "Blocked", points_allowed: "Pts allowed",
  pass_cmp: "Cmp", pass_att: "Att", rush_att: "Car", targets: "Tgt",
};

const SKILL: StatField[] = ["rush_att", "rush_yds", "rush_td", "targets", "rec", "rec_yds", "rec_td", "fumbles_lost", "conv_2pt", "conv_3pt"];
export const FIELDS_BY_POS: Record<string, StatField[]> = {
  QB: ["pass_cmp", "pass_att", "pass_yds", "pass_td", "pass_int", "rush_att", "rush_yds", "rush_td", "fumbles_lost", "conv_2pt", "conv_3pt"],
  RB: SKILL,
  WR: SKILL,
  TE: SKILL,
  K: ["pat_made", "pat_missed", "fg_0_39", "fg_40_49", "fg_50_59", "fg_60_plus", "fg_missed"],
  DST: ["sacks", "def_int", "fumble_rec", "def_td", "safeties", "blocked_kicks", "points_allowed"],
};

/** Short box-score line for a player's week, e.g. "231 Pass yds, 2 Pass TD, 1 INT". Zeros are skipped. */
export function statLine(pos: string, s: Partial<Record<StatField, number | string | null>>): string {
  const parts: string[] = [];
  for (const f of FIELDS_BY_POS[pos] ?? []) {
    const v = s[f];
    if (v === null || v === undefined) continue;
    const n = Number(v);
    if (n === 0 && f !== "points_allowed") continue;
    parts.push(`${n} ${STAT_LABEL[f]}`);
  }
  return parts.join(", ") || "No stats";
}
