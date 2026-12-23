// Fox Sports week import: turns a parsed Fox box score into a reviewable preview per UFL team,
// and the admin's reviewed picks into player_week_stats rows. Pure: no fetch, no DB.
import { matchName, normName, type StatLine } from "./boxscore";
import { extractSide, type FoxPlays } from "./fox-plays";
import { foxSideFor, type FoxBoxScore } from "./foxsports";
import { FIELDS_BY_POS, statLine, type StatField } from "./stats";

/** Only in the play-by-play: when that didn't load, the import leaves whatever the admin typed. */
export const IMPORT_KEEP: StatField[] = ["conv_2pt", "conv_3pt", "safeties", "blocked_kicks"];

export type SheetPlayer = { id: number; full_name: string; position: string };
export type PreviewLine = { name: string; short: string; playerId: number | null; line: StatLine };
export type TeamPreview = {
  teamId: number;
  abbrev: string;
  oppScore: number | null;
  lines: PreviewLine[];
  dst: { playerId: number | null; line: StatLine };
  notes: string[];
  /** The play-by-play was read too (PATs, FG distances, conversions, safeties, blocks). */
  plays: boolean;
  /** ...and it agrees with the box score's field goals. */
  settled: boolean;
};

/** Full name from Fox's player link first, then the printed name ("J. McClendon"). */
export function matchFox(name: string, short: string | undefined, sheet: SheetPlayer[]): number | null {
  const skill = sheet.filter((p) => p.position !== "DST");
  return matchName(name, skill) ?? (short && short !== name ? matchName(short, skill) : null);
}

export function teamPreview(
  box: FoxBoxScore,
  team: { id: number; name: string; abbrev: string },
  sheet: SheetPlayer[],
  pbp: FoxPlays | null = null,
): TeamPreview | null {
  const side = foxSideFor(box, team.name);
  if (!side) return null;
  const mine = box.sections.filter((s) => s.team === side);
  const ex = extractSide(box, side, pbp);
  const shortOf = new Map(mine.flatMap((s) => s.rows.map((r) => [r.name, r.short ?? r.name] as const)));
  const lines = Object.entries(ex.players)
    .filter(([, l]) => Object.values(l).some((v) => v))
    .map(([name, line]) => {
      const short = shortOf.get(name) ?? name;
      return { name, short, playerId: matchFox(name, short, sheet), line };
    });
  const oppScore = box.teams.find((t) => t.nickname !== side)?.score ?? null;
  return {
    teamId: team.id,
    abbrev: team.abbrev,
    oppScore,
    lines,
    dst: { playerId: sheet.find((p) => p.position === "DST")?.id ?? null, line: ex.dst },
    notes: ex.notes,
    plays: ex.plays,
    settled: ex.settled,
  };
}

/** `plays` = the line includes the play-by-play's stats, so IMPORT_KEEP fields are replaced too. */
export type Pick = { playerId: number; line: StatLine; plays?: boolean };

/**
 * Reviewed picks → upsert rows, grouped by position so every row in a group has the same columns.
 * Each player's box-score fields are all written (0 when absent, so a re-import replaces old numbers);
 * IMPORT_KEEP fields are written only when the play-by-play was read; otherwise they're left out, so the
 * database keeps what the admin typed (default 0 for new rows).
 * Several picks for one player (a name mapped by hand) are added up. DST gets points allowed.
 */
export function importRows(
  season: number,
  week: number,
  picks: Pick[],
  positions: Map<number, string>,
  dstPointsAllowed: Map<number, number | null>,
): Record<string, Record<string, number>[]> {
  const merged = new Map<number, StatLine>();
  const boxOnly = new Set(picks.filter((p) => !p.plays).map((p) => p.playerId));
  for (const p of picks) {
    const m = merged.get(p.playerId) ?? {};
    for (const [k, v] of Object.entries(p.line)) m[k] = (m[k] ?? 0) + (v ?? 0);
    merged.set(p.playerId, m);
  }
  const out: Record<string, Record<string, number>[]> = {};
  for (const [pid, line] of merged) {
    const pos = positions.get(pid);
    if (!pos) continue;
    const row: Record<string, number> = { player_id: pid, season, week };
    for (const f of FIELDS_BY_POS[pos] ?? []) {
      if ((IMPORT_KEEP.includes(f) && boxOnly.has(pid)) || f === "points_allowed") continue;
      const v = Number(line[f] ?? 0);
      row[f] = f === "sacks" ? v : Math.round(v);
    }
    if (pos === "DST") {
      const pa = dstPointsAllowed.get(pid);
      if (pa !== undefined && pa !== null) row.points_allowed = pa;
    }
    (out[pos + (boxOnly.has(pid) ? "" : ":plays") + (row.points_allowed === undefined ? "" : ":pa")] ??= []).push(row);
  }
  return out;
}

const USAGE = new Set(["pass_cmp", "pass_att", "rush_att", "targets"]);

/**
 * Picks for the automatic import, where nobody reviews the names first. A line is saved only when
 * it's the one line for that player: if two box-score names land on the same player ("Jalen Smith"
 * isn't on our list, so "J. Smith" matches John Smith too), the exact name wins and the other is
 * left out. Everything left out that would have scored is listed in `notes` for the admin.
 */
export function autoPicks(teams: TeamPreview[], sheets: Record<number, SheetPlayer[]>): { picks: Pick[]; notes: string[] } {
  const picks: Pick[] = [];
  const notes: string[] = [];
  for (const t of teams) {
    const sheet = new Map((sheets[t.teamId] ?? []).map((p) => [p.id, p]));
    const byPlayer = new Map<number, PreviewLine[]>();
    const skip = (l: PreviewLine, why: string) => {
      if (Object.entries(l.line).some(([k, v]) => v && !USAGE.has(k))) notes.push(`${t.abbrev}: ${l.name} ${why} (${describe(l.line)}).`);
    };
    for (const l of t.lines) {
      if (l.playerId === null) skip(l, "isn't on the player list");
      else byPlayer.set(l.playerId, [...(byPlayer.get(l.playerId) ?? []), l]);
    }
    for (const [playerId, lines] of byPlayer) {
      const exact = lines.filter((l) => normName(l.name) === normName(sheet.get(playerId)?.full_name ?? ""));
      const keep = lines.length === 1 ? lines[0] : exact.length === 1 ? exact[0] : null;
      if (keep) picks.push({ playerId, line: keep.line, plays: t.plays });
      for (const l of lines) if (l !== keep) skip(l, `could be ${sheet.get(playerId)?.full_name ?? "a listed player"}, not saved`);
    }
    if (t.dst.playerId !== null) picks.push({ playerId: t.dst.playerId, line: t.dst.line, plays: t.plays });
    else notes.push(`${t.abbrev}: no DST on the player list.`);
    for (const n of t.notes) notes.push(`${t.abbrev}: ${n}`);
  }
  return { picks, notes };
}

const describe = (line: StatLine) =>
  [...new Set(Object.values(FIELDS_BY_POS).flat())].some((f) => line[f])
    ? ["QB", "RB", "K"].map((p) => statLine(p, Object.fromEntries(Object.entries(line).filter(([k]) => !USAGE.has(k))))).find((x) => x !== "No stats") ?? "stats"
    : "stats";
