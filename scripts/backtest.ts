// Backtest the projection model on a past UFL season, using Fox Sports box scores.
//   npx vite-node -c vitest.config.ts scripts/backtest.ts [season]
// Prints the average miss (points per player-game) of the model vs. plain season PPG, by week and
// position. Reads the web only; touches no database. Box scores don't list positions, so WR and TE
// are one group, and neither betting lines nor weather are included.
import { gameLines, type Guess } from "../src/lib/draft-ranks";
import { extractSide, parseFoxPlays } from "../src/lib/fox-plays";
import { foxBoxScoreUrl, foxPlaysUrl, foxScoresUrl, parseFoxBoxScore, parseFoxScores } from "../src/lib/foxsports";
import { projectWeek, type ModelGame, type ModelPlayer, type Pos, type Tune, type WeekPoints } from "../src/lib/model";

const season = Number(process.argv[2] ?? 2026);
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const skipped: string[] = [];
let unsettled = 0;
/** One page every 3 seconds, to go easy on the site. A page it won't serve is skipped, not retried. */
const get = async (url: string) => {
  await new Promise((r) => setTimeout(r, 3000));
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" } });
  if (r.ok) return r.text();
  skipped.push(`${r.status} ${url}`);
  return "";
};

const teamIds = new Map<string, number>();
const teamId = (slug: string) => teamIds.get(slug) ?? (teamIds.set(slug, teamIds.size + 1), teamIds.size);
const people = new Map<string, { id: number; team: number; guesses: Record<string, number> }>();
const games: ModelGame[] = [];
const points: WeekPoints[] = [];

for (let week = 1; week <= 10; week++) {
  const links = parseFoxScores(await get(foxScoresUrl(week))).filter((l) => l.slug.endsWith(`-${season}`));
  for (const l of links) {
    const box = parseFoxBoxScore(await get(foxBoxScoreUrl(l.path)));
    if (!box.final || box.teams.length !== 2) continue;
    games.push({ week, home: teamId(box.teams[1].slug), away: teamId(box.teams[0].slug) });
    const html = await get(foxPlaysUrl(l.path));
    const pbp = html ? parseFoxPlays(html) : null;
    for (const t of box.teams) {
      const x = extractSide(box, t.nickname, pbp);
      if (!x.settled) unsettled++;
      for (const n of x.notes) console.log(`check | wk ${week} game ${l.id} ${t.nickname}: ${n}`);
      if (week <= 2) console.log(`plays | wk ${week} game ${l.id} ${t.nickname}: ${JSON.stringify(Object.fromEntries(Object.entries({ ...x.players, DST: x.dst }).map(([n, y]) => [n, Object.fromEntries(Object.entries(y).filter(([k, v]) => v && /^(pat|fg|conv|safe|block)/.test(k)))]).filter(([, y]) => Object.keys(y as object).length)))}`);
    }
    for (const r of gameLines(box, pbp)) {
      const key = `${r.team}|${r.name}`;
      const p = people.get(key) ?? { id: people.size + 1, team: teamId(r.team), guesses: {} };
      p.guesses[r.guess] = (p.guesses[r.guess] ?? 0) + 1;
      people.set(key, p);
      const n = (k: string) => r.line[k] ?? 0;
      points.push({ week, player_id: p.id, points: r.points, usage: { pass_att: n("pass_att"), rush_att: n("rush_att"), targets: n("targets") } });
    }
  }
}
const POS: Record<Guess, Pos> = { QB: "QB", RB: "RB", REC: "WR", K: "K", DST: "DST" };
const players: ModelPlayer[] = [...people.values()].map((p) => ({
  id: p.id,
  uflTeamId: p.team,
  position: POS[Object.entries(p.guesses).sort((a, b) => b[1] - a[1])[0][0] as Guess],
}));
for (const x of skipped) console.log(`skipped: ${x}`);
console.log(`team sheets where plays and box score disagree: ${unsettled}`);
console.log(`${season}: ${games.length} games, ${players.length} players, ${points.length} player-games`);

