// Sportsbook lines for UFL games, pulled automatically from ESPN's public site API
// (no key, nothing to type in). ESPN's UFL scoreboard + summary carry DraftKings lines
// ("pickcenter"). Parsing is pure so it can be unit-tested; fetching is cached for an hour.
// If ESPN is down or changes shape, callers get no lines and the model runs without them.

import { cacheLife } from "next/cache";

export type EspnLine = { home: string; away: string; spread: number; total: number };

type Competitor = { homeAway?: string; team?: { abbreviation?: string } };
type OddsLike = { details?: string; overUnder?: number; spread?: number };

/** Home-team spread from ESPN's "DC -4.5" style text (negative = home favored). */
export function spreadFromDetails(details: string | undefined, home: string, away: string): number | null {
  if (!details) return null;
  const d = details.trim();
  if (/^(even|pk|pick)/i.test(d)) return 0;
  const m = d.match(/^([A-Z]{2,5})\s+([-+]?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const n = Number(m[2]);
  if (m[1] === home) return n;
  if (m[1] === away) return -n;
  return null;
}

function teams(comps: Competitor[] | undefined) {
  const home = comps?.find((c) => c.homeAway === "home")?.team?.abbreviation;
  const away = comps?.find((c) => c.homeAway === "away")?.team?.abbreviation;
  return home && away ? { home, away } : null;
}

function lineFrom(o: OddsLike | undefined, home: string, away: string): EspnLine | null {
  if (!o || typeof o.overUnder !== "number") return null;
  const spread = spreadFromDetails(o.details, home, away) ?? (typeof o.spread === "number" ? o.spread : null);
  return spread === null ? null : { home, away, spread, total: o.overUnder };
}

/** Events on an ESPN UFL scoreboard: id, teams, and a line if the scoreboard already has one. */
export function parseScoreboard(json: unknown): { id: string; home: string; away: string; line: EspnLine | null }[] {
  const events = (json as { events?: { id?: string; competitions?: { competitors?: Competitor[]; odds?: OddsLike[] }[] }[] })?.events ?? [];
  const out = [];
  for (const e of events) {
    const c = e.competitions?.[0];
    const t = teams(c?.competitors);
    if (!e.id || !t) continue;
    out.push({ id: e.id, ...t, line: lineFrom(c?.odds?.[0], t.home, t.away) });
  }
  return out;
}

/** Line from an ESPN game summary's pickcenter (closing DraftKings line). */
export function parseSummaryLine(json: unknown, home: string, away: string): EspnLine | null {
  const pc = (json as { pickcenter?: OddsLike[] })?.pickcenter;
  return lineFrom(pc?.[0], home, away);
}

/** YYYYMMDD of a kickoff in US Eastern time (ESPN groups UFL games by Eastern date). */
export function easternDate(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}${get("month")}${get("day")}`;
}

const BASE = "https://site.api.espn.com/apis/site/v2/sports/football/ufl";

/** Lines for every UFL game on the given Eastern dates. Cached an hour; [] on any failure. */
export async function getEspnLines(dates: string[]): Promise<EspnLine[]> {
  "use cache";
  cacheLife("hours");
  const out: EspnLine[] = [];
  try {
    for (const d of [...new Set(dates)].sort()) {
      const res = await fetch(`${BASE}/scoreboard?dates=${d}`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) continue;
      for (const ev of parseScoreboard(await res.json())) {
        if (ev.line) {
          out.push(ev.line);
          continue;
        }
        const s = await fetch(`${BASE}/summary?event=${ev.id}`, { signal: AbortSignal.timeout(5000) });
        if (!s.ok) continue;
        const l = parseSummaryLine(await s.json(), ev.home, ev.away);
        if (l) out.push(l);
      }
    }
  } catch {
    return out;
  }
  return out;
}
