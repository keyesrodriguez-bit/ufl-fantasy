import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague } from "@/lib/league";
import { getSeasonPoints, shortKickoff } from "@/lib/scoreboard";
import { rankPlayers } from "@/lib/rankings";
import { statLine } from "@/lib/stats";
import { weekContext } from "@/lib/week";
import { getWaiverWire } from "@/lib/waivers-server";
import { waiverUntil } from "@/lib/waivers";
import { getProjections } from "@/lib/model-server";
import { LeagueTabs } from "@/components/league-tabs";
import { BackLink, Card, H2, Loading, Page, PosBadge, StatusPill, btn, fmt } from "@/components/ui";

type Props = PageProps<"/leagues/[id]/players/[playerId]">;

export default function PlayerPage(props: Props) {
  return (
    <Page>
      <Suspense fallback={<Loading />}>
        <PlayerContent params={props.params} />
      </Suspense>
    </Page>
  );
}

type GameRow = {
  week: number;
  home_team_id: number;
  away_team_id: number;
  kickoff_at: string;
  is_final: boolean;
  home_score: number | null;
  away_score: number | null;
  home: { abbrev: string } | null;
  away: { abbrev: string } | null;
};

/** The player's next game that hasn't kicked off. */
function nextGame(games: GameRow[], team: number | null, fromWeek: number) {
  const now = Date.now();
  return games.find((g) => g.week >= fromWeek && (g.home_team_id === team || g.away_team_id === team) && new Date(g.kickoff_at).getTime() > now);
}