const posOf = new Map(players.map((p) => [p.id, p.position]));
type Acc = { n: number; model: number; ppg: number; inside: number };
const table = new Map<string, Acc>();
const bump = (k: string, m: number, p: number, inside: boolean) => {
  const a = table.get(k) ?? { n: 0, model: 0, ppg: 0, inside: 0 };
  table.set(k, { n: a.n + 1, model: a.model + m, ppg: a.ppg + p, inside: a.inside + Number(inside) });
};
for (let week = 2; week <= 10; week++) {
  const proj = projectWeek({ players, games, points, week });
  const before = new Map<number, number[]>();
  for (const x of points) if (x.week < week) before.set(x.player_id, [...(before.get(x.player_id) ?? []), x.points]);
  for (const x of points.filter((x) => x.week === week)) {
    const pr = proj.get(x.player_id);
    const h = before.get(x.player_id);
    if (!pr || !h || pr.pActive === 0) continue;
    const ppg = h.reduce((a, b) => a + b, 0) / h.length;
    const mean = pr.mean / pr.pActive; // he did play, so compare the "if he plays" number
    const row = [Math.abs(mean - x.points), Math.abs(ppg - x.points), x.points >= pr.floor && x.points <= pr.ceiling] as const;
    for (const k of ["ALL", `week ${week}`, posOf.get(x.player_id)!, ...(ppg >= 6 ? ["starters (6+ PPG)"] : [])]) bump(k, ...row);
  }
}
console.log("group | player-games | model miss | PPG miss | model better by | inside floor-ceiling");
for (const [k, a] of table)
  console.log(`${k} | ${a.n} | ${(a.model / a.n).toFixed(2)} | ${(a.ppg / a.n).toFixed(2)} | ${((1 - a.model / a.ppg) * 100).toFixed(1)}% | ${((a.inside / a.n) * 100).toFixed(0)}%`);

// ---- variants ----
const STARTERS: Record<string, number> = { QB: 8, RB: 16, WR: 24, K: 8, DST: 8 };
const variants: Record<string, Tune> = {
  current: {}, regulars: { regulars: 1 }, "half regulars": { regulars: 0.5 }, "regulars k1.5": { regulars: 1, k: 1.5 },
  "usage2 noQB": { usage: 2, noQB: true }, "usage4 noQB": { usage: 4, noQB: true }, "usage4 noQB half": { usage: 4, noQB: true, regulars: 0.5 },
  "k0.75 half": { k: 0.75, regulars: 0.5 },
};
console.log("variant | group | n | miss | bias (actual - projected) | PPG bias");
for (const [name, tune] of Object.entries(variants)) {
  const acc = new Map<string, { n: number; miss: number; bias: number; pb: number; sq: number }>();
  for (let week = 2; week <= 10; week++) {
    const proj = projectWeek({ players, games, points, week, tune });
    const before = new Map<number, number[]>();
    for (const x of points) if (x.week < week) before.set(x.player_id, [...(before.get(x.player_id) ?? []), x.points]);
    const ppg = (id: number) => { const h = before.get(id)!; return h.reduce((a, b) => a + b, 0) / h.length; };
    const starters = new Set<number>();
    for (const [pos, n] of Object.entries(STARTERS))
      [...before.keys()].filter((id) => posOf.get(id) === pos).sort((a, b) => ppg(b) - ppg(a)).slice(0, n).forEach((id) => starters.add(id));
    for (const x of points.filter((x) => x.week === week)) {
      const pr = proj.get(x.player_id);
      if (!pr || !before.has(x.player_id) || pr.pActive === 0) continue;
      const m = pr.mean / pr.pActive;
      const pos = posOf.get(x.player_id)!;
      const st = starters.has(x.player_id);
      const groups = ["all", ...(st ? ["starters", `starters ${pos}`, week <= 4 ? "starters wk2-4" : "starters wk5-10"] : ["bench"]), m >= 12 ? "proj 12+" : m >= 8 ? "proj 8-12" : m >= 5 ? "proj 5-8" : "proj <5"];
      for (const g of groups) {
        const a = acc.get(g) ?? { n: 0, miss: 0, bias: 0, pb: 0, sq: 0 };
        acc.set(g, { n: a.n + 1, miss: a.miss + Math.abs(m - x.points), bias: a.bias + x.points - m, pb: a.pb + x.points - ppg(x.player_id), sq: a.sq + (m - x.points) ** 2 });
      }
    }
  }
  for (const [g, a] of [...acc].sort()) console.log(`V | ${name} | ${g} | ${a.n} | ${(a.miss / a.n).toFixed(3)} | ${(a.bias / a.n).toFixed(2)} | ${(a.pb / a.n).toFixed(2)} | rmse ${Math.sqrt(a.sq / a.n).toFixed(3)}`);
}
