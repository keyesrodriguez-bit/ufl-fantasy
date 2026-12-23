// Draft rankings from last season's box scores. Pure, so it can be unit-tested.
import { matchName, normName, type StatLine } from "./boxscore";
import { extractSide, type FoxPlays } from "./fox-plays";
import { teamSlug, type FoxBoxScore } from "./foxsports";
import { linePoints } from "./points";

export type Guess = "QB" | "RB" | "REC" | "K" | "DST";
/** One player's (or defense's) game last season. `team` = Fox's team slug. */
export type GameLineRow = { name: string; short: string; team: string; guess: Guess; points: number; line: StatLine };

/** Average points per made field goal when only the box score was read: it gives the count, not the distances. */
const FG_AVG = 3.8;

/** Every scoring line in one box score. Box scores don't list positions, so `guess` goes by usage. */
export function gameLines(box: FoxBoxScore, pbp: FoxPlays | null = null): GameLineRow[] {
  return box.teams.flatMap((t) => {
    const mine = box.sections.filter((s) => s.team === t.nickname);
    if (!mine.length) return [];
    const ex = extractSide(box, t.nickname, pbp);
    const shortOf = new Map(mine.flatMap((s) => s.rows.map((r) => [r.name, r.short ?? r.name] as const)));
    const rows: GameLineRow[] = [];
    const kick = mine.find((s) => s.kind === "Kicking");
    const kickers = new Map<string, number>();
    for (const r of kick?.rows ?? []) {
      const [made, att] = (r.cells[kick!.columns.indexOf("FG")] ?? "").split("/").map(Number);
      if (Number.isFinite(made) && Number.isFinite(att)) kickers.set(r.name, ex.settled ? linePoints(ex.players[r.name] ?? {}) : made * FG_AVG - (att - made));
    }
    for (const [name, points] of kickers) rows.push({ name, short: shortOf.get(name) ?? name, team: t.slug, guess: "K", points, line: ex.players[name] ?? {} });
    for (const [name, line] of Object.entries(ex.players)) {
      if (kickers.has(name)) continue;
      const n = (k: string) => line[k] ?? 0;
      if (!Object.values(line).some((v) => v)) continue;
      const guess: Guess = n("pass_att") > n("rush_att") + n("targets") ? "QB" : n("rush_att") > Math.max(n("targets"), n("rec")) ? "RB" : "REC";
      rows.push({ name, short: shortOf.get(name) ?? name, team: t.slug, guess, points: linePoints(line as StatLine), line: line as StatLine });
    }
    const allowed = box.teams.find((x) => x !== t)?.score ?? null;
    rows.push({ name: t.slug, short: t.nickname, team: t.slug, guess: "DST", points: linePoints(ex.dst, allowed), line: ex.dst });
    return rows;
  });
}

export type RankPlayer = { id: number; full_name: string; position: string; team: string | null };

/** Rough number of players at each position who start or get stashed across an 8-team league. */
const REPLACEMENT: Record<string, number> = { QB: 8, RB: 14, WR: 22, TE: 8, K: 8, DST: 8 };
/** Games of "average player" mixed in, so one big game doesn't top the list. */
const SHRINK = 3;
/** Kickers and defenses are hard to predict year to year, so their edge counts for less. */
const TRUST: Record<string, number> = { K: 0.35, DST: 0.35 };

/**
 * Order this season's players by last season's value: points per game (pulled toward the position's
 * average when he played few games) minus what the last startable player at his position scores.
 * Players with no stats last season aren't ranked. Matching is by name across all teams, since
 * players move; a DST matches its team's name.
 */
export function rankFromLastSeason(players: RankPlayer[], games: GameLineRow[]): { id: number; ppg: number; games: number }[] {
  const skill = players.filter((p) => p.position !== "DST");
  const fits = (g: Guess, pos: string) => (g === "REC" || g === "RB" ? ["RB", "WR", "TE"].includes(pos) : g === pos);
  const cache = new Map<string, number | null>();
  const find = (r: GameLineRow): number | null => {
    const key = `${r.guess === "K" || r.guess === "DST" ? r.guess : ""}|${r.team}|${r.name}`;
    if (cache.has(key)) return cache.get(key)!;
    let id: number | null = null;
    if (r.guess === "DST") id = players.find((p) => p.position === "DST" && teamSlug(p.full_name.replace(/ DST$/, "")) === r.team)?.id ?? null;
    else {
      const exact = skill.filter((p) => normName(p.full_name) === normName(r.name));
      const pool = exact.length ? exact : skill;
      id = exact.length === 1 ? exact[0].id : matchName(r.name, pool.filter((p) => fits(r.guess, p.position)));
    }
    cache.set(key, id);
    return id;
  };
  const sum = new Map<number, { pts: number; n: number }>();
  for (const r of games) {
    const id = find(r);
    if (id === null) continue;
    const s = sum.get(id) ?? { pts: 0, n: 0 };
    sum.set(id, { pts: s.pts + r.points, n: s.n + 1 });
  }
  const posOf = new Map(players.map((p) => [p.id, p.position]));
  const byPos = new Map<string, { id: number; ppg: number; games: number; est: number }[]>();
  for (const [id, s] of sum) {
    const pos = posOf.get(id)!;
    byPos.set(pos, [...(byPos.get(pos) ?? []), { id, ppg: s.pts / s.n, games: s.n, est: 0 }]);
  }
  const out: { id: number; ppg: number; games: number; value: number }[] = [];
  for (const [pos, list] of byPos) {
    const mean = list.reduce((a, x) => a + x.ppg, 0) / list.length;
    for (const x of list) x.est = (x.ppg * x.games + mean * SHRINK) / (x.games + SHRINK);
    list.sort((a, b) => b.est - a.est || a.id - b.id);
    const base = list[Math.min(list.length, REPLACEMENT[pos] ?? 8) - 1].est;
    for (const x of list) out.push({ id: x.id, ppg: Math.round(x.ppg * 10) / 10, games: x.games, value: (x.est - base) * (TRUST[pos] ?? 1) });
  }
  return out.sort((a, b) => b.value - a.value || a.id - b.id).map(({ id, ppg, games }) => ({ id, ppg, games }));
}

/**
 * A pasted ranking, best first: "Name", "Name, POS" or "Name, POS, TEAM" per line. A leading number
 * and anything after the team are ignored, so the generated list can be edited and saved as is.
 */
export function parseRanking(text: string, players: RankPlayer[]): { ids: number[]; problems: string[] } {
  const ids: number[] = [];
  const problems: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const l = raw.trim().replace(/^\d+[.)]\s*/, "");
    if (!l || l.startsWith("#")) return;
    const [name, pos, team] = l.split(/[,\t]/).map((x) => x.trim());
    let hits = players.filter((p) => normName(p.full_name) === normName(name));
    if (pos && hits.length > 1) hits = hits.filter((p) => p.position === pos.toUpperCase());
    if (team && hits.length > 1) hits = hits.filter((p) => p.team === team.toUpperCase());
    if (hits.length !== 1) problems.push(`Line ${i + 1}: "${l}" ${hits.length ? "matches more than one player (add POS, TEAM)" : "isn't on the player list"}`);
    else if (ids.includes(hits[0].id)) problems.push(`Line ${i + 1}: "${name}" is listed twice`);
    else ids.push(hits[0].id);
  });
  return { ids, problems };
}
