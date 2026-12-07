import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, manageableTeamIds, PLAYER_SELECT, teamOwnerLabel, type Player } from "@/lib/league";
import { BackLink, Card, H1, Loading, Page } from "@/components/ui";
import { LeagueTabs } from "@/components/league-tabs";
import { weekContext } from "@/lib/week";
import { LineupEditor } from "./lineup-editor";

type Props = PageProps<"/leagues/[id]/team/[teamId]">;

export default function TeamPage(props: Props) {
  return (
    <Page>
      <Suspense fallback={<Loading />}>
        <TeamContent params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </Page>
  );
}

async function TeamContent({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const { id, teamId } = await params;
  const sp = await searchParams;
  const profile = await requireProfile(`/leagues/${id}/team/${teamId}`);
  const data = await getLeague(id);
  if (!data) notFound();
  const { league, teams } = data;
  const team = teams.find((t) => t.id === teamId);
  if (!team) notFound();

  const supabase = await createClient();
  const weeks = league.settings.weeks ?? 10;

  // Games tell us the current week and which players are locked.
  const { data: games, error: gamesError } = await supabase
    .from("ufl_games")
    .select("week, home_team_id, away_team_id, kickoff_at")
    .eq("season", league.season);
  if (gamesError) throw new Error(`Couldn't load the UFL schedule: ${gamesError.message}`);
  const { currentWeek, week, lockedUflTeams } = weekContext(games ?? [], weeks, sp.week);

  const [{ data: roster, error: e1 }, { data: lineup, error: e2 }, { data: matchup, error: e3 }, { data: pts, error: e4 }, { data: sw, error: e5 }] = await Promise.all([
    supabase
      .from("roster_spots")
      .select(`player:players!roster_spots_player_id_fkey(${PLAYER_SELECT}, ufl_team_id)`)
      .eq("fantasy_team_id", teamId)
      .returns<{ player: Player & { ufl_team_id: number | null } }[]>(),
    supabase.from("lineups").select("slot, player_id").eq("fantasy_team_id", teamId).eq("week", week),
    supabase
      .from("matchups")
      .select("home_team_id, away_team_id, is_playoff")
      .eq("league_id", id)
      .eq("week", week)
      .or(`home_team_id.eq.${teamId},away_team_id.eq.${teamId}`)
      .maybeSingle(),
    supabase.rpc("team_week_points", { p_team: teamId, p_week: week }),
    supabase.from("stat_weeks").select("is_final").eq("season", league.season).eq("week", week).maybeSingle(),
  ]);

  const loadError = e1 ?? e2 ?? e3 ?? e4 ?? e5;
  if (loadError) throw new Error(`Couldn't load this team: ${loadError.message}`);
  const players = (roster ?? []).map((r) => r.player);
  const order: Record<string, number> = { QB: 0, RB: 1, WR: 2, TE: 3, K: 4, DST: 5 };
  players.sort((a, b) => order[a.position] - order[b.position] || a.full_name.localeCompare(b.full_name));
  const lockedIds = players.filter((p) => p.ufl_team_id && lockedUflTeams.has(p.ufl_team_id)).map((p) => p.id);
  const slots = Object.fromEntries((lineup ?? []).map((l) => [l.slot, l.player_id as number]));

  const points: Record<number, number | null> = Object.fromEntries(
    ((pts ?? []) as { player_id: number; points: number; has_stats: boolean }[]).map((p) => [
      p.player_id,
      p.has_stats ? Number(p.points) : null,
    ]),
  );
  const myTeam = teams.find((t) => t.owner_id === profile.id);
  const canEdit = manageableTeamIds(league, teams, profile.id).includes(teamId) && league.draft_status === "done";
  const opponentId = matchup ? (matchup.home_team_id === teamId ? matchup.away_team_id : matchup.home_team_id) : null;
  const opponent = teams.find((t) => t.id === opponentId);

  return (
    <>
      <BackLink href={`/leagues/${id}`}>{league.name}</BackLink>
      <H1 sub={teamOwnerLabel(team)}>{team.name}</H1>
      <LeagueTabs
        leagueId={id}
        active={teamId === myTeam?.id ? "team" : "overview"}
        myTeamId={myTeam?.id}
        drafted={league.draft_status === "done"}
      />

      {/* Week picker */}
      <div className="mb-4 flex gap-1 overflow-x-auto pb-1">
        {Array.from({ length: weeks }, (_, i) => i + 1).map((w) => (
          <Link
            key={w}
            href={`/leagues/${id}/team/${teamId}?week=${w}`}
            className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-semibold ${
              w === week ? "bg-zinc-900 text-white" : "bg-white text-zinc-700 ring-1 ring-zinc-200"
            }`}
          >
            Wk {w}
          </Link>
        ))}
      </div>

      <Card className="mb-4">
        <div className="text-sm text-zinc-600">
          Week {week}
          {week === currentWeek && " (current)"} ·{" "}
          {opponent ? (
            <>
              vs <span className="font-semibold text-zinc-900">{opponent.name}</span>
            </>
          ) : week > (league.settings.regular_season_weeks ?? 8) ? (
            "Playoffs (matchups set after week 8)"
          ) : league.draft_status === "done" ? (
            "Bye week"
          ) : (
            "Schedule is made when the draft finishes"
          )}
        </div>
      </Card>

      {league.draft_status !== "done" ? (
        <Card>
          <p className="text-sm text-zinc-600">Lineups open once the draft is complete.</p>
        </Card>
      ) : (
        <LineupEditor
          key={`${teamId}-${week}`}
          leagueId={id}
          teamId={teamId}
          week={week}
          players={players}
          initialSlots={slots}
          lockedIds={lockedIds}
          canEdit={canEdit}
          points={points}
          weekFinal={!!sw?.is_final}
        />
      )}
    </>
  );
}
