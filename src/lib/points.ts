// Fantasy points for a box-score line, same arithmetic as player_points() in 006 SQL. The database
// stays the source of truth for league scores; this is for lines that never get saved there
// (last season's stats for draft rankings, and the projection backtest).
import type { StatLine } from "./boxscore";

/** default_scoring() from 003 SQL. */
export const DEFAULT_SCORING: Record<string, number> = {
  pass_yds: 0.04, pass_td: 4, pass_int: -2, rush_yds: 0.1, rush_td: 6, rec: 0.5, rec_yds: 0.1, rec_td: 6,
  fumbles_lost: -2, conv_2pt: 2, conv_3pt: 3, pat_made: 1, pat_missed: -1,
  fg_0_39: 3, fg_40_49: 4, fg_50_59: 5, fg_60_plus: 7, fg_missed: -1,
  sacks: 1, def_int: 2, fumble_rec: 2, def_td: 6, safeties: 2, blocked_kicks: 2,
};
const ALLOWED: [max: number, pts: number][] = [[0, 10], [6, 7], [13, 4], [20, 1], [27, 0], [34, -1], [999, -4]];

export function linePoints(line: StatLine, pointsAllowed: number | null = null): number {
  let p = 0;
  for (const [k, v] of Object.entries(line)) p += (DEFAULT_SCORING[k] ?? 0) * (v ?? 0);
  if (pointsAllowed !== null) p += ALLOWED.find(([max]) => pointsAllowed <= max)![1];
  return Math.round(p * 100) / 100;
}
