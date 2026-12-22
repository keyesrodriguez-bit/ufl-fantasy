import "server-only";
import { createClient } from "@/lib/supabase/server";
import { NO_MOVES, type MoveCounts } from "@/lib/moves";

/** Open claims and trade offers per team. Only pass teams the viewer runs (RLS hides the rest). */
export async function getMoveCounts(leagueId: string, teamIds: string[]): Promise<Record<string, MoveCounts>> {
  const counts: Record<string, MoveCounts> = Object.fromEntries(teamIds.map((t) => [t, { ...NO_MOVES }]));
  if (teamIds.length === 0) return counts;
  const supabase = await createClient();
  const [claims, offers] = await Promise.all([
    supabase.from("waiver_claims").select("fantasy_team_id").eq("league_id", leagueId).eq("status", "pending").in("fantasy_team_id", teamIds),
    supabase.from("trade_offers").select("from_team_id, to_team_id").eq("league_id", leagueId).eq("status", "pending"),
  ]);
  const err = claims.error ?? offers.error;
  if (err) throw new Error(`Couldn't load pending moves: ${err.message}`);
  for (const c of claims.data ?? []) if (counts[c.fantasy_team_id]) counts[c.fantasy_team_id].claims++;
  for (const o of offers.data ?? []) {
    if (counts[o.from_team_id]) counts[o.from_team_id].sent++;
    if (counts[o.to_team_id]) counts[o.to_team_id].received++;
  }
  return counts;
}