async function PlayerContent({ params }: Pick<Props, "params">) {
  const { id, playerId } = await params;
  const pid = Number(playerId);
  if (!Number.isInteger(pid)) notFound();
  const profile = await requireProfile(`/leagues/${id}/players/${pid}`);
  const data = await getLeague(id);
  if (!data) notFound();
  const { league, teams } = data;
  const myTeam = teams.find((t) => t.owner_id === profile.id);
  const supabase = await createClient();

  const { data: player, error } = await supabase
    .from("players")
    .select("id, full_name, position, season, status, is_test, ufl_team_id, ufl_team:ufl_teams!players_ufl_team_id_fkey(abbrev, name)")
    .eq("id", pid)
    .maybeSingle<{ id: number; full_name: string; position: string; season: number; status: string; is_test: boolean; ufl_team_id: number | null; ufl_team: { abbrev: string; name: string } | null }>();
  if (error) throw new Error(error.message);
  if (!player || player.season !== league.season) notFound();

  const [games, stats, weekPts, spot, pool, sw, seasonPts] = await Promise.all([
    supabase
      .from("ufl_games")
      .select(
        "week, home_team_id, away_team_id, kickoff_at, is_final, home_score, away_score, home:ufl_teams!ufl_games_home_team_id_fkey(abbrev), away:ufl_teams!ufl_games_away_team_id_fkey(abbrev)",
      )
      .eq("season", league.season)
      .order("kickoff_at")
      .returns<GameRow[]>(),
    supabase.from("player_week_stats").select("*").eq("player_id", pid).eq("season", league.season),
    supabase.rpc("league_player_week_points", { p_league: id }).eq("player_id", pid),
    supabase.from("roster_spots").select("fantasy_team_id, acquired_via").eq("league_id", id).eq("player_id", pid).maybeSingle(),
    supabase.from("players").select("id, position, full_name").eq("season", league.season).neq("status", "released"),
    supabase.from("stat_weeks").select("week, is_final").eq("season", league.season),
    getSeasonPoints(id),
  ]);
  const err = games.error ?? stats.error ?? weekPts.error ?? spot.error ?? pool.error ?? sw.error;
  if (err) throw new Error(`Couldn't load this player: ${err.message}`);

  const weeks = league.settings.weeks ?? 10;
  const { currentWeek } = weekContext(games.data ?? [], weeks, undefined);
  const ranks = rankPlayers(pool.data ?? [], seasonPts);
  const line = seasonPts[pid];
  const rank = ranks[pid];
  const ownerId = spot.data?.fantasy_team_id ?? null;
  const owner = teams.find((t) => t.id === ownerId);
  const finalWeeks = new Set((sw.data ?? []).filter((w) => w.is_final).map((w) => w.week));
  const ptsByWeek = new Map(((weekPts.data ?? []) as { week: number; points: number }[]).map((r) => [r.week, Number(r.points)]));
  const statsByWeek = new Map((stats.data ?? []).map((s) => [s.week as number, s]));
  const team = player.ufl_team_id;
  const gameFor = (w: number) => (games.data ?? []).find((g) => g.week === w && (g.home_team_id === team || g.away_team_id === team));
  const oppLabel = (g: GameRow) => (g.home_team_id === team ? `vs ${g.away?.abbrev ?? "?"}` : `@ ${g.home?.abbrev ?? "?"}`);
  const result = (g: GameRow) => {
    if (!g.is_final || g.home_score === null || g.away_score === null) return null;
    const us = g.home_team_id === team ? g.home_score : g.away_score;
    const them = g.home_team_id === team ? g.away_score : g.home_score;
    return `${us > them ? "W" : us < them ? "L" : "T"} ${us}–${them}`;
  };
  const next = nextGame(games.data ?? [], team, currentWeek);
  const isTest = player.is_test;
  // Model projection for his next game (all automatic: box scores, schedule, betting lines).
  const proj = next ? (await getProjections(league, next.week))[pid] : undefined;
  const waiver = !owner && league.draft_status === "done" ? (await getWaiverWire(id, myTeam?.id ?? null))[pid] : undefined;
  const pctChange = (m: number) => `${m >= 1 ? "+" : "−"}${Math.round(Math.abs(m - 1) * 100)}%`;

  return (
    <>
      <BackLink href={`/leagues/${id}/players?view=rankings`}>Players</BackLink>
      <LeagueTabs leagueId={id} active="players" myTeamId={myTeam?.id} drafted={league.draft_status === "done"} />

      <div className="mb-5 overflow-hidden rounded-card bg-ink text-white">
        <div className="flex items-start justify-between gap-3 px-4 pt-4 sm:px-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <PosBadge pos={player.position} label={rank?.label ?? player.position} />
              <span className="truncate text-sm text-ink-muted">{player.ufl_team?.name ?? "Free agent (no UFL team)"}</span>
            </div>
            <h1 className="mt-1.5 font-display text-3xl font-extrabold uppercase leading-tight tracking-[0.02em] sm:text-4xl">{player.full_name}</h1>
            <div className="mt-1 text-sm text-ink-muted">
              {owner ? (
                <>
                  On{" "}
                  <Link href={`/leagues/${id}/team/${owner.id}`} className="font-semibold text-white hover:underline">
                    {owner.name}
                  </Link>
                  {owner.id === myTeam?.id && " (you)"}
                </>
              ) : (
                <span className="font-semibold text-white">{waiver ? `On waivers until ${waiverUntil(waiver, new Date().getTime())}` : "Free agent"}</span>
              )}
              {isTest && " · test player"}
            </div>
          </div>
          {player.status !== "active" && <StatusPill tone="warn">{player.status}</StatusPill>}
        </div>
        <dl className="mt-4 grid grid-cols-4 border-t border-ink-line">
          {[
            { k: "PPG", v: line ? line.avg.toFixed(2) : "–" },
            { k: "Total", v: line ? line.total.toFixed(2) : "–" },
            { k: "Games", v: line ? String(line.games) : "0" },
            { k: "Overall", v: rank ? `#${rank.overall}` : "–" },
          ].map((s, i) => (
            <div key={s.k} className={`px-3.5 py-2 ${i > 0 ? "border-l border-ink-line" : ""}`}>
              <dt className="font-display text-xs font-semibold uppercase tracking-[0.08em] text-ink-muted">{s.k}</dt>
              <dd className="numeral text-xl">{s.v}</dd>
            </div>
          ))}
        </dl>
      </div>

      <Card className="mb-5">
        <H2>Next game</H2>
        {next ? (
          <p className="text-sm">
            Week {next.week}: <span className="font-semibold">{oppLabel(next)}</span> · {shortKickoff(next.kickoff_at)} ET
          </p>
        ) : (
          <p className="text-sm text-muted">No upcoming game on the schedule.</p>
        )}
        {next && proj && proj.opp !== null && (
          <div className="mt-3 rounded-md border border-line bg-ground px-3 py-2.5">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <div>
                <span className="font-display text-xs font-bold uppercase tracking-[0.08em] text-muted">Projection </span>
                <span className="numeral text-xl">{fmt(proj.mean)}</span>
              </div>
              <div className="text-sm">
                <span className="text-muted">Floor </span>
                <span className="font-semibold">{fmt(proj.floor)}</span>
                <span className="text-muted"> · Ceiling </span>
                <span className="font-semibold">{fmt(proj.ceiling)}</span>
              </div>
            </div>
            <p className="mt-1 text-xs text-muted">
              Floor–ceiling = projection ∓ 2 standard deviations (about 95% of outcomes).
              {proj.matchup !== 1 && ` Matchup ${pctChange(proj.matchup)}.`}
              {proj.environment !== 1 && ` Betting line ${pctChange(proj.environment)}.`}
              {proj.conditions && ` Forecast: ${proj.conditions}${proj.weather !== 1 ? ` (${pctChange(proj.weather)})` : ""}.`}
              {proj.starter === true && " Named this week's starting QB."}
              {proj.starter === false && " A teammate has been named the starting QB, so he's projected to sit."}
              {proj.starter === null && proj.pActive < 1 &&
                ` ${proj.games === 0 ? "Hasn't played yet" : "Missed his team's last game"}, so he's projected as ${Math.round(proj.pActive * 100)}% likely to play.`}
              {proj.games < 3 && proj.games > 0 && proj.starter !== false && " Few games so far, so it leans on the UFL average for his position."}
            </p>
          </div>
        )}
        {owner && owner.id !== myTeam?.id && myTeam && league.draft_status === "done" && (
          <div className="mt-3">
            <Link href={`/leagues/${id}/trades?to=${owner.id}&get=${pid}#propose`} className={btn}>
              Make a trade offer
            </Link>
          </div>
        )}
        {!owner && player.status !== "released" && league.draft_status === "done" && (
          <div className="mt-3">
            <Link href={myTeam ? `/leagues/${id}/team/${myTeam.id}?claim=${pid}` : `/leagues/${id}/players?q=${encodeURIComponent(player.full_name)}`} className={btn}>
              {waiver ? "Put in a waiver claim" : "Add to my team"}
            </Link>
          </div>
        )}
      </Card>

      <Card>
        <H2 aside={<span className="text-xs text-muted">This league&apos;s scoring</span>}>Game log</H2>
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th scope="col" className="py-1.5 pr-2 pl-4 font-medium sm:pl-5">Wk</th>
                <th scope="col" className="py-1.5 pr-2 font-medium">Game</th>
                <th scope="col" className="py-1.5 pr-2 font-medium">Stats</th>
                <th scope="col" className="py-1.5 pr-4 text-right font-medium sm:pr-5">Pts</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: weeks }, (_, i) => i + 1).map((w) => {
                const g = gameFor(w);
                const s = statsByWeek.get(w);
                const pts = ptsByWeek.get(w);
                const future = w > currentWeek || (w === currentWeek && !s);
                return (
                  <tr key={w} className={`border-t border-line-soft ${future ? "text-muted" : ""}`}>
                    <td className="numeral py-2 pr-2 pl-4 text-base sm:pl-5">{w}</td>
                    <td className="py-2 pr-2 whitespace-nowrap">
                      {g ? (
                        <>
                          <span className="font-semibold">{oppLabel(g)}</span>
                          {result(g) && <span className="ml-1.5 text-xs text-muted">{result(g)}</span>}
                        </>
                      ) : w > (league.settings.regular_season_weeks ?? 8) && !(games.data ?? []).some((x) => x.week === w) ? (
                        <span className="text-muted">Playoffs</span>
                      ) : (
                        <span className="text-muted">No game</span>
                      )}
                    </td>
                    <td className="py-2 pr-2 text-xs text-muted">{s ? statLine(player.position, s) : future ? "" : "–"}</td>
                    <td className="numeral py-2 pr-4 text-right text-base font-bold sm:pr-5">
                      {pts !== undefined ? fmt(pts) : "–"}
                      {pts !== undefined && !finalWeeks.has(w) && <span className="ml-1 text-[10px] font-normal text-muted">live</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
