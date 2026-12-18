// Weekly recap card content. Pure logic (no DB) so it can be unit-tested.
// The card itself is drawn in src/app/leagues/[id]/recap/[week]/route.tsx.
import type { CoachLine } from "@/lib/coach";

export type RecapTeam = { id: string; name: string; draft_slot: number | null };
export type RecapMatchup = {
  week: number;
  home_team_id: string;
  away_team_id: string;
  home_points: number | string | null;
  away_points: number | string | null;
  is_playoff: boolean;
};
export type Standing = { teamId: string; w: number; l: number; t: number; pf: number; rank: number };

const num = (v: number | string | null) => (v === null ? null : Number(v));

/**
 * Standings counting only finalized regular-season weeks up to `throughWeek`.
 * Same order as league_standings() in SQL: win % (ties count half), points for, draft slot.
 */
export function standingsThrough(
  teams: RecapTeam[],
  matchups: RecapMatchup[],
  finalWeeks: Iterable<number>,
  throughWeek: number,
): Standing[] {
  const final = new Set(finalWeeks);
  const rec = new Map(teams.map((t) => [t.id, { w: 0, l: 0, t: 0, pf: 0 }]));
  for (const m of matchups) {
    if (m.is_playoff || m.week > throughWeek || !final.has(m.week)) continue;
    const h = num(m.home_points);
    const a = num(m.away_points);
    if (h === null || a === null) continue;
    const home = rec.get(m.home_team_id);
    const away = rec.get(m.away_team_id);
    if (!home || !away) continue;
    home.pf += h;
    away.pf += a;
    if (h > a) { home.w++; away.l++; }
    else if (h < a) { home.l++; away.w++; }
    else { home.t++; away.t++; }
  }
  const pct = (r: { w: number; l: number; t: number }) => (r.w + 0.5 * r.t) / Math.max(r.w + r.l + r.t, 1);
  const slot = (id: string) => teams.find((t) => t.id === id)?.draft_slot ?? Number.MAX_SAFE_INTEGER;
  return [...rec.entries()]
    .sort(([ia, a], [ib, b]) => pct(b) - pct(a) || b.pf - a.pf || slot(ia) - slot(ib))
    .map(([teamId, r], i) => ({ teamId, w: r.w, l: r.l, t: r.t, pf: Math.round(r.pf * 100) / 100, rank: i + 1 }));
}

export type RecapResult = { winner: string; winnerPts: number; loser: string; loserPts: number; tie: boolean };
export type RecapHighlight = { label: string; big: string; who: string; detail?: string };
export type RecapStanding = { rank: number; name: string; record: string; move: number | null };
export type Recap = {
  league: string;
  season: number;
  week: number;
  stage: string;
  banner: string | null;
  results: RecapResult[];
  highlights: RecapHighlight[];
  standings: RecapStanding[] | null;
  /** "Standings" during the season; "Final regular season" on playoff cards. */
  standingsTitle: string;
};

const f2 = (n: number) => n.toFixed(2);
const recordOf = (s: Standing) => `${s.w}-${s.l}${s.t ? `-${s.t}` : ""}`;

