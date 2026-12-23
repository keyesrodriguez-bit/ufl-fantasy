import { revalidatePath } from "next/cache";
import { anonDb, sendScoresReady } from "@/lib/push";
import { foxGame, foxHtml } from "@/lib/fox-fetch";
import { autoPicks, importRows, teamPreview, type SheetPlayer, type TeamPreview } from "@/lib/fox-import";
import { findFoxGame, foxScoresUrl, foxSideFor, parseFoxScores, type FoxGameLink } from "@/lib/foxsports";

/**
 * Automatic scoring. The database calls this every 30 minutes, but only while a game that kicked
 * off 3+ hours ago has no score (021 + 021b SQL). For each one: read the Fox Sports box score and play-by-play,
 * save the stats and final score, and leave a note for anything a person should check. When the
 * week's last game is in, admins get a "ready to finalize" notification.
 *
 * Safe to call by hand or by a stranger: the database decides what's due (at most one try per game
 * per 10 minutes), refuses finished games, and only accepts saves that carry the server's key.
 */
type Due = { game_id: number; season: number; week: number; home_team_id: number; away_team_id: number };

export async function GET() {
  const key = process.env.VAPID_PRIVATE_KEY;
  if (!key) return Response.json({ ok: false, error: "not configured" }, { status: 503 });
  try {
    const db = anonDb();
    const { data, error } = await db.rpc("autoscore_due", { p_key: key });
    if (error) throw new Error(`autoscore_due: ${error.message}`);
    const due = (data ?? []) as Due[];
    const pages = new Map<number, Promise<FoxGameLink[]>>();
    const linksFor = (week: number) => {
      if (!pages.has(week)) pages.set(week, foxHtml(foxScoresUrl(week)).then(parseFoxScores));
      return pages.get(week)!;
    };

    const results = await Promise.all(
      due.map(async (g) => {
        try {
          return { game: g.game_id, saved: await scoreGame(db, key, g, linksFor) };
        } catch (e) {
          const problem = e instanceof Error ? e.message : String(e);
          await db.rpc("autoscore_problem", { p_key: key, p_game: g.game_id, p_problem: problem });
          return { game: g.game_id, problem };
        }
      }),
    );
    if (results.some((r) => "saved" in r)) revalidatePath("/", "layout");
    const alerts = await sendScoresReady();
    return Response.json({ ok: true, due: due.length, results, alerts: alerts.sent, at: new Date().toISOString() });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

async function scoreGame(db: ReturnType<typeof anonDb>, key: string, g: Due, linksFor: (week: number) => Promise<FoxGameLink[]>): Promise<number> {
  const ids = [g.home_team_id, g.away_team_id];
  const [{ data: teams, error: e1 }, { data: players, error: e2 }, { data: game, error: e3 }] = await Promise.all([
    db.from("ufl_teams").select("id, name, abbrev").in("id", ids),
    db.from("players").select("id, full_name, position, ufl_team_id").eq("season", g.season).in("ufl_team_id", ids).neq("status", "released"),
    db.from("ufl_games").select("kickoff_at").eq("id", g.game_id).maybeSingle(),
  ]);
  if (e1 || e2 || e3) throw new Error((e1 ?? e2 ?? e3)!.message);
  const home = teams?.find((t) => t.id === g.home_team_id);
  const away = teams?.find((t) => t.id === g.away_team_id);
  if (!home || !away) throw new Error("Team not found.");

  const link = findFoxGame(await linksFor(g.week), home.name, away.name, g.season);
  if (!link) throw new Error(`Not on Fox Sports' week ${g.week} page.`);
  const { box, pbp } = await foxGame(link.path);
  if (!box.final) throw new Error("Not final on Fox Sports yet.");
  if (!box.sections.length) throw new Error("Fox's page has no box score yet.");

  const sheets: Record<number, SheetPlayer[]> = {};
  for (const p of players ?? []) (sheets[p.ufl_team_id] ??= []).push({ id: p.id, full_name: p.full_name, position: p.position });
  const previews = [home, away].map((t) => teamPreview(box, t, sheets[t.id] ?? [], pbp));
  if (previews.some((p) => !p)) throw new Error("Couldn't tell which side is which team.");
  const sides = previews as TeamPreview[];
  // Fox can mark a game final a moment before the tables fill in; an empty side means wait.
  for (const s of sides) if (!s.lines.length) throw new Error(`No ${s.abbrev} player stats on Fox yet.`);
  // Same for the play-by-play (PATs, FG distances, conversions). Give it 6 hours from kickoff, then
  // save the box score anyway; the notes say what to add by hand.
  if (sides.some((s) => !s.settled) && Date.now() - Date.parse(game?.kickoff_at ?? "") < 6 * 3600e3)
    throw new Error("Fox's play-by-play isn't complete yet.");
  const scoreOf = (t: { name: string }) => box.teams.find((x) => x.nickname === foxSideFor(box, t.name))?.score ?? null;
  const homeScore = scoreOf(home);
  const awayScore = scoreOf(away);
  if (homeScore === null || awayScore === null) throw new Error("No final score on Fox's page.");

  const { picks, notes } = autoPicks(sides, sheets);
  const positions = new Map((players ?? []).map((p) => [p.id, p.position as string]));
  const allowed = new Map(sides.flatMap((s) => (s.dst.playerId === null ? [] : [[s.dst.playerId, s.oppScore] as const])));
  const rows = Object.values(importRows(g.season, g.week, picks, positions, allowed)).flat();
  const { data: saved, error } = await db.rpc("autoscore_save", { p_key: key, p_game: g.game_id, p_home: homeScore, p_away: awayScore, p_rows: rows, p_notes: notes });
  if (error) throw new Error(error.message);
  return saved as number;
}
