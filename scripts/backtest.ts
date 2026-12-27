// Backtest the projection model on a past UFL season, using Fox Sports box scores.
//   npx vite-node -c vitest.config.ts scripts/backtest.ts [season]
// Also checks the play-by-play reader: "check" lines are what an admin would be asked to look at.
// Prints the average miss (points per player-game) of the model vs. plain season PPG, by week and
// position. Reads the web only; touches no database. Box scores don't list positions, so WR and TE
// are one group, and neither betting lines nor weather are included.
import { gameLines, type Guess } from "../src/lib/draft-ranks";
import { extractSide, parseFoxPlays } from "../src/lib/fox-plays";
import { foxBoxScoreUrl, foxPlaysUrl, foxScoresUrl, parseFoxBoxScore, parseFoxScores } from "../src/lib/foxsports";
import { projectWeek, type ModelGame, type ModelPlayer, type Pos, type WeekPoints } from "../src/lib/model";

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
/** Who took the first dropback for each team, from the play-by-play: `${week}|${team slug}` → name. */
const firstQb = new Map<string, string>();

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
    }
    const rows = gameLines(box, pbp);
    for (const t of box.teams) {
      const first = rows
        .filter((r) => r.team === t.slug && r.guess === "QB")
        .map((r) => ({ name: r.name, at: (pbp?.plays ?? []).findIndex((p) => p.text.includes(`${r.short.replace(/\s/g, "")} steps back`)) }))
        .filter((x) => x.at >= 0)
        .sort((a, b) => a.at - b.at)[0];
      if (first) firstQb.set(`${week}|${t.slug}`, first.name);
    }
    for (const r of rows) {
      const key = `${r.team}|${r.name}`;
      const p = people.get(key) ?? { id: people.size + 1, team: teamId(r.team), guesses: {} };
      p.guesses[r.guess] = (p.guesses[r.guess] ?? 0) + 1;
      people.set(key, p);
      points.push({ week, player_id: p.id, points: r.points });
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
type Acc = { n: number; model: number; ppg: number; inside: number; low: number };
const table = new Map<string, Acc>();
const bump = (k: string, m: number, p: number, inside: boolean, low: number) => {
  const a = table.get(k) ?? { n: 0, model: 0, ppg: 0, inside: 0, low: 0 };
  table.set(k, { n: a.n + 1, model: a.model + m, ppg: a.ppg + p, inside: a.inside + Number(inside), low: a.low + low });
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
    const row = [Math.abs(mean - x.points), Math.abs(ppg - x.points), x.points >= pr.floor && x.points <= pr.ceiling, x.points - mean] as const;
    for (const k of ["ALL", `week ${week}`, posOf.get(x.player_id)!, ...(ppg >= 6 ? ["starters (6+ PPG)"] : []), ...(mean >= 8 ? ["projected 8+"] : [])]) bump(k, ...row);
  }
}
console.log("group | player-games | model miss | PPG miss | model better by | inside floor-ceiling | actual minus projected");
for (const [k, a] of table)
  console.log(`${k} | ${a.n} | ${(a.model / a.n).toFixed(2)} | ${(a.ppg / a.n).toFixed(2)} | ${((1 - a.model / a.ppg) * 100).toFixed(1)}% | ${((a.inside / a.n) * 100).toFixed(0)}% | ${(a.low / a.n).toFixed(2)}`);

// ---- Named starting QBs: every QB a team had used (or started) by that week, 0 points if he sat ----
const starts = [...firstQb].map(([k, name]) => {
  const [week, slug] = k.split("|");
  return { week: Number(week), team: teamId(slug), playerId: people.get(`${slug}|${name}`)!.id };
});
console.log("\nstarting QBs found:", starts.length, "of", games.length * 2);
for (const [slug, id] of teamIds) console.log(slug, starts.filter((s) => s.team === id).sort((a, b) => a.week - b.week).map((s) => [...firstQb].find(([k]) => k === `${s.week}|${slug}`)![1]).join(", "));
const scored = new Map(points.map((p) => [`${p.week}:${p.player_id}`, p.points]));
const qb = new Map<string, { n: number; live: number; named: number; live2: number; named2: number }>();
for (let week = 2; week <= 10; week++) {
  const live = projectWeek({ players, games, points, week });
  const named = projectWeek({ players, games, points, week, starters: starts });
  for (const s of starts.filter((x) => x.week === week)) {
    const changed = starts.find((x) => x.week === week - 1 && x.team === s.team)?.playerId !== s.playerId;
    for (const p of players.filter((p) => p.position === "QB" && p.uflTeamId === s.team)) {
      if (p.id !== s.playerId && !points.some((x) => x.player_id === p.id && x.week < week)) continue;
      const y = scored.get(`${week}:${p.id}`) ?? 0;
      const a = live.get(p.id)!.mean - y;
      const b = named.get(p.id)!.mean - y;
      for (const k of ["all QBs", p.id === s.playerId ? "starters" : "other QBs", changed ? "starter changed" : "same starter", `week ${week}`]) {
        const t = qb.get(k) ?? { n: 0, live: 0, named: 0, live2: 0, named2: 0 };
        qb.set(k, { n: t.n + 1, live: t.live + Math.abs(a), named: t.named + Math.abs(b), live2: t.live2 + a * a, named2: t.named2 + b * b });
      }
    }
  }
}
console.log("QB group | projections | live miss | miss with starter named | live RMSE | RMSE with starter named");
for (const [k, t] of qb) console.log(`${k} | ${t.n} | ${(t.live / t.n).toFixed(2)} | ${(t.named / t.n).toFixed(2)} | ${Math.sqrt(t.live2 / t.n).toFixed(2)} | ${Math.sqrt(t.named2 / t.n).toFixed(2)}`);
