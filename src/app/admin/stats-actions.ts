"use server";

// Admin: UFL games, box-score entry, and finalizing weeks.
// The database enforces admin-only writes (RLS + is_admin() checks in RPCs).
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { easternLocalToIso, formatEastern } from "@/lib/time";
import { parseSchedule } from "@/lib/schedule-import";
import type { ActionResult } from "@/components/action-form";
import { STAT_FIELDS } from "@/lib/stats";
import { findFoxGame, foxBoxScoreUrl, foxScoresUrl, foxSideFor, parseFoxBoxScore, parseFoxScores, type FoxGameLink } from "@/lib/foxsports";
import { importRows, teamPreview, type Pick, type SheetPlayer, type TeamPreview } from "@/lib/fox-import";


async function adminOrError(): Promise<string | null> {
  const p = await getProfile();
  return p?.is_admin ? null : "Admins only.";
}

export async function addGame(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const denied = await adminOrError();
  if (denied) return { error: denied };
  const season = Number(fd.get("season"));
  const week = Number(fd.get("week"));
  const home = Number(fd.get("home_team_id"));
  const away = Number(fd.get("away_team_id"));
  const kickoff = String(fd.get("kickoff") ?? "");
  if (!home || !away || home === away) return { error: "Pick two different teams." };
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(kickoff)) return { error: "Enter the kickoff date and time." };

  const supabase = await createClient();
  const { error } = await supabase.from("ufl_games").insert({
    season,
    week,
    home_team_id: home,
    away_team_id: away,
    kickoff_at: easternLocalToIso(kickoff),
  });
  if (error) return { error: error.message };
  revalidatePath("/admin/games");
  return { ok: "Game added." };
}

export async function saveGameScore(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const denied = await adminOrError();
  if (denied) return { error: denied };
  const id = Number(fd.get("game_id"));
  const hs = String(fd.get("home_score") ?? "").trim();
  const as = String(fd.get("away_score") ?? "").trim();
  const supabase = await createClient();
  const { error } = await supabase
    .from("ufl_games")
    .update({
      home_score: hs === "" ? null : Number(hs),
      away_score: as === "" ? null : Number(as),
      is_final: hs !== "" && as !== "",
    })
    .eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/admin/games");
  return { ok: "Saved." };
}

export async function deleteGame(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const denied = await adminOrError();
  if (denied) return { error: denied };
  const supabase = await createClient();
  const { error } = await supabase.from("ufl_games").delete().eq("id", Number(fd.get("game_id")));
  if (error) return { error: error.message };
  revalidatePath("/admin/games");
  return null;
}

/** Form fields are named "<playerId>.<stat>". Saves one row per listed player. */
export async function saveTeamStats(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const denied = await adminOrError();
  if (denied) return { error: denied };
  const season = Number(fd.get("season"));
  const week = Number(fd.get("week"));
  const ids = String(fd.get("player_ids") ?? "")
    .split(",")
    .map(Number)
    .filter(Boolean);

  const rows = [];
  for (const pid of ids) {
    const row: Record<string, number | null> = { player_id: pid, season, week };
    for (const f of STAT_FIELDS) {
      const raw = fd.get(`${pid}.${f}`);
      if (raw === null) {
        row[f] = f === "points_allowed" ? null : 0;
        continue;
      }
      const v = String(raw).trim();
      if (v === "") {
        row[f] = f === "points_allowed" ? null : 0;
        continue;
      }
      const n = Number(v);
      if (!Number.isFinite(n)) return { error: `"${v}" isn't a number.` };
      if (f !== "sacks" && !Number.isInteger(n)) return { error: `Only sacks can have decimals ("${v}").` };
      row[f] = n;
    }
    rows.push(row);
  }
  if (rows.length === 0) return { error: "No players to save." };

  const supabase = await createClient();
  const { error } = await supabase.from("player_week_stats").upsert(rows, { onConflict: "player_id,season,week" });
  if (error) return { error: error.message };
  revalidatePath("/admin/stats");
  revalidatePath("/leagues", "layout");
  const { data: sw } = await supabase.from("stat_weeks").select("is_final").eq("season", season).eq("week", week).maybeSingle();
  if (sw?.is_final) {
    return {
      ok: `Saved stats for ${rows.length} players. Week ${week} is already final: click Finalize again to apply these to scores, standings and playoffs.`,
    };
  }
  return { ok: `Saved stats for ${rows.length} players. Fantasy scores update right away (provisional until you finalize the week).` };
}

