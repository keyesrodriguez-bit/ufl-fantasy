import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, manageableTeamIds, teamOwnerLabel } from "@/lib/league";
import { getCurrentWeek, getWeekBoard, orient } from "@/lib/scoreboard";
import { getCoach } from "@/lib/coach-server";
import { ShareRecapButton } from "@/components/share-recap";
import { LineupAlert } from "@/components/lineup-alert";
import { LeagueInsights, type ManagerView, type PowerView } from "@/components/league-insights";
import { allPlay, managerStats, pct, powerRankings, recText, type Rec } from "@/lib/power";
import { getActivity } from "@/lib/activity-server";
import { ActivityFeed } from "@/components/activity-feed";
import { CLOCK_CHOICES } from "@/lib/draft-clock";
import { ActionForm } from "@/components/action-form";
import { autoSubRules } from "@/lib/auto-subs";
import { LeagueTabs } from "@/components/league-tabs";
import { PendingMovesLink } from "@/components/pending-moves-link";
import { getMoveCounts } from "@/lib/moves-server";
import { Card, H1, H2, Loading, Page, StatusPill, btn, btnDanger, btnGhost, fmt, input, label } from "@/components/ui";
import { addUnclaimedTeam, removeTeam, renameTeam, setAutoSubRules, startDraft } from "../actions";

export default function LeaguePage(props: PageProps<"/leagues/[id]">) {
  return (
    <Page>
      <Suspense fallback={<Loading />}>
        <LeagueContent params={props.params} />
      </Suspense>
    </Page>
  );
}

