import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { WaiverWire } from "@/lib/waivers";

/** Players `teamId` can't add right now. A team's own drops aren't on waivers for that team. */
export async function getWaiverWire(leagueId: string, teamId: string | null): Promise<WaiverWire> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("league_waiver_wire", { p_league: leagueId, p_team: teamId });
  if (error) throw new Error(`Couldn't load waivers: ${error.message}`);
  return Object.fromEntries(
    ((data ?? []) as { player_id: number; clears_at: string; locked: boolean }[]).map((r) => [r.player_id, { clearsAt: r.clears_at, locked: r.locked }]),
  );
}