export async function finalizeWeek(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const denied = await adminOrError();
  if (denied) return { error: denied };
  const season = Number(fd.get("season"));
  const week = Number(fd.get("week"));
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finalize_week", { p_season: season, p_week: week });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return {
    ok: `Week ${week} is final in ${data} league${data === 1 ? "" : "s"}. Scores are locked in, standings and waiver order updated${week === 8 ? ", and playoffs are set" : week === 9 ? ", and the championship is set" : ""}.`,
  };
}

export async function unfinalizeWeek(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const denied = await adminOrError();
  if (denied) return { error: denied };
  const supabase = await createClient();
  const { error } = await supabase.rpc("unfinalize_week", {
    p_season: Number(fd.get("season")),
    p_week: Number(fd.get("week")),
  });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: "Week reopened. Re-finalize after fixing stats." };
}

// ── Fox Sports week import ────────────────────────────────────────────────────────────────────
// Preview downloads the week's Fox box scores and matches names; nothing is written until
// saveFoxWeek, which the admin clicks after reviewing. See src/lib/foxsports.ts + fox-import.ts.

export type FoxGamePreview = {
  gameId: number;
  label: string; // "CLB @ ORL"
  url: string | null;
  final: boolean;
  homeScore: number | null;
  awayScore: number | null;
  problem: string | null;
  teams: TeamPreview[];
};
export type FoxWeekPreview = { error?: string; games: FoxGamePreview[]; sheets: Record<number, SheetPlayer[]> };

const FOX_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml",
  "Accept-Language": "en-US,en;q=0.9",
};
async function foxHtml(url: string): Promise<string> {
  const res = await fetch(url, { headers: FOX_HEADERS, signal: AbortSignal.timeout(8000), cache: "no-store" });
  if (!res.ok) throw new Error(`Fox Sports answered ${res.status}`);
  return res.text();
}

export async function previewFoxWeek(season: number, week: number): Promise<FoxWeekPreview> {
  const denied = await adminOrError();
  if (denied) return { error: denied, games: [], sheets: {} };
  const supabase = await createClient();
  const [{ data: games, error: e1 }, { data: teams, error: e2 }] = await Promise.all([
    supabase.from("ufl_games").select("id, home_team_id, away_team_id").eq("season", season).eq("week", week).order("kickoff_at"),
    supabase.from("ufl_teams").select("id, name, abbrev").eq("season", season),
  ]);
  if (e1 || e2) return { error: (e1 ?? e2)!.message, games: [], sheets: {} };
  if (!games?.length) return { error: `No games entered for week ${week} yet (Admin → Games).`, games: [], sheets: {} };

  const teamIds = [...new Set(games.flatMap((g) => [g.home_team_id, g.away_team_id]))];
  const { data: players, error: e3 } = await supabase
    .from("players")
    .select("id, full_name, position, ufl_team_id")
    .eq("season", season)
    .in("ufl_team_id", teamIds)
    .neq("status", "released")
    .order("full_name");
  if (e3) return { error: e3.message, games: [], sheets: {} };
  const sheets: Record<number, SheetPlayer[]> = {};
  for (const p of players ?? []) (sheets[p.ufl_team_id] ??= []).push({ id: p.id, full_name: p.full_name, position: p.position });

  let links: FoxGameLink[];
  try {
    links = parseFoxScores(await foxHtml(foxScoresUrl(week)));
  } catch (e) {
    return { error: `Couldn't load Fox Sports' week ${week} scores page: ${(e as Error).message}. Use "Paste a box score" instead.`, games: [], sheets };
  }

  const byId = new Map((teams ?? []).map((t) => [t.id, t]));
  const out = await Promise.all(
    games.map(async (g): Promise<FoxGamePreview> => {
      const home = byId.get(g.home_team_id)!;
      const away = byId.get(g.away_team_id)!;
      const base = { gameId: g.id, label: `${away.abbrev} @ ${home.abbrev}`, url: null, final: false, homeScore: null, awayScore: null, teams: [] };
      const link = findFoxGame(links, home.name, away.name);
      if (!link) return { ...base, problem: `Not on Fox Sports' week ${week} page.` };
      const url = foxBoxScoreUrl(link.path);
      try {
        const box = parseFoxBoxScore(await foxHtml(url));
        if (!box.sections.length) return { ...base, url, problem: "Fox's page has no box score yet." };
        const tp = [home, away].map((t) => teamPreview(box, t, sheets[t.id] ?? []));
        const score = (t: { name: string }) => box.teams.find((x) => x.nickname === foxSideFor(box, t.name))?.score ?? null;
        return {
          ...base,
          url,
          final: box.final,
          homeScore: score(home),
          awayScore: score(away),
          problem: tp.some((x) => !x) ? "Couldn't tell which side is which team." : box.final ? null : "Game isn't final on Fox yet.",
          teams: tp.filter((x): x is TeamPreview => !!x),
        };
      } catch (e) {
        return { ...base, url, problem: `Couldn't load the box score: ${(e as Error).message}` };
      }
    }),
  );
  return { games: out, sheets };
}

