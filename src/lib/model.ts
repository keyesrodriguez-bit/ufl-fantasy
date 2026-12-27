// UFL projection model v1 (Dec 18, 2026). Pure, so it can be unit-tested.
//
// Needs no manual input: everything comes from box scores already in the app, the UFL
// schedule, and (optionally) sportsbook lines pulled automatically from ESPN.
//
// For each player and week:
//   1. History: his fantasy points in earlier weeks, newer games weighted more (RECENCY^age).
//   2. Shrink toward the UFL average for his position (small samples lie). Players with no
//      games yet start from a backup-level prior. Future weeks are projected as if they were
//      next up: a game's age counts from the latest box scores, not from the week projected,
//      so his own games weigh the same in week 9 as they do this week.
//   3. Matchup: how many points this opponent gives up to the position vs. the league
//      average, itself shrunk (few games = small adjustment), clamped to ±25%.
//   4. Game environment (optional): team's implied points from the betting line vs. the
//      league average team score, clamped to ±20%. DSTs use the opponent's (inverted).
//   4b. Weather (optional, v1.1): wind/rain/snow multipliers per position from weather.ts.
//   5. Availability from box scores: no injury feed exists, so a player who missed his
//      team's latest game(s) is projected as probably out.
//   5b. Named starting QB (optional, starters.ts): he is projected from his own starts, pulled
//      toward what UFL starting QBs score, and his team's other QBs as almost surely sitting.
//   6. Spread: his own weekly variation shrunk toward his position's, mixed with the
//      chance he doesn't play. Floor/ceiling = mean ∓ 2σ (floor never below 0).

export type Pos = "QB" | "RB" | "WR" | "TE" | "K" | "DST";
export type ModelPlayer = { id: number; position: Pos; uflTeamId: number | null };
export type ModelGame = { week: number; home: number; away: number };
export type WeekPoints = { week: number; player_id: number; points: number };
/** Sportsbook line for one game: home spread (negative = home favored) and total. */
export type GameLine = { week: number; home: number; away: number; spread: number; total: number };
/** Game-day weather multipliers per position (see weather.ts) and a short conditions label. */
export type GameWeatherInput = { week: number; home: number; away: number; factor: Record<Pos, number>; label: string | null };

/** The QB named to start for a team in a week. */
export type StarterInput = { week: number; team: number; playerId: number };

export type Projection = {
  mean: number;
  sd: number;
  floor: number;
  ceiling: number;
  /** Chance he plays at all (from box scores; 1 = no sign he's out). */
  pActive: number;
  /** Opponent UFL team id, null = no game. */
  opp: number | null;
  /** Multipliers applied, for the player card. */
  matchup: number;
  environment: number;
  weather: number;
  /** Game-day conditions text ("61° · 16 mph wind", "Dome"), null = no forecast. */
  conditions: string | null;
  /** Where the opponent ranks in points allowed to his position (1 = fewest), null until teams have played a few weeks. */
  oppRank: { rank: number; teams: number } | null;
  games: number;
  /** QBs only: was he named the starter this week, or was a teammate? null = nobody named. */
  starter: boolean | null;
};

/** Chance that a QB plays when a teammate has been named the starter. */
const BACKUP_PLAYS = 0.05;
const RECENCY = 0.85;
/** Prior strength in "games": how many games of evidence it takes to move halfway off the prior. */
const K_MEAN: Record<Pos, number> = { QB: 2, RB: 3, WR: 3, TE: 3, K: 4, DST: 4 };
const K_SD = 3;
/** Weeks a defense needs before its rank against a position means anything. */
export const MIN_RANK_WEEKS = 3;
const K_DVP = 3;
/** Used only before any UFL stats exist this season (week 1). Rough UFL-scale guesses. */
const DEFAULT_PRIOR: Record<Pos, { mean: number; sd: number }> = {
  QB: { mean: 14, sd: 7 },
  RB: { mean: 7, sd: 6 },
  WR: { mean: 6, sd: 6 },
  TE: { mean: 4, sd: 4.5 },
  K: { mean: 7, sd: 4 },
  DST: { mean: 6, sd: 5 },
};
const POSITIONS: Pos[] = ["QB", "RB", "WR", "TE", "K", "DST"];