export function buildRecap(input: {
  league: string;
  season: number;
  week: number;
  regularWeeks: number;
  teams: RecapTeam[];
  matchups: RecapMatchup[];
  finalWeeks: number[];
  /** Coach lines for this week, by team id. */
  lines: Record<string, CoachLine>;
  /** Highest-scoring starter this week. */
  playerOfWeek: { teamId: string; name: string; points: number } | null;
}): Recap {
  const { teams, week, regularWeeks, matchups, lines } = input;
  const name = (id: string) => teams.find((t) => t.id === id)?.name ?? "?";
  const games = matchups
    .filter((m) => m.week === week && num(m.home_points) !== null && num(m.away_points) !== null)
    .map((m) => ({ ...m, h: num(m.home_points)!, a: num(m.away_points)! }));
  const isPlayoff = games.some((g) => g.is_playoff);
  const big = teams.length >= 6;

  // Results, best winning score first. Ties: the home team is listed first.
  const results: RecapResult[] = games
    .map((g) => {
      const homeWins = g.h >= g.a;
      return {
        winner: name(homeWins ? g.home_team_id : g.away_team_id),
        winnerPts: homeWins ? g.h : g.a,
        loser: name(homeWins ? g.away_team_id : g.home_team_id),
        loserPts: homeWins ? g.a : g.h,
        tie: g.h === g.a,
      };
    })
    .sort((x, y) => y.winnerPts - x.winnerPts);

  // Stage + banner.
  let stage = "Regular season";
  let banner: string | null = null;
  if (isPlayoff) {
    if (big) {
      if (week === regularWeeks + 1) {
        stage = "Semifinals";
        const winners = games.filter((g) => g.is_playoff).map((g) => name(g.h >= g.a ? g.home_team_id : g.away_team_id));
        if (winners.length === 2) banner = `${winners[0]} and ${winners[1]} play for the title`;
      } else {
        stage = "Championship";
        const g = games.find((x) => x.is_playoff);
        // Ties go to the higher seed, who hosts the final.
        if (g) banner = `${name(g.a > g.h ? g.away_team_id : g.home_team_id)} win the title`;
      }
    } else {
      const legs = matchups.filter((m) => m.is_playoff && num(m.home_points) !== null && m.week <= week);
      const g = games.find((x) => x.is_playoff);
      if (g) {
        const h = legs.reduce((s, m) => s + Number(m.home_points), 0);
        const a = legs.reduce((s, m) => s + Number(m.away_points), 0);
        if (week === regularWeeks + 1) {
          stage = "Championship · leg 1 of 2";
          banner = h === a ? "All square after leg 1" : `${name(a > h ? g.away_team_id : g.home_team_id)} lead by ${f2(Math.abs(h - a))} after leg 1`;
        } else {
          stage = "Championship · leg 2 of 2";
          banner = `${name(a > h ? g.away_team_id : g.home_team_id)} win the title, ${f2(Math.max(h, a))}–${f2(Math.min(h, a))} over two weeks`;
        }
      }
    }
  }

  // Highlights.
  const highlights: RecapHighlight[] = [];
  if (input.playerOfWeek && input.playerOfWeek.points > 0) {
    highlights.push({ label: "Player of the week", big: f2(input.playerOfWeek.points), who: input.playerOfWeek.name, detail: name(input.playerOfWeek.teamId) });
  }
  const ids = Object.keys(lines).filter((id) => teams.some((t) => t.id === id));
  if (ids.length) {
    const high = [...ids].sort((x, y) => lines[y].actual - lines[x].actual)[0];
    highlights.push({ label: "High score", big: f2(lines[high].actual), who: name(high) });
  }
  if (games.length) {
    const byMargin = [...games].sort((x, y) => Math.abs(y.h - y.a) - Math.abs(x.h - x.a));
    const blow = byMargin[0];
    const bw = blow.h >= blow.a ? blow.home_team_id : blow.away_team_id;
    const bl = bw === blow.home_team_id ? blow.away_team_id : blow.home_team_id;
    highlights.push({ label: games.length > 1 ? "Biggest blowout" : "Margin", big: `+${f2(Math.abs(blow.h - blow.a))}`, who: name(bw), detail: `over ${name(bl)}` });
    if (games.length > 1) {
      const close = byMargin[byMargin.length - 1];
      const cw = close.h >= close.a ? close.home_team_id : close.away_team_id;
      const cl = cw === close.home_team_id ? close.away_team_id : close.home_team_id;
      highlights.push({
        label: "Closest game",
        big: close.h === close.a ? "Tie" : `by ${f2(Math.abs(close.h - close.a))}`,
        who: close.h === close.a ? `${name(cw)} & ${name(cl)}` : name(cw),
        detail: close.h === close.a ? undefined : `over ${name(cl)}`,
      });
    }
  }
  const rated = ids.filter((id) => lines[id].rating !== null);
  if (rated.length) {
    const sorted = [...rated].sort((x, y) => lines[y].rating! - lines[x].rating! || lines[y].actual - lines[x].actual);
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    highlights.push({
      label: lines[best].rating === 100 ? "Perfect lineup" : "Best coach",
      big: `${lines[best].rating}%`,
      who: name(best),
      detail: lines[best].rating === 100 ? "started the best possible lineup" : "of max points",
    });
    if (rated.length > 1 && worst !== best && lines[worst].rating! < lines[best].rating!) {
      highlights.push({ label: "Worst coach", big: `${lines[worst].rating}%`, who: name(worst), detail: `left ${f2(lines[worst].left)} on the bench` });
    }
  }

  // Standings with movement during the season; the final regular-season table on playoff cards.
  let standings: RecapStanding[] | null = null;
  {
    const through = isPlayoff ? regularWeeks : week;
    const now = standingsThrough(teams, matchups, input.finalWeeks, through);
    const before = !isPlayoff && week > 1 ? standingsThrough(teams, matchups, input.finalWeeks, week - 1) : null;
    const prev = new Map(before?.map((s) => [s.teamId, s.rank]));
    standings = now.map((s) => ({
      rank: s.rank,
      name: name(s.teamId),
      record: recordOf(s),
      move: before ? (prev.get(s.teamId) ?? s.rank) - s.rank : null,
    }));
  }

  return {
    league: input.league,
    season: input.season,
    week,
    stage,
    banner,
    results,
    highlights,
    standings: standings && standings.length ? standings : null,
    standingsTitle: isPlayoff ? "Final regular season" : "Standings",
  };
}
