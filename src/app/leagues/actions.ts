"use server";

// Every league change goes through a database function (RPC) that checks
// permissions and league rules. These actions just call them and translate
// the result for the UI.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/components/action-form";

function str(fd: FormData, key: string) {
  return String(fd.get(key) ?? "").trim();
}

function friendly(message: string): string {
  if (/JWT|not authenticated|signed in/i.test(message)) return "Your session expired. Sign in again.";
  return message;
}

export async function createLeague(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_league", {
    p_name: str(fd, "name"),
    p_season: Number(str(fd, "season")),
    p_max_teams: Number(str(fd, "max_teams")),
    p_team_name: str(fd, "team_name"),
  });
  if (error) return { error: friendly(error.message) };
  revalidatePath("/");
  redirect(`/leagues/${data}`);
}

export async function joinLeague(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("join_league", {
    p_code: str(fd, "code"),
    p_team_name: str(fd, "team_name"),
  });
  if (error) return { error: friendly(error.message) };
  revalidatePath("/");
  redirect(`/leagues/${data}`);
}

export async function addUnclaimedTeam(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const leagueId = str(fd, "league_id");
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_unclaimed_team", {
    p_league: leagueId,
    p_team_name: str(fd, "team_name"),
  });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`);
  return { ok: "Team added." };
}

export async function removeTeam(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const leagueId = str(fd, "league_id");
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_team", { p_team: str(fd, "team_id") });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`);
  return null;
}

export async function renameTeam(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const leagueId = str(fd, "league_id");
  const supabase = await createClient();
  const { error } = await supabase.rpc("rename_team", { p_team: str(fd, "team_id"), p_name: str(fd, "name") });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return { ok: "Saved." };
}

export async function startDraft(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const leagueId = str(fd, "league_id");
  const supabase = await createClient();
  const { error } = await supabase.rpc("start_draft", { p_league: leagueId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  redirect(`/leagues/${leagueId}/draft`);
}

/** Called from the draft room (client) with plain arguments. */
export async function makePick(leagueId: string, playerId: number): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("make_pick", { p_league: leagueId, p_player: playerId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return null;
}

export async function undoLastPick(leagueId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("undo_last_pick", { p_league: leagueId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return null;
}

/** Lineup editor (client) sends slot -> playerId (or null). */
export async function saveLineup(
  leagueId: string,
  teamId: string,
  week: number,
  slots: Record<string, number | null>,
): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_lineup", { p_team: teamId, p_week: week, p_slots: slots });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return { ok: `Lineup saved for week ${week} and every week after it.` };
}
