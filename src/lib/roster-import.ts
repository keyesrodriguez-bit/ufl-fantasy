// Admin → Players: paste a roster, see exactly what would change, then apply it. Pure.
import { normName } from "./boxscore";

export type ExistingPlayer = { id: number; full_name: string; position: string; ufl_team_id: number | null; status: string };
export type RosterRow = { line: number; full_name: string; position: string; ufl_team_id: number };
export type RosterPlan = {
  add: RosterRow[];
  /** Already listed, but on another team or marked released. */
  update: { id: number; full_name: string; position: string; from: number | null; to: number; wasReleased: boolean }[];
  /** Listed on a team in the paste, but not in the paste. */
  release: { id: number; full_name: string; position: string; ufl_team_id: number }[];
  same: number;
  problems: string[];
};

const POSITIONS = ["QB", "RB", "WR", "TE", "K"];

/** One player per line: "Full Name, POS, TEAM" (commas or tabs). Lines starting with # are ignored. */
export function parseRoster(raw: string, teamId: Map<string, number>): { rows: RosterRow[]; problems: string[] } {
  const rows: RosterRow[] = [];
  const problems: string[] = [];
  raw.split(/\r?\n/).forEach((text, i) => {
    const l = text.trim();
    if (!l || l.startsWith("#")) return;
    const [name, pos, abbr] = l.split(/[,\t]/).map((x) => x.trim());
    const team = teamId.get((abbr ?? "").toUpperCase());
    if (!name || !POSITIONS.includes((pos ?? "").toUpperCase()) || team === undefined) problems.push(`Line ${i + 1}: "${l}"`);
    else rows.push({ line: i + 1, full_name: name, position: pos.toUpperCase(), ufl_team_id: team });
  });
  return { rows, problems };
}

/**
 * Compare a pasted roster with the saved players. The same name and position is the same player,
 * even on a new team. If two saved players share both, the one already on that team is used;
 * otherwise the line is reported instead of guessed. Missing players are only listed for release
 * for teams that appear in the paste, so pasting one team never touches the other seven.
 */
export function planRoster(existing: ExistingPlayer[], rows: RosterRow[]): RosterPlan {
  const plan: RosterPlan = { add: [], update: [], release: [], same: 0, problems: [] };
  const pool = existing.filter((p) => p.position !== "DST");
  const used = new Set<number>();
  const seen = new Map<string, number>();
  for (const r of rows) {
    const key = `${normName(r.full_name)}|${r.position}|${r.ufl_team_id}`;
    if (seen.has(key)) {
      plan.problems.push(`Line ${r.line}: ${r.full_name} is also on line ${seen.get(key)}.`);
      continue;
    }
    seen.set(key, r.line);
    const named = pool.filter((p) => normName(p.full_name) === normName(r.full_name));
    let hits = named.filter((p) => p.position === r.position && !used.has(p.id));
    if (hits.length > 1) hits = hits.filter((p) => p.ufl_team_id === r.ufl_team_id);
    if (hits.length > 1 || (hits.length === 0 && named.filter((p) => p.position === r.position && !used.has(p.id)).length > 1)) {
      plan.problems.push(`Line ${r.line}: more than one saved ${r.position} is named ${r.full_name}. Change him under "Edit one player" below.`);
      continue;
    }
    if (hits.length === 0) {
      const other = named.find((p) => p.ufl_team_id === r.ufl_team_id && !used.has(p.id) && p.status !== "released");
      if (other) {
        plan.problems.push(`Line ${r.line}: ${r.full_name} is already on this team as a ${other.position}. Use that position, or release him first.`);
        used.add(other.id);
      } else plan.add.push(r);
      continue;
    }
    const p = hits[0];
    used.add(p.id);
    if (p.ufl_team_id === r.ufl_team_id && p.status !== "released") plan.same++;
    else plan.update.push({ id: p.id, full_name: p.full_name, position: p.position, from: p.ufl_team_id, to: r.ufl_team_id, wasReleased: p.status === "released" });
  }
  const teams = new Set(rows.map((r) => r.ufl_team_id));
  for (const p of pool)
    if (p.ufl_team_id !== null && teams.has(p.ufl_team_id) && !used.has(p.id) && p.status !== "released")
      plan.release.push({ id: p.id, full_name: p.full_name, position: p.position, ufl_team_id: p.ufl_team_id });
  return plan;
}