export type FoxSave = {
  season: number;
  week: number;
  games: { gameId: number; homeScore: number; awayScore: number }[];
  picks: Pick[];
  dstPointsAllowed: { playerId: number; pa: number | null }[];
};

export async function saveFoxWeek(input: FoxSave): Promise<ActionResult> {
  const denied = await adminOrError();
  if (denied) return { error: denied };
  const { season, week } = input;
  if (!Number.isInteger(season) || !Number.isInteger(week) || week < 1 || week > 10) return { error: "Bad season or week." };
  const ids = [...new Set([...input.picks.map((p) => p.playerId), ...input.dstPointsAllowed.map((d) => d.playerId)])];
  if (!ids.length) return { error: "Nothing to save." };
  for (const p of input.picks)
    for (const v of Object.values(p.line)) if (!Number.isFinite(Number(v))) return { error: "A stat isn't a number." };

  const supabase = await createClient();
  const { data: ps, error: e1 } = await supabase.from("players").select("id, position").eq("season", season).in("id", ids);
  if (e1) return { error: e1.message };
  const positions = new Map((ps ?? []).map((p) => [p.id, p.position as string]));
  if (positions.size !== ids.length) return { error: "Some players aren't in this season. Reload and preview again." };

  const groups = importRows(season, week, input.picks, positions, new Map(input.dstPointsAllowed.map((d) => [d.playerId, d.pa])));
  let saved = 0;
  for (const rows of Object.values(groups)) {
    const { error } = await supabase.from("player_week_stats").upsert(rows, { onConflict: "player_id,season,week", defaultToNull: false });
    if (error) return { error: `${error.message} (saved ${saved} players before this)` };
    saved += rows.length;
  }
  for (const g of input.games) {
    const { error } = await supabase
      .from("ufl_games")
      .update({ home_score: g.homeScore, away_score: g.awayScore, is_final: true })
      .eq("id", g.gameId)
      .eq("season", season)
      .eq("week", week);
    if (error) return { error: `Stats saved, but a game score failed: ${error.message}` };
  }
  revalidatePath("/admin/stats");
  revalidatePath("/admin/games");
  revalidatePath("/leagues", "layout");
  const { data: sw } = await supabase.from("stat_weeks").select("is_final").eq("season", season).eq("week", week).maybeSingle();
  return {
    ok: `Saved ${saved} players and ${input.games.length} final score${input.games.length === 1 ? "" : "s"} from Fox Sports.${
      sw?.is_final ? ` Week ${week} is already final: click Re-finalize to apply them.` : ` Check the sheets, then finalize week ${week}.`
    }`,
  };
}

