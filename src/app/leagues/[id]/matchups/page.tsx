import { Suspense } from "react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague } from "@/lib/league";
import { getCurrentWeek, getWeekBoard, orient, shortKickoff, type LineupRow } from "@/lib/scoreboard";
import { projectTeam, winProbability } from "@/lib/projection";
import { getProjections } from "@/lib/model-server";
import { getGameWeather } from "@/lib/weather-server";
import { weatherLabel } from "@/lib/weather";
import { getTopPerformers } from "@/lib/performers";
import { TopPerformers } from "@/components/top-performers";
import { getCoach } from "@/lib/coach-server";
import { ShareRecapButton } from "@/components/share-recap";
import { LineupAlert } from "@/components/lineup-alert";
import { LeagueTabs } from "@/components/league-tabs";
import { AutoSubNotes } from "@/components/auto-sub-notes";
import { getAutoSubs } from "@/lib/auto-subs-server";
import { HeadToHead } from "@/components/head-to-head";
import { MatchupSwitcher } from "@/components/matchup-switcher";
import Link from "next/link";
import { Card, H2, Loading, Page, ScoreBug, StatusPill, UflTicker, WeekStepper, fmt } from "@/components/ui";

type Props = PageProps<"/leagues/[id]/matchups">;

export default function MatchupsPage(props: Props) {
  return (
    <Page>
      <Suspense fallback={<Loading />}>
        <MatchupsContent params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </Page>
  );
}

