// Named starting QBs. No free feed exists, so a scheduled Claude task reads the news before each
// week's games and saves one small file per week on the repo's `starters-data` branch:
//   starters/<season>-week-<n>.json
//   { "season": 2027, "week": 1, "checked": "<ISO time>",
//     "starters": [{ "team": "ORL", "qb": "First Last", "source": "https://…", "note": "…" }] }
// Teams whose starter isn't clear are left out. A missing or broken file, an unknown team or a name
// that isn't on that team's roster only means the model runs without it, as it did before.
import { cacheLife } from "next/cache";
import { matchName } from "./boxscore";

export type NamedStarter = { team: string; qb: string };

const BASE = "https://raw.githubusercontent.com/keyesrodriguez-bit/ufl-fantasy/starters-data/starters";
export const startersUrl = (season: number, week: number) => `${BASE}/${season}-week-${week}.json`;

/** Usable entries of one week's file. Every name needs a source link; a team listed twice is dropped. */
export function parseStarters(json: unknown, season: number, week: number): NamedStarter[] {
  const f = json as { season?: unknown; week?: unknown; starters?: unknown } | null;
  if (f?.season !== season || f.week !== week || !Array.isArray(f.starters)) return [];
  const rows = (f.starters as ({ team?: unknown; qb?: unknown; source?: unknown } | null)[]).flatMap((r) =>
    typeof r?.team === "string" && typeof r.qb === "string" && r.qb.trim() && typeof r.source === "string" && /^https:\/\//.test(r.source)
      ? [{ team: r.team.trim().toUpperCase(), qb: r.qb.trim() }]
      : [],
  );
  return rows.filter((r) => rows.filter((x) => x.team === r.team).length === 1);
}

/** Names → player ids, looking only at QBs on that UFL team. */
export function resolveStarters(
  named: NamedStarter[],
  qbs: { id: number; full_name: string; ufl_team_id: number | null }[],
  teamIdOf: Map<string, number>,
): { team: number; playerId: number }[] {
  const plain = (s: string) => s.replace(/[-\u2010-\u2015]/g, " ");
  return named.flatMap((n) => {
    const team = teamIdOf.get(n.team);
    if (team === undefined) return [];
    const id = matchName(plain(n.qb), qbs.filter((q) => q.ufl_team_id === team).map((q) => ({ id: q.id, full_name: plain(q.full_name) })));
    return id === null ? [] : [{ team, playerId: id }];
  });
}

/** One week's named starters. Cached an hour; [] when there's no file yet or it can't be read. */
export async function getNamedStarters(season: number, week: number): Promise<NamedStarter[]> {
  "use cache";
  cacheLife("hours");
  try {
    const res = await fetch(startersUrl(season, week), { signal: AbortSignal.timeout(5000) });
    return res.ok ? parseStarters(await res.json(), season, week) : [];
  } catch {
    return [];
  }
}
