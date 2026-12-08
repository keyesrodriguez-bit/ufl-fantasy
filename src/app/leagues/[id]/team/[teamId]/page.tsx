import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, manageableTeamIds, PLAYER_SELECT, teamOwnerLabel, type Player } from "@/lib/league";
import { BackLink, Card, H1, Loading, Page, WeekStepper } from "@/components/ui";
import { LeagueTabs } from "@/components/league-tabs";
import { weekContext } from "@/lib/week";
import { LineupEditor } from "./lineup-editor";
import { getSeasonPoints } from "@/lib/scoreboard";
import { rankPlayers } from "@/lib/rankings";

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
  const seasonPts = await getSeasonPoints(id);
  // Position ranks are league-wide, so rank against every player in the season.
  const { data: pool, error: poolErr } = await supabase
    .from("players")
    .select("id, position, full_name")
    .eq("season", league.season)
    .neq("status", "released");
  if (poolErr) throw new Error(poolErr.message);
  const ranks = rankPlayers(pool ?? [], seasonPts);

  const loadError = e1 ?? e2 ?? e3 ?? e4 ?? e5;
  if (loadError) throw new Error(`Couldn't load this team: ${loadError.message}`);
  const players = (roster ?? []).map((r) => r.player);
  // Past lineups can include players this team has since dropped or traded. Load them
  // (and their starter points for this week) so history doesn't show as an empty slot.
  const rosterIds = new Set(players.map((p) => p.id));
  const formerIds = (lineup ?? []).map((l) => l.player_id as number).filter((pid) => pid && !rosterIds.has(pid));
  const extraPoints: Record<number, number> = {};
  if (formerIds.length) {
    const [{ data: former, error: fe }, { data: ws, error: we }] = await Promise.all([
      supabase.from("players").select(`${PLAYER_SELECT}, ufl_team_id`).in("id", formerIds).returns<(Player & { ufl_team_id: number | null })[]>(),
      supabase.rpc("league_week_scores", { p_league: id, p_week: week }),
    ]);
    if (fe ?? we) throw new Error(`Couldn't load this team: ${(fe ?? we)!.message}`);
    players.push(...(former ?? []));
    for (const r of (ws ?? []) as { fantasy_team_id: string; player_id: number; points: number }[]) {
      if (r.fantasy_team_id === teamId && formerIds.includes(r.player_id)) extraPoints[r.player_id] = Number(r.points);
    }
  }
  const order: Record<string, number> = { QB: 0, RB: 1, WR: 2, TE: 3, K: 4, DST: 5 };
  players.sort((a, b) => order[a.position] - order[b.position] || a.full_name.localeCompare(b.full_name));
  const lockedIds = players
    .filter((p) => (p.ufl_team_id && lockedUflTeams.has(p.ufl_team_id)) || formerIds.includes(p.id))
    .map((p) => p.id);
  const slots = Object.fromEntries((lineup ?? []).map((l) => [l.slot, l.player_id as number]));
  // Kickoff time for each rostered player's real game this week (none = no game).
  const kickoffByUfl = new Map<number, string>();
  for (const g of games ?? []) {
    if (g.week !== week) continue;
    kickoffByUfl.set(g.home_team_id, g.kickoff_at);
    kickoffByUfl.set(g.away_team_id, g.kickoff_at);
  }
  const kickoffs: Record<number, string> = Object.fromEntries(
    players.filter((p) => p.ufl_team_id && kickoffByUfl.has(p.ufl_team_id)).map((p) => [p.id, kickoffByUfl.get(p.ufl_team_id!)!]),
  );

  const points: Record<number, number | null> = Object.fromEntries(
    ((pts ?? []) as { player_id: number; points: number; has_stats: boolean }[]).map((p) => [
      p.player_id,
      p.has_stats ? Number(p.points) : null,
    ]),
  );
  Object.assign(points, extraPoints);
  const myTeam = teams.find((t) => t.owner_id === profile.id);
  const canEdit = manageableTeamIds(league, teams, profile.id).includes(teamId) && league.draft_status === "done";
  const opponentId = matchup ? (matchup.home_team_id === teamId ? matchup.away_team_id : matchup.home_team_id) : null;
  const opponent = teams.find((t) => t.id === opponentId);

  const isMine = teamId === myTeam?.id;
  return (
    <>
      {!isMine && <BackLink href={`/leagues/${id}`}>{league.name}</BackLink>}
      <H1 sub={teamOwnerLabel(team)}>{team.name}</H1>
      <LeagueTabs
        leagueId={id}
        active={isMine ? "team" : "overview"}
        myTeamId={myTeam?.id}
        drafted={league.draft_status === "done"}
      />

      <WeekStepper
        week={week}
        weeks={weeks}
        current={currentWeek}
        hrefFor={(w) => `/leagues/${id}/team/${teamId}?week=${w}`}
      />

      <div className="mb-4 flex min-h-12 items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-2.5 text-sm">
        <span className="text-muted">
          {opponent ? (
            <>
              {matchup?.is_playoff ? "Playoffs · " : ""}vs <span className="font-semibold text-ink">{opponent.name}</span>
            </>
          ) : week > (league.settings.regular_season_weeks ?? 8) ? (
            "Playoffs (matchups set after week 8)"
          ) : league.draft_status === "done" ? (
            "Bye week"
          ) : (
            "Schedule is made when the draft finishes"
          )}
        </span>
        {opponent && (
          <Link href={`/leagues/${id}/matchups?week=${week}`} className="shrink-0 font-semibold text-brand hover:underline">
            Head to head
          </Link>
        )}
      </div>

      {league.draft_status !== "done" ? (
        <Card>
          <p className="text-sm text-muted">Lineups open once the draft is complete.</p>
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
          formerIds={formerIds}
          seasonAvg={Object.fromEntries(Object.entries(seasonPts).map(([k, v]) => [k, v.avg]))}
          posRanks={Object.fromEntries(Object.entries(ranks).map(([k, v]) => [k, v.label]))}
          kickoffs={kickoffs}
          weekFinal={!!sw?.is_final}
        />
      )}
    </>
  );
}
