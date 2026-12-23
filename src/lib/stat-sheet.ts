// Turns the admin's team stat sheet (form fields named "<playerId>.<stat>") into rows to save.
import { STAT_FIELDS, type StatField } from "./stats";

export type StatRow = { player_id: number; season: number; week: number } & Record<StatField, number | null>;

/**
 * A row with every box blank or 0 is a player who didn't play: it goes in `empty`, not `rows`.
 * Saving it as zeros would count as "played, scored 0" and drag down PPG and projections.
 * Points allowed counts even at 0, so a defense's shutout is still saved.
 */
export function readStatSheet(
  ids: number[],
  get: (field: string) => string | null,
  season: number,
  week: number,
): { rows: StatRow[]; empty: number[]; error?: string } {
  const rows: StatRow[] = [];
  const empty: number[] = [];
  for (const pid of ids) {
    const row = { player_id: pid, season, week } as StatRow;
    let played = false;
    for (const f of STAT_FIELDS) {
      const v = (get(`${pid}.${f}`) ?? "").trim();
      if (v === "") {
        row[f] = f === "points_allowed" ? null : 0;
        continue;
      }
      const n = Number(v);
      if (!Number.isFinite(n)) return { rows: [], empty: [], error: `"${v}" isn't a number.` };
      if (f !== "sacks" && !Number.isInteger(n)) return { rows: [], empty: [], error: `Only sacks can have decimals ("${v}").` };
      row[f] = n;
      if (n !== 0 || f === "points_allowed") played = true;
    }
    if (played) rows.push(row);
    else empty.push(pid);
  }
  return { rows, empty };
}
