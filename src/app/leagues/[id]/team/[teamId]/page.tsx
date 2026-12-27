import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, manageableTeamIds, PLAYER_SELECT, SLOTS, teamOwnerLabel, type Player } from "@/lib/league";
import { BackLink, Card, H1, Loading, Page, WeekStepper, btnGhost } from "@/components/ui";
import { LeagueTabs } from "@/components/league-tabs";
import { TeamSwitcher } from "@/components/team-switcher";
import { weekContext } from "@/lib/week";
import { LineupEditor } from "./lineup-editor";
import { DropPicker, type PickerPlayer } from "./drop-picker";
import { getMoveCounts } from "@/lib/moves-server";
import { getWaiverWire } from "@/lib/waivers-server";
import { claimRuns } from "@/lib/waivers";
import { PendingMovesLink } from "@/components/pending-moves-link";
import { getSeasonPoints } from "@/lib/scoreboard";
import { rankPlayers } from "@/lib/rankings";
import { rosterAt, type Tx } from "@/lib/coach";
import { getProjections } from "@/lib/model-server";
import { autoSubRules } from "@/lib/auto-subs";
import { getAutoSubs } from "@/lib/auto-subs-server";
import { shortConditions } from "@/lib/roster-stats";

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
      .select("id, home_team_id, away_team_id, is_playoff")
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
  const current = (roster ?? []).map((r) => r.player);
  const currentIds = new Set(current.map((p) => p.id));
  // Show the roster as it was for this week: undo moves that took effect after it
  // (a player added in week 3 isn't on the week 1 bench; one dropped in week 3 is).
  const { data: txs, error: te } = await supabase
    .from("transactions")
    .select("id, type, fantasy_team_id, player_id, details")
    .eq("league_id", id);
  if (te) throw new Error(`Couldn't load this team: ${te.message}`);
  const atWeek = rosterAt({ [teamId]: [...currentIds] }, (txs ?? []) as Tx[], week)[teamId] ?? new Set<number>();
  const starterIds = (lineup ?? []).map((l) => l.player_id as number).filter(Boolean);
  const shownIds = new Set([...atWeek, ...starterIds]);
  const players = current.filter((p) => shownIds.has(p.id));
  // Players who were on the team that week but have since left: load them and their points.
  const formerIds = [...shownIds].filter((pid) => !currentIds.has(pid));
  const extraPoints: Record<number, number> = {};
  if (formerIds.length) {
    const [{ data: former, error: fe }, { data: wp, error: we }] = await Promise.all([
      supabase.from("players").select(`${PLAYER_SELECT}, ufl_team_id`).in("id", formerIds).returns<(Player & { ufl_team_id: number | null })[]>(),
      supabase.rpc("league_player_week_points", { p_league: id }).eq("week", week).in("player_id", formerIds),
    ]);
    if (fe ?? we) throw new Error(`Couldn't load this team: ${(fe ?? we)!.message}`);
    players.push(...(former ?? []));
    for (const r of (wp ?? []) as { player_id: number; points: number }[]) extraPoints[r.player_id] = Number(r.points);
  }
  const order: Record<string, number> = { QB: 0, RB: 1, WR: 2, TE: 3, K: 4, DST: 5 };
  players.sort((a, b) => order[a.position] - order[b.position] || a.full_name.localeCompare(b.full_name));
  const pairs = (await getAutoSubs(id, week))[teamId] ?? [];
  // Once either half of an auto-sub kicks off, both are locked.
  const pairLocked = new Set(
    pairs.filter((a) => players.some((p) => (p.id === a.starterId || p.id === a.subId) && p.ufl_team_id && lockedUflTeams.has(p.ufl_team_id))).flatMap((a) => [a.starterId, a.subId]),
  );
  const lockedIds = players
    .filter((p) => pairLocked.has(p.id) || (p.ufl_team_id && lockedUflTeams.has(p.ufl_team_id)) || formerIds.includes(p.id))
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
    players.filter((p) => p.status !== "released" && p.ufl_team_id && kickoffByUfl.has(p.ufl_team_id)).map((p) => [p.id, kickoffByUfl.get(p.ufl_team_id!)!]),
  );

  // Who each player's team faces this week ("vs STL" / "@ STL"), and what he scored the week before.
  const [{ data: uflTeams, error: ue }, { data: prev, error: pwe }] = await Promise.all([
    supabase.from("ufl_teams").select("id, abbrev").eq("season", league.season),
    supabase.rpc("league_player_week_points", { p_league: id }).eq("week", week - 1).in("player_id", players.map((p) => p.id)),
  ]);
  if (ue ?? pwe) throw new Error(`Couldn't load this team: ${(ue ?? pwe)!.message}`);
  const abbrev = new Map((uflTeams ?? []).map((t) => [t.id as number, t.abbrev as string]));
  const oppByUfl = new Map<number, string>();
  for (const g of games ?? []) {
    if (g.week !== week) continue;
    oppByUfl.set(g.home_team_id, `vs ${abbrev.get(g.away_team_id) ?? "?"}`);
    oppByUfl.set(g.away_team_id, `@ ${abbrev.get(g.home_team_id) ?? "?"}`);
  }
  const lastPoints: Record<number, number> = Object.fromEntries(
    ((prev ?? []) as { player_id: number; points: number }[]).map((r) => [r.player_id, Number(r.points)]),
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
  // Model projections only matter for weeks still to be played.
  const model = sw?.is_final || league.draft_status !== "done" ? {} : await getProjections(league, week);
  const playing = players.filter((p) => kickoffs[p.id]);
  const proj = Object.fromEntries(
    playing.filter((p) => model[p.id]).map((p) => [p.id, { mean: model[p.id].mean }]),
  );
  const matchups = Object.fromEntries(
    playing.map((p) => [
      p.id,
      { opp: oppByUfl.get(p.ufl_team_id!)!, weather: shortConditions(model[p.id]?.conditions ?? null), rank: model[p.id]?.oppRank ?? null },
    ]),
  );

  // Coming from "Add" or "Claim" on a free agent: show the whole team and ask who to drop.
  const claimId = Number(sp.claim);
  if (canEdit && Number.isInteger(claimId) && claimId > 0) {
    const [{ data: add, error: ae }, { data: taken, error: xe }, wire] = await Promise.all([
      supabase.from("players").select(PLAYER_SELECT).eq("id", claimId).eq("season", league.season).neq("status", "released").returns<Player[]>().maybeSingle(),
      supabase.from("roster_spots").select("player_id").eq("league_id", id).eq("player_id", claimId),
      getWaiverWire(id, teamId),
    ]);
    if (ae ?? xe) throw new Error(`Couldn't load that player: ${(ae ?? xe)!.message}`);
    const pick = (p: Player): PickerPlayer => ({
      id: p.id,
      name: p.full_name,
      position: p.position,
      meta: [p.status === "released" ? "Released" : (p.ufl_team?.abbrev ?? "FA"), ranks[p.id]?.label, model[p.id] && `Proj ${model[p.id].mean.toFixed(1)}`].filter(Boolean).join(" · "),
      ppg: seasonPts[p.id]?.avg ?? null,
      locked: !!wire[p.id]?.locked,
    });
    // The roster as it is now, which is what the claim will be checked against.
    const now = [...current].sort((a, b) => order[a.position] - order[b.position] || a.full_name.localeCompare(b.full_name));
    const starters = SLOTS.flatMap((s) => {
      const p = now.find((x) => x.id === slots[s]);
      return p ? [{ slot: s.replace(/\d/, ""), player: pick(p) }] : [];
    });
    const starting = new Set(starters.map((s) => s.player.id));
    return (
      <>
        <BackLink href={`/leagues/${id}/players?team=${teamId}`}>Players</BackLink>
        <H1 sub="Pick a player to drop from your team.">{team.name}</H1>
        <LeagueTabs leagueId={id} active="team" myTeamId={myTeam?.id} drafted />
        {!add || (taken ?? []).length > 0 ? (
          <Card>
            <p className="text-sm">{add ? `${add.full_name} is already on a roster, so you can't add him.` : "That player isn't available."}</p>
            <Link href={`/leagues/${id}/players?team=${teamId}`} className={`${btnGhost} mt-3`}>
              Back to free agents
            </Link>
          </Card>
        ) : (
          <DropPicker
            key={`${teamId}-${claimId}`}
            leagueId={id}
            teamId={teamId}
            add={pick(add)}
            claimRuns={wire[add.id] ? claimRuns(wire[add.id], new Date().getTime()) : null}
            starters={starters}
            bench={now.filter((p) => !starting.has(p.id)).map(pick)}
            limits={league.settings}
          />
        )}
      </>
    );
  }
  const added = canEdit ? current.find((p) => p.id === Number(sp.added)) : undefined;
  const moveCounts = canEdit ? (await getMoveCounts(id, [teamId]))[teamId] : null;

  return (
    <>
      {!isMine && <BackLink href={`/leagues/${id}`}>{league.name}</BackLink>}
      <H1
        sub={
          <>
            {teamOwnerLabel(team)}
            {!isMine && myTeam && league.draft_status === "done" && (
              <span className="mt-3 block">
                <Link href={`/leagues/${id}/trades?to=${teamId}#propose`} className={btnGhost}>
                  Propose a trade
                </Link>
              </span>
            )}
          </>
        }
      >
        {team.name}
      </H1>
      <LeagueTabs
        leagueId={id}
        active="team"
        myTeamId={myTeam?.id}
        drafted={league.draft_status === "done"}
      />

      {teams.length > 1 && (
        <TeamSwitcher
          leagueId={id}
          teamId={teamId}
          week={week}
          myTeamId={myTeam?.id}
          teams={teams.map((t) => ({ id: t.id, name: t.name, owner: teamOwnerLabel(t) }))}
        />
      )}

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
          <Link href={`/leagues/${id}/matchups?week=${week}${matchup ? `&m=${matchup.id}` : ""}`} className="shrink-0 font-semibold text-brand hover:underline">
            Head to head
          </Link>
        )}
      </div>

      {added && (
        <p role="status" className="mb-4 rounded-card border border-brand/50 bg-brand-soft px-4 py-3 text-sm font-medium text-brand">
          {added.full_name} is on your team.
        </p>
      )}

      {moveCounts && <PendingMovesLink leagueId={id} teamId={teamId} counts={moveCounts} />}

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
          canEdit={canEdit && !sw?.is_final}
          points={points}
          formerIds={formerIds}
          seasonAvg={Object.fromEntries(Object.entries(seasonPts).map(([k, v]) => [k, v.avg]))}
          posRanks={Object.fromEntries(Object.entries(ranks).map(([k, v]) => [k, v.label]))}
          kickoffs={kickoffs}
          weekFinal={!!sw?.is_final}
          weekHasGames={kickoffByUfl.size > 0}
          proj={proj}
          matchups={matchups}
          lastPoints={lastPoints}
          pairs={pairs}
          subRules={autoSubRules(league.settings)}
        />
      )}
    </>
  );
}
