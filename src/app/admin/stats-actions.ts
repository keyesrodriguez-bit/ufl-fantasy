"use server";

// Admin: UFL games, box-score entry, and finalizing weeks.
// The database enforces admin-only writes (RLS + is_admin() checks in RPCs).
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { easternLocalToIso } from "@/lib/time";
import type { ActionResult } from "@/components/action-form";
import { STAT_FIELDS } from "@/lib/stats";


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