// ---------------------------------------------------------------------------
// Bulk schedule paste (Admin -> Games). Parsed on the server both times; Save adds
// only games that aren't there yet and refuses if any line has an error.

export type SchedulePreview = {
  error?: string;
  rows: { line: number; week: number; away: string; home: string; kickoff: string; exists: boolean }[];
  errors: string[];
  warnings: string[];
  newCount: number;
};

async function checkSchedule(season: number, text: string) {
  const supabase = await createClient();
  const [{ data: teams, error: e1 }, { data: games, error: e2 }] = await Promise.all([
    supabase.from("ufl_teams").select("id, name, abbrev").eq("season", season),
    supabase.from("ufl_games").select("week, home_team_id, away_team_id").eq("season", season),
  ]);
  if (e1 || e2) throw new Error((e1 ?? e2)!.message);
  const abbr = new Map((teams ?? []).map((t) => [t.id, t.abbrev]));
  const parsed = parseSchedule(text, season, teams ?? []);
  const key = (w: number, h: number, a: number) => `${w}:${h}:${a}`;
  const existing = new Set((games ?? []).map((g) => key(g.week, g.home_team_id, g.away_team_id)));
  const busy = new Set((games ?? []).flatMap((g) => [`${g.week}:${g.home_team_id}`, `${g.week}:${g.away_team_id}`]));
  const warnings = [...parsed.warnings];
  const rows = parsed.games.map((g) => {
    const exists = existing.has(key(g.week, g.homeId, g.awayId));
    if (!exists)
      for (const id of [g.awayId, g.homeId])
        if (busy.has(`${g.week}:${id}`)) warnings.push(`Line ${g.line}: ${abbr.get(id)} already has a different week ${g.week} game saved.`);
    return { ...g, exists, iso: easternLocalToIso(g.kickoffLocal) };
  });
  return { teams: teams ?? [], abbr, rows, errors: parsed.errors, warnings };
}

export async function previewSchedule(season: number, text: string): Promise<SchedulePreview> {
  const empty = { rows: [], errors: [], warnings: [], newCount: 0 };
  const denied = await adminOrError();
  if (denied) return { ...empty, error: denied };
  const c = await checkSchedule(season, text);
  if (c.teams.length < 2) return { ...empty, error: `Add the ${season} UFL teams first (Players & teams tab).` };
  return {
    rows: c.rows.map((r) => ({
      line: r.line,
      week: r.week,
      away: c.abbr.get(r.awayId) ?? "?",
      home: c.abbr.get(r.homeId) ?? "?",
      kickoff: formatEastern(r.iso),
      exists: r.exists,
    })),
    errors: c.errors,
    warnings: c.warnings,
    newCount: c.rows.filter((r) => !r.exists).length,
  };
}

export async function saveSchedule(season: number, text: string): Promise<ActionResult> {
  const denied = await adminOrError();
  if (denied) return { error: denied };
  const c = await checkSchedule(season, text);
  if (c.errors.length) return { error: `Fix ${c.errors.length} line${c.errors.length === 1 ? "" : "s"} first (nothing was saved).` };
  const add = c.rows.filter((r) => !r.exists);
  if (!add.length) return { error: "Nothing new to add: every game is already saved." };
  const supabase = await createClient();
  const { error } = await supabase.from("ufl_games").insert(
    add.map((r) => ({ season, week: r.week, home_team_id: r.homeId, away_team_id: r.awayId, kickoff_at: r.iso })),
  );
  if (error) return { error: error.message };
  revalidatePath("/admin/games");
  const skipped = c.rows.length - add.length;
  return { ok: `Added ${add.length} game${add.length === 1 ? "" : "s"} for ${season}${skipped ? ` (${skipped} already saved, skipped)` : ""}.` };
}