async function LeagueContent({ params }: { params: PageProps<"/leagues/[id]">["params"] }) {
  const { id } = await params;
  const profile = await requireProfile(`/leagues/${id}`);
  const data = await getLeague(id);
  if (!data) notFound();
  const { league, teams } = data;

  const isCommish = league.commissioner_id === profile.id;
  const mine = manageableTeamIds(league, teams, profile.id);
  const myTeam = teams.find((t) => t.owner_id === profile.id);
  const teamName = (tid: string) => teams.find((t) => t.id === tid)?.name ?? "?";
  const inSeason = league.draft_status === "done";

  type M = { week: number; home_team_id: string; away_team_id: string; home_points: number | null; away_points: number | null; is_playoff: boolean };
  let all: M[] = [];
  let standings: { fantasy_team_id: string; wins: number; losses: number; ties: number; points_for: number; points_against: number; rank: number }[] = [];
  let finalWeeks = new Set<number>();
  let thisWeek: Awaited<ReturnType<typeof getWeekBoard>> | null = null;
  let coach: Awaited<ReturnType<typeof getCoach>> | null = null;
  if (inSeason) {
    const supabase = await createClient();
    const [{ data: m, error }, { data: st, error: e2 }, { data: sw, error: e3 }, cur] = await Promise.all([
      supabase
        .from("matchups")
        .select("week, home_team_id, away_team_id, home_points, away_points, is_playoff")
        .eq("league_id", id)
        .order("week")
        .order("id"),
      supabase.rpc("league_standings", { p_league: id }),
      supabase.from("stat_weeks").select("week").eq("season", league.season).eq("is_final", true),
      getCurrentWeek(id),
    ]);
    const err = error ?? e2 ?? e3;
    if (err) throw new Error(`Couldn't load the schedule: ${err.message}`);
    all = (m ?? []) as M[];
    standings = (st ?? []) as typeof standings;
    finalWeeks = new Set((sw ?? []).map((w) => w.week));
    thisWeek = await getWeekBoard(league, cur);
    if (finalWeeks.size > 0) coach = await getCoach(league, teams);
  }
  const matchups = all.filter((m) => !m.is_playoff);
  const playoffs = all.filter((m) => m.is_playoff);
  const weeks = [...new Set(matchups.map((m) => m.week))];
  const anyFinal = finalWeeks.size > 0;
  const cut = teams.length >= 6 ? 4 : 2;
  // Champion: 6–8 teams = week-10 final winner; 4–5 teams = higher combined weeks 9+10.
  let champion: string | null = null;
  if (finalWeeks.has(10) && playoffs.length) {
    const w10 = playoffs.filter((m) => m.week === 10);
    if (teams.length >= 6 && w10[0]) {
      const f = w10[0];
      champion = Number(f.away_points) > Number(f.home_points) ? f.away_team_id : f.home_team_id;
    } else if (w10[0]) {
      const pair = playoffs.filter((m) => m.home_team_id === w10[0].home_team_id);
      const h = pair.reduce((s, m) => s + Number(m.home_points ?? 0), 0);
      const a = pair.reduce((s, m) => s + Number(m.away_points ?? 0), 0);
      champion = a > h ? w10[0].away_team_id : w10[0].home_team_id;
    }
  }
  const otherTeamsIRun = mine.filter((tid) => tid !== myTeam?.id);

  // Power rankings + manager stats (finalized weeks only).
  let power: PowerView[] = [];
  let managers: ManagerView[] = [];
  if (coach && anyFinal) {
    const weekScores: Record<number, Record<string, number>> = {};
    for (const m of matchups) {
      if (!finalWeeks.has(m.week) || m.home_points === null || m.away_points === null) continue;
      (weekScores[m.week] ??= {})[m.home_team_id] = Number(m.home_points);
      weekScores[m.week][m.away_team_id] = Number(m.away_points);
    }
    const ap = allPlay(weekScores);
    const record: Record<string, Rec> = Object.fromEntries(standings.map((s) => [s.fantasy_team_id, { w: s.wins, l: s.losses, t: s.ties }]));
    const pf = Object.fromEntries(standings.map((s) => [s.fantasy_team_id, Number(s.points_for)]));
    const standing = Object.fromEntries(standings.map((s) => [s.fantasy_team_id, s.rank]));
    power = powerRankings({ record, pointsFor: pf, allPlay: ap }).map((r) => ({
      teamId: r.teamId,
      rank: r.rank,
      score: r.score,
      record: recText(r.record),
      allPlay: recText(r.allPlay),
      allPlayPct: pct(r.allPlay),
      pointsFor: r.pointsFor,
      standing: standing[r.teamId] ?? r.rank,
    }));
    managers = managerStats(
      coach.byWeek,
      all
        .filter((m) => finalWeeks.has(m.week) && m.home_points !== null && m.away_points !== null)
        .map((m) => ({ week: m.week, home: m.home_team_id, away: m.away_team_id, homePts: Number(m.home_points), awayPts: Number(m.away_points) })),
    );
  }
  const activity = inSeason ? await getActivity(id, 6) : null;
  // Trade offers waiting on one of the viewer's teams (RLS shows only offers they're part of).
  const movesTeam = myTeam?.id ?? mine[0];
  const moveCounts = inSeason && movesTeam ? (await getMoveCounts(id, [movesTeam]))[movesTeam] : null;
  let incomingOffers = 0;
  if (inSeason && mine.length) {
    const supabase = await createClient();
    const { count, error } = await supabase
      .from("trade_offers")
      .select("id", { count: "exact", head: true })
      .eq("league_id", id)
      .eq("status", "pending")
      .in("to_team_id", mine);
    if (error) throw new Error(`Couldn't load trade offers: ${error.message}`);
    incomingOffers = count ?? 0;
  }

  return (
    <>
      <H1
        sub={`${league.season === 2026 ? "2026 dry run (test players)" : `${league.season} season`} · ${teams.length}/${league.max_teams} teams${isCommish ? " · You're the commissioner" : ""}`}
      >
        {league.name}
      </H1>
      <LeagueTabs
        leagueId={league.id}
        active="overview"
        myTeamId={myTeam?.id}
        drafted={inSeason}
        drafting={league.draft_status === "in_progress"}
      />

      {thisWeek && myTeam && (
        <LineupAlert
          leagueId={league.id}
          teamId={myTeam.id}
          week={thisWeek.week}
          rows={thisWeek.lineup(myTeam.id)}
          weekHasGames={thisWeek.ticker.length > 0}
          isFinal={thisWeek.isFinal}
        />
      )}

      {incomingOffers > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card bg-ink px-4 py-3 text-white">
          <div className="text-sm">
            <span className="font-display text-[13px] font-bold uppercase tracking-[0.08em] text-win">Trade offer{incomingOffers > 1 ? "s" : ""}</span>
            <div>
              You have {incomingOffers} offer{incomingOffers > 1 ? "s" : ""} waiting.
            </div>
          </div>
          <Link href={`/leagues/${league.id}/trades`} className="inline-flex min-h-10 items-center rounded-md bg-white px-3 text-sm font-semibold text-ink">
            Review
          </Link>
        </div>
      )}

      {moveCounts && <PendingMovesLink leagueId={league.id} teamId={movesTeam} counts={moveCounts} />}

      {/* Before / during the draft: the one thing to do next. */}
      {league.draft_status === "not_started" && (
        <Card className="mb-5">
          <div className="space-y-3">
            <div>
              <div className="text-sm font-medium text-muted">Invite code</div>
              <div className="font-mono text-3xl font-bold tracking-[0.3em] text-ink">{league.invite_code}</div>
              <p className="mt-1 text-sm text-muted">
                Friends sign up, tap <span className="font-semibold text-ink">Join with a code</span>, and enter this.{" "}
                <Link href={`/leagues/${league.id}/rules`} className="font-semibold text-brand hover:underline">
                  Read the rules
                </Link>
              </p>
            </div>
            {isCommish && (
              <div className="border-t border-line-soft pt-3">
                <ActionForm action={startDraft} submitLabel="Start the draft" pendingLabel="Starting…" buttonClassName={btn} className="space-y-2">
                  <input type="hidden" name="league_id" value={league.id} />
                  <div className="max-w-xs">
                    <label className={label} htmlFor="clock">
                      Pick clock
                    </label>
                    <select id="clock" name="clock" defaultValue="90" className={input}>
                      {CLOCK_CHOICES.map((c) => (
                        <option key={c.seconds} value={c.seconds}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-xs text-muted">
                      When time runs out, autopick takes the team&apos;s top queued player, or the best-ranked one. You can change or pause it during the draft.
                    </p>
                  </div>
                  <p className="text-sm text-muted">
                    Needs at least 4 teams. Draft order is randomized when you start, and teams can&apos;t join after.
                  </p>
                </ActionForm>
              </div>
            )}
            {!isCommish && <p className="text-sm text-muted">Waiting for the commissioner to start the draft.</p>}
          </div>
        </Card>
      )}
      {league.draft_status === "in_progress" && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-card bg-ink p-4 text-white">
          <div>
            <StatusPill tone="live">Draft is live</StatusPill>
            <div className="mt-1.5 text-sm text-ink-muted">12 rounds, snake order.</div>
          </div>
          <Link href={`/leagues/${league.id}/draft`} className={btn}>
            Go to the draft room
          </Link>
        </div>
      )}

      {champion && (
        <div className="mb-5 rounded-card border border-[#e9cf8a] bg-[#fdf6e3] p-4">
          <div className="font-display text-[13px] font-bold uppercase tracking-[0.1em] text-warn">League champion</div>
          <div className="flex items-center gap-2 font-display text-3xl font-extrabold">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-warn" aria-hidden="true">
              <path d="M8 4h8v5a4 4 0 0 1-8 0zM5 5h3M16 5h3M12 13v4M8 20h8" />
            </svg>
            {teamName(champion)}
          </div>
        </div>
      )}

      {/* Standings */}
      {inSeason && (
        <Card className="mb-5">
          <H2 aside={!anyFinal ? <span className="text-xs text-muted">Counts once week 1 is final</span> : undefined}>Standings</H2>
          <div className="-mx-4 overflow-x-auto sm:-mx-5">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th scope="col" className="py-1.5 pr-2 pl-4 font-medium sm:pl-5">#</th>
                  <th scope="col" className="py-1.5 pr-2 font-medium">Team</th>
                  <th scope="col" className="py-1.5 pr-2 text-right font-medium">W-L-T</th>
                  <th scope="col" className="py-1.5 pr-2 text-right font-medium">PF</th>
                  <th scope="col" className="py-1.5 pr-4 text-right font-medium sm:pr-2">
                    <abbr title="Points per game" className="no-underline">PPG</abbr>
                  </th>
                  <th scope="col" className="hidden py-1.5 pr-2 text-right font-medium sm:table-cell">PA</th>
                  <th scope="col" className="hidden py-1.5 pr-5 text-right font-medium sm:table-cell">
                    <abbr title="Season Coach Rating: points scored ÷ best possible lineup" className="no-underline">Coach</abbr>
                  </th>
                </tr>
              </thead>
              <tbody>
                {standings.map((s) => {
                  const me = s.fantasy_team_id === myTeam?.id;
                  const lastIn = anyFinal && s.rank === cut;
                  return (
                    <tr
                      key={s.fantasy_team_id}
                      className={`border-t border-line-soft ${me ? "bg-brand-soft font-semibold" : ""} ${lastIn ? "border-b-2 border-b-brand border-dashed" : ""}`}
                    >
                      <td className="numeral py-2 pr-2 pl-4 text-base text-muted sm:pl-5">{s.rank}</td>
                      <td className="py-2 pr-2">
                        <Link href={`/leagues/${league.id}/team/${s.fantasy_team_id}`} className="hover:underline">
                          {teamName(s.fantasy_team_id)}
                        </Link>
                        {me && <span className="ml-1.5 text-xs font-semibold text-brand">You</span>}
                      </td>
                      <td className="numeral py-2 pr-2 text-right text-base">
                        {s.wins}-{s.losses}-{s.ties}
                      </td>
                      <td className="numeral py-2 pr-2 text-right text-base">{fmt(Number(s.points_for))}</td>
                      <td className="numeral py-2 pr-4 text-right text-base sm:pr-2">
                        {s.wins + s.losses + s.ties > 0 ? fmt(Number(s.points_for) / (s.wins + s.losses + s.ties)) : "–"}
                      </td>
                      <td className="numeral hidden py-2 pr-2 text-right text-base text-muted sm:table-cell">{fmt(Number(s.points_against))}</td>
                      <td className="numeral hidden py-2 pr-5 text-right text-base sm:table-cell">
                        {coach?.season[s.fantasy_team_id]?.rating != null ? `${coach.season[s.fantasy_team_id].rating}%` : "–"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">
            Top {cut} make the playoffs (weeks 9–10), above the dashed line. Tiebreaker: points for. PPG = points
            for ÷ games played. Coach = points scored ÷ best possible lineup, all season.
          </p>
        </Card>
      )}

      {/* Weekly awards for the latest final week */}
      {coach && coach.latest !== null && coach.awards.length > 0 && (
        <Card className="mb-5">
          <H2 aside={<span className="text-xs text-muted">Final</span>}>Week {coach.latest} awards</H2>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {coach.awards.map((a) => (
              <li key={a.key} className="rounded-md border border-line-soft bg-ground/60 p-3">
                <div className="font-display text-xs font-bold uppercase tracking-[0.08em] text-brand">{a.title}</div>
                <div className="numeral mt-0.5 text-2xl leading-tight">{a.value}</div>
                <div className="truncate text-sm font-semibold">{a.team}</div>
                {a.detail && <div className="truncate text-xs text-muted">{a.detail}</div>}
              </li>
            ))}
          </ul>
          {myTeam && coach.byWeek[coach.latest]?.[myTeam.id] && coach.byWeek[coach.latest][myTeam.id].left > 0 && (
            <p className="mt-3 text-sm text-muted">
              You left <span className="font-semibold text-ink">{fmt(coach.byWeek[coach.latest][myTeam.id].left)}</span> on the bench in
              week {coach.latest} (best possible lineup: {fmt(coach.byWeek[coach.latest][myTeam.id].optimal)}).
            </p>
          )}
          <div className="mt-3">
            <ShareRecapButton leagueId={id} week={coach.latest} leagueName={league.name} />
          </div>
        </Card>
      )}

      {power.length > 0 && (
        <LeagueInsights
          leagueId={league.id}
          names={Object.fromEntries(teams.map((t) => [t.id, t.name]))}
          myTeamId={myTeam?.id}
          power={power}
          managers={managers}
        />
      )}

      {/* Playoffs */}
      {playoffs.length > 0 && (
        <Card className="mb-5">
          <H2>Playoffs</H2>
          <div className="space-y-2">
            {playoffs.map((m, i) => {
              // Single-game rounds (6+ teams): mark the winner once the week is final. Ties go to the higher seed.
              const decided = teams.length >= 6 && finalWeeks.has(m.week) && m.home_points !== null && m.away_points !== null;
              const homeWon = decided && Number(m.home_points) >= Number(m.away_points);
              const awayWon = decided && !homeWon;
              const row = (won: boolean) => (won ? "font-semibold" : decided ? "text-muted" : "");
              const pts = (won: boolean) => `numeral text-base ${won ? "text-brand" : ""}`;
              return (
                <div key={i} className="rounded-card border border-line-soft p-3 text-sm">
                  <div className="mb-1 font-display text-xs font-bold uppercase tracking-[0.08em] text-muted">
                    Week {m.week} · {teams.length >= 6 ? (m.week === 9 ? "Semifinal" : "Championship") : "Championship (weeks 9 + 10 combined)"}
                  </div>
                  <div className={`flex justify-between ${row(awayWon)}`}>
                    <span>
                      {teamName(m.away_team_id)}
                      {awayWon && <span className="ml-1.5 text-xs font-bold text-brand">W</span>}
                    </span>
                    <span className={pts(awayWon)}>{m.away_points !== null ? Number(m.away_points).toFixed(2) : "–"}</span>
                  </div>
                  <div className={`flex justify-between ${row(homeWon)}`}>
                    <span>
                      {teamName(m.home_team_id)} <span className="text-xs font-normal text-muted">(higher seed)</span>
                      {homeWon && <span className="ml-1.5 text-xs font-bold text-brand">W</span>}
                    </span>
                    <span className={pts(homeWon)}>{m.home_points !== null ? Number(m.home_points).toFixed(2) : "–"}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* This week at a glance */}
      {thisWeek && thisWeek.matchups.length > 0 && (
        <Card className="mb-5">
          <H2
            aside={
              <Link href={`/leagues/${league.id}/matchups`} className="text-sm font-semibold text-brand hover:underline">
                Open matchups
              </Link>
            }
          >
            Week {thisWeek.week}
          </H2>
          <ul className="divide-y divide-line-soft">
            {thisWeek.matchups.map((m) => {
              const o = orient(m, myTeam?.id);
              const involvesMe = mine.includes(m.home_team_id) || mine.includes(m.away_team_id);
              return (
                <li key={m.id} className={`grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 py-2 text-sm ${involvesMe ? "font-semibold" : ""}`}>
                  <span className="truncate">{teamName(o.leftId)}</span>
                  <span className="numeral text-base">
                    {fmt(o.leftPts)} <span className="text-muted">–</span> {fmt(o.rightPts)}
                  </span>
                  <span className="truncate text-right">{teamName(o.rightId)}</span>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {activity && (
        <Card className="mb-5">
          <H2
            aside={
              <span className="flex gap-3">
                <Link href={`/leagues/${league.id}/trades`} className="text-sm font-semibold text-brand hover:underline">
                  Trades
                </Link>
                {activity.total > activity.events.length && (
                  <Link href={`/leagues/${league.id}/activity`} className="text-sm font-semibold text-brand hover:underline">
                    All ({activity.total})
                  </Link>
                )}
              </span>
            }
          >
            League activity
          </H2>
          <ActivityFeed leagueId={league.id} events={activity.events} players={activity.players} teamName={teamName} />
        </Card>
      )}

      {/* Teams */}
      <Card className="mb-5">
        <H2
          aside={
            inSeason ? (
              <Link href={`/leagues/${league.id}/draft`} className="text-sm font-semibold text-brand hover:underline">
                Draft results
              </Link>
            ) : undefined
          }
        >
          Teams
        </H2>
        <ul className="divide-y divide-line-soft">
          {teams.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <div className="truncate font-medium">
                  {t.draft_slot && <span className="numeral mr-2 text-sm text-muted">#{t.draft_slot}</span>}
                  {inSeason ? (
                    <Link href={`/leagues/${league.id}/team/${t.id}`} className="hover:underline">
                      {t.name}
                    </Link>
                  ) : (
                    t.name
                  )}
                  {t.owner_id === profile.id && <span className="ml-2 text-xs font-semibold text-brand">You</span>}
                </div>
                <div className="truncate text-xs text-muted">{teamOwnerLabel(t)}</div>
              </div>
              {isCommish && league.draft_status === "not_started" && t.owner_id !== profile.id && (
                <ActionForm action={removeTeam} submitLabel="Remove" pendingLabel="…" buttonClassName={btnDanger} className="">
                  <input type="hidden" name="league_id" value={league.id} />
                  <input type="hidden" name="team_id" value={t.id} />
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
        {isCommish && league.draft_status === "not_started" && teams.length < league.max_teams && (
          <div className="mt-4 border-t border-line-soft pt-4">
            <div className="mb-2 text-sm font-medium">Add a team you run</div>
            <p className="mb-2 text-xs text-muted">
              For testing on your own, or for a friend who hasn&apos;t signed up. You&apos;ll make its picks and set its
              lineup.
            </p>
            <ActionForm action={addUnclaimedTeam} submitLabel="Add team" buttonClassName={btnGhost} className="flex flex-wrap gap-2">
              <input type="hidden" name="league_id" value={league.id} />
              <input name="team_name" required minLength={2} maxLength={40} placeholder="Team name" aria-label="Team name" className={`${input} max-w-xs`} />
            </ActionForm>
          </div>
        )}
      </Card>

      {/* Full schedule, collapsed */}
      {weeks.length > 0 && (
        <details className="group mb-5 rounded-card border border-line bg-surface shadow-card">
          <summary className="no-marker flex min-h-12 cursor-pointer items-center justify-between px-4 sm:px-5">
            <span className="font-display text-[15px] font-bold uppercase tracking-[0.08em] text-muted">Full schedule</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-muted transition-transform group-open:rotate-180" aria-hidden="true">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </summary>
          <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2 sm:px-5 sm:pb-5">
            {weeks.map((w) => (
              <div key={w} className="rounded-card border border-line-soft p-3">
                <div className="mb-1 font-display text-xs font-bold uppercase tracking-[0.08em] text-muted">Week {w}</div>
                {matchups
                  .filter((m) => m.week === w)
                  .map((m, i) => {
                    const involvesMe = mine.includes(m.home_team_id) || mine.includes(m.away_team_id);
                    const done = finalWeeks.has(m.week) && m.home_points !== null;
                    return (
                      <div key={i} className={`flex justify-between gap-2 text-sm ${involvesMe ? "font-semibold" : ""}`}>
                        <span className="truncate">
                          {teamName(m.away_team_id)} <span className="text-muted">at</span> {teamName(m.home_team_id)}
                        </span>
                        {done && (
                          <span className="numeral shrink-0 text-base text-muted">
                            {Number(m.away_points).toFixed(2)}–{Number(m.home_points).toFixed(2)}
                          </span>
                        )}
                      </div>
                    );
                  })}
              </div>
            ))}
            <p className="text-xs text-muted sm:col-span-2">Weeks 9–10 are the playoffs (set after week 8).</p>
          </div>
        </details>
      )}

      {/* Settings: commissioner tools + your team name */}
      {((isCommish && inSeason) || myTeam) && (
        <Card>
          <H2
            aside={
              <span className="flex gap-3">
                <Link href="/account#notifications" className="text-sm font-semibold text-brand hover:underline">
                  Notifications
                </Link>
                <Link href={`/leagues/${league.id}/rules`} className="text-sm font-semibold text-brand hover:underline">
                  Rules
                </Link>
              </span>
            }
          >
            League settings
          </H2>
          {isCommish && inSeason && (
            <div className="mb-4">
              <div className="mb-2 text-sm font-medium">Commissioner tools</div>
              <div className="flex flex-wrap gap-2">
                <Link href={`/leagues/${league.id}/trades`} className={btnGhost}>
                  Trades (offers + veto)
                </Link>
                <Link href={`/leagues/${league.id}/trade`} className={btnGhost}>
                  Enter a trade directly
                </Link>
                <Link href={`/leagues/${league.id}/players`} className={btnGhost}>
                  Waivers (run now)
                </Link>
                {otherTeamsIRun.map((tid) => (
                  <Link key={tid} href={`/leagues/${league.id}/team/${tid}`} className={btnGhost}>
                    {teamName(tid)} lineup
                  </Link>
                ))}
              </div>
              <ActionForm action={setAutoSubRules} submitLabel="Save" buttonClassName={btnGhost} className="mt-4 flex flex-wrap items-center gap-3">
                <input type="hidden" name="league_id" value={league.id} />
                <label className="flex items-center gap-2 text-sm font-medium">
                  Auto-subs per team per week
                  <select key={autoSubRules(league.settings).max} name="max" defaultValue={autoSubRules(league.settings).max} className={`${input} w-20`}>
                    {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                      <option key={n} value={n}>{n === 0 ? "Off" : n}</option>
                    ))}
                  </select>
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input key={String(autoSubRules(league.settings).laterOnly)} type="checkbox" name="later_only" defaultChecked={autoSubRules(league.settings).laterOnly} className="size-4" />
                  The sub can&apos;t play before the starter
                </label>
              </ActionForm>
            </div>
          )}
          {myTeam && (
            <div className={isCommish && inSeason ? "border-t border-line-soft pt-4" : ""}>
              <label htmlFor="team-name" className="mb-2 block text-sm font-medium">
                Your team name
              </label>
              <ActionForm action={renameTeam} submitLabel="Save" buttonClassName={btnGhost} className="flex flex-wrap items-start gap-2">
                <input type="hidden" name="league_id" value={league.id} />
                <input type="hidden" name="team_id" value={myTeam.id} />
                <input id="team-name" name="name" defaultValue={myTeam.name} required minLength={2} maxLength={40} className={`${input} max-w-xs`} />
              </ActionForm>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
