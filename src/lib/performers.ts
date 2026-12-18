import "server-only";
import { createClient } from "@/lib/supabase/server";
import { PLAYER_SELECT, type League, type Player } from "@/lib/league";
import { rosterAt, type Tx } from "@/lib/coach";

export type Performer = {
  playerId: number;
  name: string;
  position: string;
  abbrev: string;
  points: number;
  teamId: string | null; // fantasy team that had him that week (null = free agent)
  started: boolean;
};

/**
 * Every player's points for one week, best first, with the fantasy team that had him that
 * week (rosters rewound with rosterAt) and whether they started him. Sleeper "Game Center".
 */
export async function getTopPerformers(league: League, teamIds: string[], week: number, limit = 40): Promise<Performer[]> {
  const supabase = await createClient();
  const [pts, rs, tx, lu] = await Promise.all([
    supabase.rpc("league_player_week_points", { p_league: league.id }).eq("week", week).order("points", { ascending: false }).limit(limit),
    supabase.from("roster_spots").select("fantasy_team_id, player_id").eq("league_id", league.id),
    supabase.from("transactions").select("id, type, fantasy_team_id, player_id, details").eq("league_id", league.id),
    supabase.from("lineups").select("fantasy_team_id, player_id").eq("week", week).in("fantasy_team_id", teamIds.length ? teamIds : [""]),
  ]);
  const err = pts.error ?? rs.error ?? tx.error ?? lu.error;
  if (err) throw new Error(`Couldn't load top performers: ${err.message}`);
  const rows = (pts.data ?? []) as { player_id: number; points: number }[];
  if (rows.length === 0) return [];

  const current: Record<string, number[]> = Object.fromEntries(teamIds.map((t) => [t, []]));
  for (const r of rs.data ?? []) (current[r.fantasy_team_id] ??= []).push(r.player_id);
  const rosters = rosterAt(current, (tx.data ?? []) as Tx[], week);
  const ownerOf = new Map<number, string>();
  for (const [t, ids] of Object.entries(rosters)) for (const p of ids) ownerOf.set(p, t);
  const startedBy = new Map<number, string>();
  for (const l of lu.data ?? []) if (l.player_id) startedBy.set(l.player_id, l.fantasy_team_id);

  const { data: players, error: pe } = await supabase
    .from("players")
    .select(PLAYER_SELECT)
    .in("id", rows.map((r) => r.player_id))
    .returns<Player[]>();
  if (pe) throw new Error(pe.message);
  const byId = new Map((players ?? []).map((p) => [p.id, p]));

  return rows
    .map((r) => {
      const p = byId.get(r.player_id);
      const teamId = startedBy.get(r.player_id) ?? ownerOf.get(r.player_id) ?? null;
      return {
        playerId: r.player_id,
        name: p?.full_name ?? "?",
        position: p?.position ?? "?",
        abbrev: p?.ufl_team?.abbrev ?? "",
        points: Number(r.points),
        teamId,
        started: startedBy.has(r.player_id),
      };
    })
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
}
