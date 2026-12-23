// Reads Fox Sports UFL pages (foxsports.com/ufl/…). Pure functions: no fetch, no DB.
//   parseFoxBoxScore(html)  → both teams' stat sections in the SAME shape parseBoxScore() returns,
//                             so extract() / matchName() / the review sheet work unchanged.
//   parseFoxScores(html)    → the week's game links from /ufl/scores?seasonType=reg&week=N
//   findFoxGame(...)        → which of those links is our game (by the two team names)
// Fox box score URL: /ufl/<slug>-game-boxscore-<id>?tab=boxscore (the slug is required:
// an id-only URL redirects to the UFL home page).

import { parse, type HTMLElement } from "node-html-parser";
import type { Section } from "./boxscore";

export type FoxTeam = { nickname: string; slug: string; score: number | null };
export type FoxBoxScore = { final: boolean; teams: FoxTeam[]; sections: Section[] };
export type FoxGameLink = { id: number; path: string; week: number | null; slug: string };

// Fox table title → our Section.kind, and Fox column → the column name extract() reads.
const KIND: Record<string, string> = {
  PASSING: "Passing",
  RUSHING: "Rushing",
  RECEIVING: "Receiving",
  DEFENSIVE: "Defense",
  FUMBLES: "Fumbles",
  "KICK RETURN": "Kick Returns",
  "PUNT RETURN": "Punt Returns",
  KICKING: "Kicking",
  PUNTING: "Punting",
};
const COLS: Record<string, Record<string, string>> = {
  Passing: { COM: "C/ATT" },
  Rushing: { ATT: "CAR" },
  Receiving: { TGT: "TGTS" },
  Defense: { SCK: "SACKS" },
  Fumbles: { LST: "LOST" },
  Kicking: { LNG: "LONG" },
};

const text = (el: HTMLElement | null | undefined) => (el?.text ?? "").replace(/\s+/g, " ").trim();
const hasClass = (el: HTMLElement, c: string) => (el.getAttribute("class") ?? "").split(/\s+/).includes(c);

