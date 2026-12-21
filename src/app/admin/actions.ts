"use server";

// Admin-only tools for the real-world UFL data (teams + players).
// The database also enforces admin-only writes (RLS "admin write" policies).
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import type { ActionResult } from "@/components/action-form";
import { gameLines, parseRanking, rankFromLastSeason, type GameLineRow, type RankPlayer } from "@/lib/draft-ranks";
import { foxHtml } from "@/lib/fox-fetch";
import { foxBoxScoreUrl, foxScoresUrl, parseFoxBoxScore, parseFoxScores } from "@/lib/foxsports";
import { parseRoster, planRoster, type ExistingPlayer } from "@/lib/roster-import";


async function requireAdmin() {
  const profile = await getProfile();
  if (!profile?.is_admin) throw new Error("Admins only.");
}

export async function addTeam(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  try {
    await requireAdmin();
  } catch {
    return { error: "Admins only." };
  }
  const season = Number(fd.get("season"));
  const name = String(fd.get("name") ?? "").trim();
  const abbrev = String(fd.get("abbrev") ?? "").trim().toUpperCase();
  if (!season || name.length < 2 || !/^[A-Z]{2,4}$/.test(abbrev)) return { error: "Need a season, name, and 2–4 letter abbreviation." };

  const supabase = await createClient();
  const { data: team, error } = await supabase
    .from("ufl_teams")
    .insert({ season, name, abbrev })
    .select("id")
    .single();
  if (error) return { error: error.message };
  // Every team gets its DST unit automatically.
  const { error: e2 } = await supabase
    .from("players")
    .insert({ season, full_name: `${name} DST`, position: "DST", kind: "team_unit", ufl_team_id: team.id });
  if (e2) return { error: e2.message };
  revalidatePath("/admin");
  return { ok: `Added ${name} (${abbrev}) and its DST.` };
}

// ── Roster paste ─────────────────────────────────────────────────────────────
export type RosterPreview = {
  error?: string;
  problems: string[];
  add: string[];
  update: string[];
  release: string[];
  same: number;
};

async function rosterPlan(season: number, raw: string) {
  const supabase = await createClient();
  const [{ data: teams, error: e1 }, { data: players, error: e2 }] = await Promise.all([
    supabase.from("ufl_teams").select("id, abbrev").eq("season", season),
    supabase.from("players").select("id, full_name, position, ufl_team_id, status").eq("season", season).range(0, 4999),
  ]);
  if (e1 || e2) throw new Error((e1 ?? e2)!.message);
  if (!teams?.length) throw new Error(`No UFL teams exist for ${season} yet. Add them first.`);
  const { rows, problems } = parseRoster(raw, new Map(teams.map((t) => [t.abbrev.toUpperCase(), t.id])));
  const plan = planRoster((players ?? []) as ExistingPlayer[], rows);
  if (problems.length)
    problems.unshift(`Each line needs Name, POS, TEAM. POS is QB, RB, WR, TE or K; TEAM is ${teams.map((t) => t.abbrev).join(", ")}.`);
  return { supabase, plan, problems: [...problems, ...plan.problems], rows, abbr: new Map(teams.map((t) => [t.id, t.abbrev as string])) };
}

