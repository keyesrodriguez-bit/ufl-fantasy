import "server-only";
import { createClient } from "@/lib/supabase/server";
import { PLAYER_SELECT, type Player } from "@/lib/league";
import { buildFeed, feedPlayerIds, type ActivityEvent, type ActivityTx } from "@/lib/activity";

/** League activity, newest first, with the players it mentions. */
export async function getActivity(leagueId: string, limit?: number) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("transactions")
    .select("id, type, fantasy_team_id, player_id, details, created_at")
    .eq("league_id", leagueId)
    .order("id");
  if (error) throw new Error(`Couldn't load league activity: ${error.message}`);
  const all = buildFeed((data ?? []) as ActivityTx[]);
  const events: ActivityEvent[] = limit ? all.slice(0, limit) : all;
  const ids = feedPlayerIds(events);
  const { data: players, error: pe } = ids.length
    ? await supabase.from("players").select(PLAYER_SELECT).in("id", ids).returns<Player[]>()
    : { data: [] as Player[], error: null };
  if (pe) throw new Error(pe.message);
  return { events, total: all.length, players: Object.fromEntries((players ?? []).map((p) => [p.id, p])) as Record<number, Player> };
}