/** "jalan-mcclendon-player" → "Jalan Mcclendon" (Fox's player link holds the full name). */
export function nameFromPlayerHref(href: string | undefined): string | null {
  const m = href?.match(/\/ufl\/([a-z0-9-]+)-player\b/);
  if (!m) return null;
  return m[1]
    .split("-")
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/** "St. Louis Battlehawks" → "st-louis-battlehawks" (how Fox writes team names in links). */
export const teamSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export function parseFoxBoxScore(html: string): FoxBoxScore {
  const root = parse(html);

  // Header: two .event-team blocks, each with a team link and a score.
  const teams: FoxTeam[] = root
    .querySelectorAll("div")
    .filter((d) => hasClass(d, "event-team"))
    .map((d) => {
      const a = d.querySelectorAll("a").find((x) => /\/ufl\/[a-z0-9-]+-team$/.test(x.getAttribute("href") ?? ""));
      const scoreEl = d.querySelectorAll("div").find((x) => hasClass(x, "score"));
      const s = text(scoreEl);
      const slug = a?.getAttribute("href")?.match(/\/ufl\/([a-z0-9-]+)-team$/)?.[1] ?? "";
      const nickname = d.querySelectorAll("a").map(text).find((t) => t.length > 0) ?? "";
      return { nickname, slug, score: /^\d+$/.test(s) ? Number(s) : null };
    })
    .filter((t) => t.slug);
  const statusText = text(root.querySelectorAll("div").find((d) => hasClass(d, "event-info-time")));
  const final = /^FINAL/i.test(statusText);

  // Box score: an <h3 class="team">NICKNAME</h3> before each team's <table class="data-table">.
  const sections: Section[] = [];
  const nodes = root.querySelectorAll("h3, table").filter((n) => (n.tagName === "H3" ? hasClass(n, "team") : hasClass(n, "data-table")));
  let team: string | null = null;
  for (const n of nodes) {
    if (n.tagName === "H3") {
      const nick = text(n);
      team = teams.find((t) => t.nickname.toUpperCase() === nick.toUpperCase())?.nickname ?? titleCase(nick);
      continue;
    }
    if (!team) continue; // linescore table comes before the first team heading
    let cur: Section | null = null;
    for (const tr of n.querySelectorAll("tr")) {
      const ths = tr.querySelectorAll("th");
      if (ths.length) {
        const title = text(ths[0]).toUpperCase();
        const kind = KIND[title];
        if (!kind) {
          cur = null;
          continue;
        }
        const ren = COLS[kind] ?? {};
        cur = { team, kind, columns: ths.slice(1).map((th) => ren[text(th).toUpperCase()] ?? text(th).toUpperCase()), rows: [] };
        sections.push(cur);
        continue;
      }
      if (!cur) continue;
      const tds = tr.querySelectorAll("td");
      if (tds.length < 2) continue;
      const short = text(tds[0]);
      const cells = tds.slice(1).map(text);
      if (/^totals?$/i.test(short)) {
        cur.total = cells;
        continue;
      }
      const href = tds[0].querySelector("a")?.getAttribute("href");
      cur.rows.push({ name: nameFromPlayerHref(href) ?? short, short, cells });
    }
  }
  // A Fox "Defensive" table holds interceptions too; extract() reads those from an Interceptions section.
  for (const d of sections.filter((s) => s.kind === "Defense")) {
    const iInt = d.columns.indexOf("INT");
    const iTd = d.columns.indexOf("TD");
    if (iInt < 0) continue;
    const pick = (c: string[] | undefined) => (c ? [c[iInt] ?? "0", iTd >= 0 ? (c[iTd] ?? "0") : "0"] : undefined);
    sections.push({
      team: d.team,
      kind: "Interceptions",
      columns: ["INT", "TD"],
      rows: d.rows.map((r) => ({ name: r.name, short: r.short, cells: pick(r.cells)! })),
      total: pick(d.total),
    });
  }
  return { final, teams, sections };
}

const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** Game links on a Fox UFL scores page (/ufl/scores?seasonType=reg&week=N). */
export function parseFoxScores(html: string): FoxGameLink[] {
  const seen = new Map<number, FoxGameLink>();
  for (const m of html.matchAll(/href="(\/ufl\/([a-z0-9-]+)-game-boxscore-(\d+))(?:\?[^"]*)?"/g)) {
    const id = Number(m[3]);
    if (seen.has(id)) continue;
    const week = m[2].match(/^week-(\d+)-/)?.[1];
    seen.set(id, { id, path: m[1], week: week ? Number(week) : null, slug: m[2] });
  }
  return [...seen.values()];
}

/** The link whose slug names both teams ("…-dc-defenders-vs-st-louis-battlehawks-…"), either order. */
export function findFoxGame(links: FoxGameLink[], homeName: string, awayName: string, season?: number): FoxGameLink | null {
  const h = teamSlug(homeName);
  const a = teamSlug(awayName);
  const hits = links.filter((l) => {
    const s = `-${l.slug}-`;
    // The slug ends with the date; before a new season starts, Fox's page may still show last year's games.
    const year = l.slug.match(/-(20\d\d)$/)?.[1];
    if (season && year && Number(year) !== season) return false;
    return s.includes(`-${h}-`) && s.includes(`-${a}-`);
  });
  return hits.length === 1 ? hits[0] : null;
}

/** Which box-score side is this UFL team ("Columbus Aviators" ↔ Fox nickname "Aviators" / slug "columbus-aviators"). */
export function foxSideFor(box: FoxBoxScore, teamName: string): string | null {
  const slug = teamSlug(teamName);
  const t = box.teams.find((x) => x.slug === slug) ?? box.teams.find((x) => slug.endsWith(`-${teamSlug(x.nickname)}`));
  return t?.nickname ?? null;
}

export const foxBoxScoreUrl = (path: string) => `https://www.foxsports.com${path}?tab=boxscore`;
export const foxPlaysUrl = (path: string) => `https://www.foxsports.com${path}?tab=playbyplay`;
export const foxScoresUrl = (week: number) => `https://www.foxsports.com/ufl/scores?seasonType=reg&week=${week}`;
