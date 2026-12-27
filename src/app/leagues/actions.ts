"use server";

// Every league change goes through a database function (RPC) that checks
// permissions and league rules. These actions just call them and translate
// the result for the UI.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { sendDuePushesQuietly } from "@/lib/push";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/components/action-form";

function str(fd: FormData, key: string) {
  return String(fd.get(key) ?? "").trim();
}

/** Send any notifications this action made due (trade offers, on the clock…) after the response. */
function notifyLater() {
  after(sendDuePushesQuietly);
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
  const clock = Number(str(fd, "clock"));
  const { error: clockError } = await supabase.rpc("set_draft_clock", { p_league: leagueId, p_seconds: clock || null });
  if (clockError) return { error: friendly(clockError.message) };
  const { error } = await supabase.rpc("start_draft", { p_league: leagueId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  notifyLater();
  redirect(`/leagues/${leagueId}/draft`);
}

/** Called from the draft room (client) with plain arguments. */
export async function makePick(leagueId: string, playerId: number, overallPick: number): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("make_pick", { p_league: leagueId, p_player: playerId, p_pick: overallPick });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  notifyLater();
  return null;
}

/** Draft room heartbeat: makes the pick if the clock ran out or the team is on autopick. */
export async function draftTick(leagueId: string): Promise<void> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("draft_tick", { p_league: leagueId });
  if (error) return; // the next heartbeat tries again
  if (data) {
    revalidatePath(`/leagues/${leagueId}`, "layout");
    notifyLater();
  }
}

export async function setDraftQueue(teamId: string, playerIds: number[]): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_draft_queue", { p_team: teamId, p_players: playerIds });
  return error ? { error: friendly(error.message) } : null;
}

export async function setAutopick(leagueId: string, teamId: string, on: boolean): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_autopick", { p_team: teamId, p_on: on });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return null;
}

export async function setDraftClock(leagueId: string, seconds: number | null): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_draft_clock", { p_league: leagueId, p_seconds: seconds });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return null;
}

export async function setDraftPaused(leagueId: string, on: boolean): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_draft_paused", { p_league: leagueId, p_on: on });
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

/** Pair a starter with a bench player for one week; subId null removes the pair. */
export async function setAutoSub(leagueId: string, teamId: string, week: number, starterId: number, subId: number | null): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_auto_sub", { p_team: teamId, p_week: week, p_starter: starterId, p_sub: subId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return { ok: subId === null ? "Auto-sub removed." : `Auto-sub set for week ${week}.` };
}

export async function setAutoSubRules(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const leagueId = String(fd.get("league_id"));
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_auto_sub_rules", {
    p_league: leagueId,
    p_max: Number(fd.get("max")),
    p_later_only: fd.get("later_only") === "on",
  });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return { ok: "Auto-sub settings saved." };
}

// ---------------- Phase 3: roster moves ----------------

export async function dropPlayer(leagueId: string, teamId: string, playerId: number): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("drop_player", { p_team: teamId, p_player: playerId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return { ok: "Dropped. Other teams can claim him for the next 24 hours." };
}

export async function submitClaim(leagueId: string, teamId: string, addId: number, dropId: number | null): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_claim", {
    p_team: teamId,
    p_add: addId,
    p_drop: dropId,
  });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return { ok: "Claim submitted." };
}

/** Free agents join the team right away (no claim). */
export async function addFreeAgent(leagueId: string, teamId: string, addId: number, dropId: number | null): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_free_agent", { p_team: teamId, p_add: addId, p_drop: dropId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  notifyLater();
  return { ok: "Added." };
}

export async function cancelClaim(leagueId: string, claimId: number): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_claim", { p_claim: claimId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return null;
}

export async function moveClaim(leagueId: string, claimId: number, dir: -1 | 1): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("move_claim", { p_claim: claimId, p_dir: dir });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return null;
}

export async function runWaiversNow(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const leagueId = str(fd, "league_id");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("process_waivers", { p_league: leagueId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  notifyLater();
  return { ok: `Waivers processed: ${data} claim${data === 1 ? "" : "s"} awarded.` };
}

export async function commishTrade(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const leagueId = str(fd, "league_id");
  const ids = (key: string) => fd.getAll(key).map((v) => Number(v)).filter(Boolean);
  const supabase = await createClient();
  const { error } = await supabase.rpc("commish_trade", {
    p_league: leagueId,
    p_team_a: str(fd, "team_a"),
    p_players_a: ids("players_a"),
    p_team_b: str(fd, "team_b"),
    p_players_b: ids("players_b"),
  });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return { ok: "Trade done. Moved players were taken out of upcoming lineups, so both teams should check theirs." };
}

// ---------------- Member trades (015) ----------------

export async function proposeTrade(
  leagueId: string,
  fromTeam: string,
  toTeam: string,
  give: number[],
  get: number[],
  message: string,
): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("propose_trade", {
    p_from: fromTeam,
    p_to: toTeam,
    p_give: give,
    p_get: get,
    p_message: message,
  });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  notifyLater();
  return { ok: "Offer sent. They'll see it on their Trades page." };
}

export async function respondTrade(leagueId: string, offerId: number, accept: boolean): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("respond_trade", { p_offer: offerId, p_accept: accept });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  notifyLater();
  return {
    ok: accept
      ? "Trade done. Moved players were taken out of upcoming lineups, so both teams should check theirs."
      : "Offer rejected.",
  };
}

export async function cancelTrade(leagueId: string, offerId: number): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_trade", { p_offer: offerId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return { ok: "Offer withdrawn." };
}

export async function vetoTrade(leagueId: string, offerId: number): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("veto_trade", { p_offer: offerId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  notifyLater();
  return { ok: "Offer vetoed." };
}

export async function setTradeBlock(leagueId: string, teamId: string, playerId: number, on: boolean): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_trade_block", { p_team: teamId, p_player: playerId, p_on: on });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/leagues/${leagueId}`, "layout");
  return null;
}
