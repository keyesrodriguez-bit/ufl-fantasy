import "server-only";
import { createClient } from "@/lib/supabase/server";

export type Position = "QB" | "RB" | "WR" | "TE" | "K" | "DST";
export const SLOTS = ["QB", "RB", "WR1", "WR2", "TE", "FLEX", "K", "DST"] as const;
export type Slot = (typeof SLOTS)[number];

export type League = {
  id: string;
  name: string;
  season: number;
  commissioner_id: string;
  invite_code: string;
  max_teams: number;
  draft_status: "not_started" | "in_progress" | "done";
  /** Seconds per pick; null = no clock. */
  draft_clock: number | null;
  draft_clock_from: string | null;
  draft_paused: boolean;
  settings: {
    /** Auto-subs per team per week: missing = 3, 0 = off (024). */
    auto_subs?: number;
    /** The sub can't kick off before the starter. */
    auto_sub_later_only?: boolean;
    weeks: number;
    regular_season_weeks: number;
    roster_size: number;
    position_max: Partial<Record<Position, number>>;
  };
};

export type Team = {
  id: string;
  name: string;
  owner_id: string | null;
  draft_slot: number | null;
  autopick: boolean;
  owner: { display_name: string } | null;
};

export type Player = {
  id: number;
  full_name: string;
  position: Position;
  is_test: boolean;
  status: string;
  ufl_team: { abbrev: string } | null;
};

export const PLAYER_SELECT = "id, full_name, position, is_test, status, ufl_team:ufl_teams!players_ufl_team_id_fkey(abbrev)";

export async function getLeague(id: string) {
  const supabase = await createClient();
  const { data: league, error } = await supabase
    .from("leagues")
    .select("id, name, season, commissioner_id, invite_code, max_teams, draft_status, draft_clock, draft_clock_from, draft_paused, settings")
    .eq("id", id)
    .maybeSingle<League>();
  if (error) throw new Error(`Couldn't load the league: ${error.message}`);
  if (!league) return null;

  const { data: teams, error: teamsError } = await supabase
    .from("fantasy_teams")
    .select("id, name, owner_id, draft_slot, autopick, owner:profiles!fantasy_teams_owner_id_fkey(display_name)")
    .eq("league_id", id)
    .order("draft_slot", { ascending: true, nullsFirst: false })
    .order("created_at")
    .returns<Team[]>();
  if (teamsError) throw new Error(`Couldn't load the teams: ${teamsError.message}`);

  return { league, teams: teams ?? [] };
}

/** Which teams can this user act for? Their own, plus unclaimed ones if commissioner. */
export function manageableTeamIds(league: League, teams: Team[], userId: string): string[] {
  const isCommish = league.commissioner_id === userId;
  return teams.filter((t) => t.owner_id === userId || (isCommish && t.owner_id === null)).map((t) => t.id);
}

export function teamOwnerLabel(t: Team): string {
  return t.owner?.display_name ?? "Unclaimed (commissioner runs it)";
}