export async function previewRoster(season: number, raw: string): Promise<RosterPreview> {
  const empty = { problems: [], add: [], update: [], release: [], same: 0 };
  try {
    await requireAdmin();
    const { plan, problems, abbr } = await rosterPlan(season, raw);
    const t = (id: number | null) => (id === null ? "no team" : (abbr.get(id) ?? "?"));
    return {
      problems,
      add: plan.add.map((p) => `${p.full_name}, ${p.position}, ${t(p.ufl_team_id)}`),
      update: plan.update.map((p) => `${p.full_name}, ${p.position}: ${p.from === p.to ? "" : `${t(p.from)} → `}${t(p.to)}${p.wasReleased ? " (was released)" : ""}`),
      release: plan.release.map((p) => `${p.full_name}, ${p.position}, ${t(p.ufl_team_id)}`),
      same: plan.same,
    };
  } catch (e) {
    return { ...empty, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function saveRoster(season: number, raw: string, releaseMissing: boolean): Promise<ActionResult> {
  try {
    await requireAdmin();
    const { supabase, plan, problems } = await rosterPlan(season, raw);
    if (problems.length) return { error: "Fix the lines above first (nothing was saved)." };
    if (plan.add.length) {
      const { error } = await supabase
        .from("players")
        .insert(plan.add.map((p) => ({ season, full_name: p.full_name, position: p.position, ufl_team_id: p.ufl_team_id })));
      if (error) return { error: error.message };
    }
    const byTeam = new Map<number, number[]>();
    for (const p of plan.update) byTeam.set(p.to, [...(byTeam.get(p.to) ?? []), p.id]);
    for (const [team, ids] of byTeam) {
      const { error } = await supabase.from("players").update({ ufl_team_id: team, status: "active" }).in("id", ids);
      if (error) return { error: `Stopped partway: ${error.message}. Check again to see what's left.` };
    }
    const gone = releaseMissing ? plan.release.map((p) => p.id) : [];
    if (gone.length) {
      const { error } = await supabase.from("players").update({ status: "released" }).in("id", gone);
      if (error) return { error: `Stopped partway: ${error.message}. Check again to see what's left.` };
    }
    revalidatePath("/", "layout");
    return { ok: `${plan.add.length} added, ${plan.update.length} updated, ${gone.length} released, ${plan.same} unchanged.` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** One player: move him to a team, release him, or bring him back. */
export async function updatePlayer(playerId: number, teamId: number, released: boolean): Promise<ActionResult> {
  try {
    await requireAdmin();
  } catch {
    return { error: "Admins only." };
  }
  const supabase = await createClient();
  const [{ data: p }, { data: t }] = await Promise.all([
    supabase.from("players").select("season, position").eq("id", playerId).maybeSingle(),
    supabase.from("ufl_teams").select("season").eq("id", teamId).maybeSingle(),
  ]);
  if (!p || p.position === "DST") return { error: "That player can't be changed." };
  if (!t || t.season !== p.season) return { error: "Pick a team from the same season." };
  const { error } = await supabase.from("players").update({ ufl_team_id: teamId, status: released ? "released" : "active" }).eq("id", playerId);
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: "Saved." };
}

// ── Draft rankings ───────────────────────────────────────────────────────────
/** One week of a past season's Fox Sports box scores, as fantasy points per player. */
export async function lastSeasonWeek(season: number, week: number): Promise<{ rows: GameLineRow[]; error?: string }> {
  try {
    await requireAdmin();
    const links = parseFoxScores(await foxHtml(foxScoresUrl(week))).filter((l) => l.slug.endsWith(`-${season}`));
    // One page at a time, spaced out: Fox refuses a fast burst. A refused game is skipped.
    const rows: GameLineRow[] = [];
    let missed = 0;
    for (const l of links) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const box = parseFoxBoxScore(await foxHtml(foxBoxScoreUrl(l.path)));
        if (box.final) rows.push(...gameLines(box));
      } catch {
        missed++;
      }
    }
    return { rows, error: missed ? `${missed} of ${links.length} games couldn't be read.` : undefined };
  } catch (e) {
    return { rows: [], error: e instanceof Error ? e.message : String(e) };
  }
}

async function rankPool(season: number): Promise<RankPlayer[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("players")
    .select("id, full_name, position, ufl_team:ufl_teams!players_ufl_team_id_fkey(abbrev)")
    .eq("season", season)
    .neq("status", "released")
    .range(0, 4999)
    .returns<{ id: number; full_name: string; position: string; ufl_team: { abbrev: string } | null }[]>();
  if (error) throw new Error(error.message);
  return (data ?? []).map((p) => ({ id: p.id, full_name: p.full_name, position: p.position, team: p.ufl_team?.abbrev ?? null }));
}

/** Turns last season's lines into an editable ranking, best first. Saves nothing. */
export async function suggestRanking(season: number, rows: GameLineRow[]): Promise<{ text: string; ranked: number; unranked: number; error?: string }> {
  try {
    await requireAdmin();
    const pool = await rankPool(season);
    const byId = new Map(pool.map((p) => [p.id, p]));
    const ranked = rankFromLastSeason(pool, rows);
    const text = ranked
      .map((r) => {
        const p = byId.get(r.id)!;
        return `${p.full_name}, ${p.position}, ${p.team ?? "FA"}, ${r.ppg}/g in ${r.games}`;
      })
      .join("\n");
    return { text, ranked: ranked.length, unranked: pool.length - ranked.length };
  } catch (e) {
    return { text: "", ranked: 0, unranked: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function saveRanking(season: number, text: string): Promise<ActionResult> {
  try {
    await requireAdmin();
    const { ids, problems } = parseRanking(text, await rankPool(season));
    if (problems.length) return { error: `${problems.slice(0, 5).join(". ")}${problems.length > 5 ? `, and ${problems.length - 5} more` : ""}. Nothing was saved.` };
    if (!ids.length) return { error: "The list is empty." };
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("admin_set_draft_ranks", { p_season: season, p_players: ids });
    if (error) return { error: error.message };
    revalidatePath("/", "layout");
    return { ok: `Saved: ${data} players ranked for ${season}.` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function removeTestPlayers(): Promise<ActionResult> {
  try {
    await requireAdmin();
  } catch {
    return { error: "Admins only." };
  }
  const supabase = await createClient();
  const { error, count } = await supabase.from("players").delete({ count: "exact" }).eq("is_test", true);
  if (error) {
    if (/foreign key/i.test(error.message))
      return { error: "Some test players are on a league roster or in a draft. Delete those test leagues first." };
    return { error: error.message };
  }
  revalidatePath("/admin");
  return { ok: `Removed ${count ?? 0} test players.` };
}