const r2 = (x: number) => Math.round(x * 100) / 100;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const quantile = (xs: number[], q: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
};

export function projectWeek(input: {
  players: ModelPlayer[];
  games: ModelGame[];
  points: WeekPoints[];
  week: number;
  lines?: GameLine[];
  weather?: GameWeatherInput[];
  starters?: StarterInput[];
}): Map<number, Projection> {
  const { players, games, week } = input;
  const past = input.points.filter((p) => p.week < week);
  // The week the data is "as of": the one after the latest box scores (never past `week`).
  const asOf = past.reduce((max, p) => Math.max(max, p.week), 0) + 1;
  const posOf = new Map(players.map((p) => [p.id, p.position]));
  const teamOf = new Map(players.map((p) => [p.id, p.uflTeamId]));

  // Opponent of each UFL team in each week.
  const oppOf = new Map<string, number>();
  for (const g of games) {
    oppOf.set(`${g.week}:${g.home}`, g.away);
    oppOf.set(`${g.week}:${g.away}`, g.home);
  }
  // A team "has a box score" for a week once any of its players has a stat line that week.
  const teamWeeks = new Set<string>();
  for (const p of past) {
    const t = teamOf.get(p.player_id);
    if (t != null) teamWeeks.add(`${p.week}:${t}`);
  }

  // ---- Position baselines (per player-game) ----
  const byPos: Record<Pos, number[]> = { QB: [], RB: [], WR: [], TE: [], K: [], DST: [] };
  const perPlayer = new Map<number, { week: number; points: number }[]>();
  for (const p of past) {
    const pos = posOf.get(p.player_id);
    if (!pos) continue;
    byPos[pos].push(p.points);
    if (!perPlayer.has(p.player_id)) perPlayer.set(p.player_id, []);
    perPlayer.get(p.player_id)!.push({ week: p.week, points: p.points });
  }
  const base = {} as Record<Pos, { mean: number; sd: number; backup: number }>;
  for (const pos of POSITIONS) {
    const xs = byPos[pos];
    if (xs.length < 5) {
      const d = DEFAULT_PRIOR[pos];
      base[pos] = { mean: d.mean, sd: d.sd, backup: d.mean * 0.4 };
      continue;
    }
    // Prior for a known player = average of per-player averages (so busy weeks of one
    // player don't dominate); backup prior = 25th percentile of player averages.
    const avgs = [...perPlayer.entries()]
      .filter(([id]) => posOf.get(id) === pos)
      .map(([, g]) => g.reduce((s, x) => s + x.points, 0) / g.length);
    const m = xs.reduce((s, x) => s + x, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, xs.length - 1));
    base[pos] = { mean: avgs.reduce((s, x) => s + x, 0) / avgs.length, sd: Math.max(sd, 2), backup: quantile(avgs, 0.25) };
  }

  // ---- Starting QBs: a team's top-scoring QB each week stands in for its starter ----
  const starterOf = new Map((input.starters ?? []).filter((s) => s.week === week).map((s) => [s.team, s.playerId]));
  const topQb = new Map<string, WeekPoints>(); // `${week}:${team}`
  for (const p of past) {
    const t = teamOf.get(p.player_id);
    if (t == null || posOf.get(p.player_id) !== "QB") continue;
    const k = `${p.week}:${t}`;
    if (p.points > (topQb.get(k)?.points ?? -Infinity)) topQb.set(k, p);
  }
  const startScores = [...topQb.values()].map((p) => p.points);
  const starterBase = startScores.length < 5 ? DEFAULT_PRIOR.QB.mean : startScores.reduce((s, x) => s + x, 0) / startScores.length;

  // ---- Matchup (defense vs position): points a position scores against each team ----
  const allowed = new Map<string, { pts: number; games: Set<number> }>(); // key `${team}:${pos}`
  for (const p of past) {
    const pos = posOf.get(p.player_id);
    const t = teamOf.get(p.player_id);
    if (!pos || t == null) continue;
    const opp = oppOf.get(`${p.week}:${t}`);
    if (opp == null) continue;
    const k = `${opp}:${pos}`;
    if (!allowed.has(k)) allowed.set(k, { pts: 0, games: new Set() });
    const a = allowed.get(k)!;
    a.pts += p.points;
    a.games.add(p.week);
  }
  const leaguePerTeamGame = {} as Record<Pos, number>;
  for (const pos of POSITIONS) {
    let pts = 0;
    let g = 0;
    for (const [k, v] of allowed) {
      if (k.endsWith(`:${pos}`)) {
        pts += v.pts;
        g += v.games.size;
      }
    }
    leaguePerTeamGame[pos] = g ? pts / g : 0;
  }
  const dvp = (opp: number, pos: Pos) => {
    const a = allowed.get(`${opp}:${pos}`);
    const avg = leaguePerTeamGame[pos];
    if (!a || !avg) return 1;
    const g = a.games.size;
    const ratio = a.pts / g / avg;
    return clamp(1 + (ratio - 1) * (g / (g + K_DVP)), 0.75, 1.25);
  };

  // ---- Same thing as a rank, for display. A week when nobody at the position scored counts as 0 allowed. ----
  const weeksDefended = new Map<number, number>();
  for (const k of teamWeeks) {
    const def = oppOf.get(k);
    if (def != null) weeksDefended.set(def, (weeksDefended.get(def) ?? 0) + 1);
  }
  const perGame = (team: number, pos: Pos) => (allowed.get(`${team}:${pos}`)?.pts ?? 0) / weeksDefended.get(team)!;
  const rankable = [...weeksDefended].filter(([, n]) => n >= MIN_RANK_WEEKS).map(([t]) => t);
  const oppRank = (opp: number, pos: Pos) => {
    if (!rankable.includes(opp) || !leaguePerTeamGame[pos]) return null;
    const mine = perGame(opp, pos);
    return { rank: 1 + rankable.filter((t) => perGame(t, pos) < mine - 1e-9).length, teams: rankable.length };
  };

  // ---- Game environment from betting lines (optional) ----
  const implied = new Map<string, number>(); // `${week}:${team}` → implied points
  for (const l of input.lines ?? []) {
    implied.set(`${l.week}:${l.home}`, l.total / 2 - l.spread / 2);
    implied.set(`${l.week}:${l.away}`, l.total / 2 + l.spread / 2);
  }
  const impliedVals = [...implied.values()];
  const avgImplied = impliedVals.length ? impliedVals.reduce((s, x) => s + x, 0) / impliedVals.length : 0;
  const env = (team: number, opp: number, pos: Pos) => {
    if (!avgImplied) return 1;
    if (pos === "DST") {
      const o = implied.get(`${week}:${opp}`);
      return o ? clamp(avgImplied / o, 0.8, 1.2) : 1;
    }
    const t = implied.get(`${week}:${team}`);
    return t ? clamp(t / avgImplied, 0.8, 1.2) : 1;
  };

  // ---- Game-day weather (optional): same multiplier for both teams in a game ----
  const wx = new Map<string, GameWeatherInput>(); // `${week}:${team}`
  for (const w of input.weather ?? []) {
    wx.set(`${w.week}:${w.home}`, w);
    wx.set(`${w.week}:${w.away}`, w);
  }

  // ---- Per player ----
  const out = new Map<number, Projection>();
  for (const pl of players) {
    const pos = pl.position;
    const t = pl.uflTeamId;
    const opp = t != null ? (oppOf.get(`${week}:${t}`) ?? null) : null;
    const hist = perPlayer.get(pl.id) ?? [];
    if (t == null || opp == null) {
      out.set(pl.id, { mean: 0, sd: 0, floor: 0, ceiling: 0, pActive: 0, opp: null, matchup: 1, environment: 1, weather: 1, conditions: null, oppRank: null, games: hist.length, starter: null });
      continue;
    }
    const named = pos === "QB" ? starterOf.get(t) : undefined;
    const starter = named === undefined ? null : named === pl.id;
    const b = base[pos];

    // Recency-weighted mean and sd of his own games.
    let wSum = 0;
    let wMean = 0;
    for (const h of hist) {
      const w = RECENCY ** (asOf - h.week - 1);
      wSum += w;
      wMean += w * h.points;
    }
    let mu: number;
    let sd2: number;
    if (wSum > 0) {
      wMean /= wSum;
      let wVar = 0;
      for (const h of hist) wVar += RECENCY ** (asOf - h.week - 1) * (h.points - wMean) ** 2;
      wVar = hist.length > 1 ? wVar / wSum : b.sd ** 2;
      const k = K_MEAN[pos];
      mu = (wSum * wMean + k * b.mean) / (wSum + k);
      sd2 = (wSum * wVar + K_SD * b.sd ** 2) / (wSum + K_SD);
    } else {
      mu = b.backup;
      sd2 = b.sd ** 2;
    }

    if (starter) {
      // His relief appearances say little about a start, so only his own starts count.
      let w = 0;
      let sum = 0;
      for (const h of hist) {
        if (topQb.get(`${h.week}:${t}`)?.player_id !== pl.id) continue;
        w += RECENCY ** (asOf - h.week - 1);
        sum += RECENCY ** (asOf - h.week - 1) * h.points;
      }
      mu = (sum + K_MEAN.QB * starterBase) / (w + K_MEAN.QB);
    }

    // Availability: did he miss his team's most recent box scores?
    const teamPlayed = [...teamWeeks].filter((k) => k.endsWith(`:${t}`)).map((k) => Number(k.split(":")[0])).sort((a, b) => b - a);
    const playedWeeks = new Set(hist.map((h) => h.week));
    let missedInRow = 0;
    for (const w of teamPlayed) {
      if (playedWeeks.has(w)) break;
      missedInRow++;
    }
    const pActive =
      starter !== null
        ? starter ? 1 : BACKUP_PLAYS
        : hist.length === 0
        ? teamPlayed.length === 0 ? 1 : 0.5 // never seen: backup prior already low; maybe inactive
        : missedInRow === 0 ? 1 : missedInRow === 1 ? 0.35 : 0.1;

    const matchup = dvp(opp, pos);
    const environment = env(t, opp, pos);
    const w = wx.get(`${week}:${t}`);
    const weather = w?.factor[pos] ?? 1;
    const m = matchup * environment * weather;
    const muAdj = mu * m;
    const sdAdj = Math.sqrt(sd2) * m;
    // Mixture: plays with chance p (score ~ muAdj ± sdAdj), else 0.
    const mean = pActive * muAdj;
    const variance = pActive * (sdAdj ** 2 + muAdj ** 2) - mean ** 2;
    const sd = Math.sqrt(Math.max(0, variance));
    out.set(pl.id, {
      mean: r2(mean),
      sd: r2(sd),
      floor: r2(Math.max(0, mean - 2 * sd)),
      ceiling: r2(mean + 2 * sd),
      pActive,
      opp,
      matchup: r2(matchup),
      environment: r2(environment),
      weather: r2(weather),
      conditions: w?.label ?? null,
      oppRank: oppRank(opp, pos),
      games: hist.length,
      starter,
    });
  }
  return out;
}

/** Mean absolute error of the model vs. actual points, re-run week by week (backtest). */
export function backtest(input: { players: ModelPlayer[]; games: ModelGame[]; points: WeekPoints[]; lines?: GameLine[] }, weeks: number[]) {
  let modelErr = 0;
  let ppgErr = 0;
  let n = 0;
  for (const w of weeks) {
    const proj = projectWeek({ ...input, week: w });
    const before = input.points.filter((p) => p.week < w);
    const ppg = new Map<number, { s: number; n: number }>();
    for (const p of before) {
      const x = ppg.get(p.player_id) ?? { s: 0, n: 0 };
      ppg.set(p.player_id, { s: x.s + p.points, n: x.n + 1 });
    }
    for (const p of input.points.filter((x) => x.week === w)) {
      const pr = proj.get(p.player_id);
      const pp = ppg.get(p.player_id);
      if (!pr || !pp) continue; // compare only players both methods know
      modelErr += Math.abs(pr.mean / Math.max(pr.pActive, 0.01) - p.points);
      ppgErr += Math.abs(pp.s / pp.n - p.points);
      n++;
    }
  }
  return { n, modelMae: n ? r2(modelErr / n) : null, ppgMae: n ? r2(ppgErr / n) : null };
}
