import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { AutoSub, AutoSubState } from "@/lib/auto-subs";

/** Every team's auto-subs for a week, by fantasy team id (needs 024 SQL). */
export async function getAutoSubs(leagueId: string, week: number): Promise<Record<string, AutoSub[]>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("league_auto_subs", { p_league: leagueId, p_week: week });
  if (error) throw new Error(`Couldn't load auto-subs: ${error.message}`);
  const out: Record<string, AutoSub[]> = {};
  for (const r of (data ?? []) as { fantasy_team_id: string; starter_id: number; sub_id: number; state: AutoSubState }[]) {
    (out[r.fantasy_team_id] ??= []).push({ starterId: r.starter_id, subId: r.sub_id, state: r.state });
  }
  return out;
}