async function MatchupsContent({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const { id } = await params;
  const sp = await searchParams;
  const profile = await requireProfile(`/leagues/${id}/matchups`);
  const data = await getLeague(id);
  if (!data) notFound();
  const { league, teams } = data;
  const myTeam = teams.find((t) => t.owner_id === profile.id);

  const cur = await getCurrentWeek(id);
  const weeks = league.settings.weeks ?? 10;
  const req = Number(sp.week);
  const week = Number.isInteger(req) && req >= 1 && req <= weeks ? req : cur;

  const supabase = await createClient();
  const [board, { data: st, error: stErr }, performers, autoSubs] = await Promise.all([
    getWeekBoard(league, week),
    supabase.rpc("league_standings", { p_league: id }),
    getTopPerformers(league, teams.map((t) => t.id), week),
    getAutoSubs(id, week),
  ]);
  // Projection = points so far + the model's projection for starters still to play.
  const model = board.isFinal ? {} : await getProjections(league, week);
  // Game-day conditions for the ticker (games within the 16-day forecast range).
  const wx = board.isFinal
    ? {}
    : await getGameWeather(board.ticker.map((t) => ({ id: t.id, kickoff_at: t.kickoff_at, home: t.home, away: t.away, is_final: t.final })));
  const project = (rows: LineupRow[]) =>
    projectTeam(
      rows
        .filter((r) => r.player)
        .map((r) => ({ status: r.status, points: r.points, proj: model[r.player!.id] ?? null, hasGame: !!r.kickoff })),
    );
  if (stErr) throw new Error(stErr.message);
  const record = new Map(
    ((st ?? []) as { fantasy_team_id: string; wins: number; losses: number; ties: number }[]).map((s) => [
      s.fantasy_team_id,
      `${s.wins}-${s.losses}${s.ties ? `-${s.ties}` : ""}`,
    ]),
  );
  const teamName = (tid: string) => teams.find((t) => t.id === tid)?.name ?? "?";
  const coachWeek = board.isFinal ? (await getCoach(league, teams)).byWeek[week] : undefined;
  const coachStrip = (leftId: string, rightId: string) => {
    const l = coachWeek?.[leftId];
    const r = coachWeek?.[rightId];
    if (!l || !r) return null;
    const side = (c: typeof l, align: string) => (
      <div className={align}>
        <span className="font-display text-xs font-bold uppercase tracking-[0.08em] text-muted">Coach </span>
        <span className="numeral text-base">{c.rating !== null ? `${c.rating}%` : "–"}</span>
        <div className="text-xs text-muted">{c.left > 0 ? `${fmt(c.left)} left on bench` : "Best possible lineup"}</div>
      </div>
    );
    return (
      <div className="grid grid-cols-2 gap-3 rounded-card border border-line bg-surface px-4 py-2.5">
        {side(l, "")}
        {side(r, "text-right")}
      </div>
    );
  };
  const status = board.phase;
  const stageLabel = (isPlayoff: boolean) =>
    isPlayoff ? (week === 10 || teams.length < 6 ? "Championship" : "Semifinal") : "Regular season";

  // Viewer's matchup first.
  const sorted = [...board.matchups].sort(
    (a, b) =>
      Number(b.home_team_id === myTeam?.id || b.away_team_id === myTeam?.id) -
      Number(a.home_team_id === myTeam?.id || a.away_team_id === myTeam?.id),
  );
  const isMine = (m: (typeof sorted)[number]) => m.home_team_id === myTeam?.id || m.away_team_id === myTeam?.id;
  // The game shown in full: ?m= if it's this week's, else yours, else the first.
  const focus = sorted.find((m) => String(m.id) === sp.m) ?? sorted[0];
  const hrefFor = Object.fromEntries(sorted.map((m) => [String(m.id), `/leagues/${id}/matchups?week=${week}&m=${m.id}`]));
  const chips = sorted.map((m) => {
    const o = orient(m, myTeam?.id);
    return { id: String(m.id), label: `${teamName(o.leftId)} v ${teamName(o.rightId)}`, mine: isMine(m) };
  });

  /** Live projections and win chance for one game; undefined when there's nothing to project. */
  const outlook = (leftId: string, rightId: string) => {
    const lp = project(board.lineup(leftId));
    const rp = project(board.lineup(rightId));
    if (board.isFinal || !(lp.known || rp.known) || board.ticker.length === 0) return undefined;
    return { left: lp.projected, right: rp.projected, winPct: winProbability(lp, rp) };
  };

  const scoreBug = (m: (typeof sorted)[number], compact: boolean) => {
    const mine = isMine(m);
    const o = orient(m, myTeam?.id);
    const lead = o.leftPts - o.rightPts;
    const next = board.nextKickoff([o.leftId, o.rightId]);
    const out = outlook(o.leftId, o.rightId);
    return (
      <ScoreBug
        status={status}
        label={`Week ${week} · ${stageLabel(m.is_playoff)}`}
        compact={compact}
        left={{ name: teamName(o.leftId), sub: `${mine ? "You · " : ""}${record.get(o.leftId) ?? ""}`, points: o.leftPts, highlight: mine && lead > 0, proj: out?.left }}
        right={{ name: teamName(o.rightId), sub: record.get(o.rightId) ?? "", points: o.rightPts, proj: out?.right }}
        winPct={out?.winPct}
        stats={
          board.isFinal
            ? [
                {
                  label: "Result",
                  value: mine
                    ? lead > 0 ? "Won" : lead < 0 ? "Lost" : "Tied"
                    : lead === 0 ? "Tied" : `${teamName(lead > 0 ? o.leftId : o.rightId)} won`,
                  accent: mine && lead > 0,
                },
                { label: "Margin", value: fmt(Math.abs(lead)) },
              ]
            : [
                { label: mine ? "Lead" : "Margin", value: `${lead >= 0 ? "+" : ""}${fmt(lead)}`, accent: mine && lead > 0 },
                { label: "Left to play", value: `${board.leftToPlay(o.leftId)} vs ${board.leftToPlay(o.rightId)}` },
                { label: "Next kickoff", value: next ? shortKickoff(next).replace(/:00/, "") : "—" },
              ]
        }
      />
    );
  };

  return (
    <>
      <LeagueTabs leagueId={id} active="matchups" myTeamId={myTeam?.id} drafted={league.draft_status === "done"} />
      <WeekStepper week={week} weeks={weeks} current={cur} hrefFor={(w) => `/leagues/${id}/matchups?week=${w}`} />
      <UflTicker games={board.ticker.map((t) => ({ ...t, weather: weatherLabel(wx[t.id] ?? null) }))} />
      {myTeam && week === cur && (
        <LineupAlert leagueId={id} teamId={myTeam.id} week={week} rows={board.lineup(myTeam.id)} weekHasGames={board.ticker.length > 0} isFinal={board.isFinal} />
      )}
      {board.isFinal && sorted.length > 0 && (
        <div className="mb-4">
          <ShareRecapButton leagueId={id} week={week} leagueName={league.name} />
        </div>
      )}

      {sorted.length === 0 && (
        <Card>
          <p className="text-sm text-muted">
            {week > (league.settings.regular_season_weeks ?? 8)
              ? "Playoff matchups are set once the regular season is finalized."
              : "No matchups this week."}
          </p>
        </Card>
      )}

      {focus && (() => {
        const mine = isMine(focus);
        const o = orient(focus, myTeam?.id);
        const out = outlook(o.leftId, o.rightId);
        return (
          <MatchupSwitcher chips={chips} activeId={String(focus.id)} hrefFor={hrefFor}>
            <section aria-label={`${teamName(o.leftId)} vs ${teamName(o.rightId)}`} className="space-y-3">
              {scoreBug(focus, false)}
              {coachStrip(o.leftId, o.rightId)}
              <HeadToHead
                left={board.lineup(o.leftId)}
                right={board.lineup(o.rightId)}
                leftLabel={mine ? "Your lineup" : teamName(o.leftId)}
                rightLabel={mine ? "Theirs" : teamName(o.rightId)}
                leagueId={id}
                proj={model}
                totals={{ left: { points: o.leftPts, proj: out?.left }, right: { points: o.rightPts, proj: out?.right } }}
              />
              <AutoSubNotes
                sides={[
                  { label: mine ? "Your team" : teamName(o.leftId), pairs: autoSubs[o.leftId] ?? [] },
                  { label: teamName(o.rightId), pairs: autoSubs[o.rightId] ?? [] },
                ]}
              />
            </section>
          </MatchupSwitcher>
        );
      })()}

      {sorted.length > 1 && (
        <div className="mt-6 space-y-3">
          <H2>Around the league</H2>
          {sorted
            .filter((m) => m.id !== focus?.id)
            .map((m) => (
              <Link key={m.id} href={hrefFor[String(m.id)]} scroll={false} className="block">
                {scoreBug(m, true)}
                <span className="mt-1.5 flex items-center justify-center text-xs font-semibold text-brand">
                  See player by player
                </span>
              </Link>
            ))}
        </div>
      )}

      {!board.isFinal && sorted.length > 0 && (
        <p className="mt-5 flex flex-wrap items-center gap-2 text-xs text-muted">
          <StatusPill tone={status === "live" ? "live" : "muted"}>{status === "upcoming" ? "Not started" : "Provisional"}</StatusPill>
          Box scores come in automatically a few hours after each game, and scores lock in when the week is finalized. Projections = points so far
          plus the model&apos;s projection for each starter with no box score yet (recent games, matchup, betting line, game-day
          wind and rain, and whether he played last week); win chance comes from those.
        </p>
      )}

      {performers.length > 0 && (
        <TopPerformers
          leagueId={id}
          week={week}
          performers={performers}
          names={Object.fromEntries(teams.map((t) => [t.id, t.name]))}
          myTeamId={myTeam?.id}
          isFinal={board.isFinal}
        />
      )}
    </>
  );
}
