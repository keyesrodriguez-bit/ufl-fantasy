import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, manageableTeamIds, teamOwnerLabel } from "@/lib/league";
import { ActionForm } from "@/components/action-form";
import { LeagueTabs } from "@/components/league-tabs";
import { BackLink, Card, H1, H2, Loading, Page, btn, btnDanger, btnGhost, input } from "@/components/ui";
import { addUnclaimedTeam, removeTeam, renameTeam, startDraft } from "../actions";

export default function LeaguePage(props: PageProps<"/leagues/[id]">) {
  return (
    <Page>
      <BackLink href="/">Your leagues</BackLink>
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

  type M = { week: number; home_team_id: string; away_team_id: string; home_points: number | null; away_points: number | null; is_playoff: boolean };
  let all: M[] = [];
  let standings: { fantasy_team_id: string; wins: number; losses: number; ties: number; points_for: number; points_against: number; rank: number }[] = [];
  let finalWeeks = new Set<number>();
  if (league.draft_status === "done") {
    const supabase = await createClient();
    const [{ data: m, error }, { data: st, error: e2 }, { data: sw, error: e3 }] = await Promise.all([
      supabase
        .from("matchups")
        .select("week, home_team_id, away_team_id, home_points, away_points, is_playoff")
        .eq("league_id", id)
        .order("week")
        .order("id"),
      supabase.rpc("league_standings", { p_league: id }),
      supabase.from("stat_weeks").select("week").eq("season", league.season).eq("is_final", true),
    ]);
    const err = error ?? e2 ?? e3;
    if (err) throw new Error(`Couldn't load the schedule: ${err.message}`);
    all = (m ?? []) as M[];
    standings = (st ?? []) as typeof standings;
    finalWeeks = new Set((sw ?? []).map((w) => w.week));
  }
  const matchups = all.filter((m) => !m.is_playoff);
  const playoffs = all.filter((m) => m.is_playoff);
  const weeks = [...new Set(matchups.map((m) => m.week))];
  const anyFinal = finalWeeks.size > 0;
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

  return (
    <>
      <H1
        sub={`${league.season === 2026 ? "2026 dry run (test players)" : `${league.season} season`} · ${teams.length}/${league.max_teams} teams${isCommish ? " · You're the commissioner" : ""}`}
      >
        {league.name}
      </H1>
      <LeagueTabs leagueId={league.id} active="overview" myTeamId={myTeam?.id} drafted={league.draft_status === "done"} />

      {/* Draft status / main call to action */}
      <Card className="mb-5">
        {league.draft_status === "not_started" && (
          <div className="space-y-3">
            <div>
              <div className="text-sm font-medium text-zinc-500">Invite code</div>
              <div className="font-mono text-3xl font-bold tracking-[0.3em] text-zinc-900">{league.invite_code}</div>
              <p className="mt-1 text-sm text-zinc-600">
                Friends sign up, tap <span className="font-semibold">Join with a code</span>, and enter this.
              </p>
            </div>
            {isCommish && (
              <div className="border-t border-zinc-100 pt-3">
                <ActionForm
                  action={startDraft}
                  submitLabel="Start the draft"
                  pendingLabel="Starting…"
                  buttonClassName={btn}
                  className="space-y-2"
                >
                  <input type="hidden" name="league_id" value={league.id} />
                  <p className="text-sm text-zinc-600">
                    Needs at least 4 teams. Draft order is randomized when you start, and teams can&apos;t join after.
                  </p>
                </ActionForm>
              </div>
            )}
            {!isCommish && <p className="text-sm text-zinc-600">Waiting for the commissioner to start the draft.</p>}
          </div>
        )}
        {league.draft_status === "in_progress" && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-semibold">The draft is live</div>
              <div className="text-sm text-zinc-600">12 rounds, snake order.</div>
            </div>
            <Link href={`/leagues/${league.id}/draft`} className={btn}>
              Go to the draft room
            </Link>
          </div>
        )}
        {league.draft_status === "done" && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-semibold">Draft complete</div>
              <div className="text-sm text-zinc-600">Set your lineup each week and claim free agents on the Players tab.</div>
            </div>
            <div className="flex flex-wrap gap-2">
              {myTeam && (
                <Link href={`/leagues/${league.id}/team/${myTeam.id}`} className={btn}>
                  My team &amp; lineup
                </Link>
              )}
              {mine
                .filter((tid) => tid !== myTeam?.id)
                .map((tid) => (
                  <Link key={tid} href={`/leagues/${league.id}/team/${tid}`} className={btnGhost}>
                    {teamName(tid)}
                  </Link>
                ))}
              <Link href={`/leagues/${league.id}/draft`} className={btnGhost}>
                Draft results
              </Link>
            </div>
          </div>
        )}
      </Card>

      {champion && (
        <Card className="mb-5 border-amber-300 bg-amber-50">
          <div className="text-xs font-bold uppercase tracking-wide text-amber-700">League champion</div>
          <div className="text-2xl font-extrabold">🏆 {teamName(champion)}</div>
        </Card>
      )}

      {/* Standings */}
      {league.draft_status === "done" && (
        <Card className="mb-5">
          <H2>Standings</H2>
          {!anyFinal && <p className="mb-2 text-xs text-zinc-500">Standings count once week 1 is final.</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-zinc-500">
                  <th className="py-1 pr-2">#</th>
                  <th className="py-1 pr-2">Team</th>
                  <th className="py-1 pr-2 text-right">W-L-T</th>
                  <th className="py-1 pr-2 text-right">PF</th>
                  <th className="py-1 text-right">PA</th>
                </tr>
              </thead>
              <tbody>
                {standings.map((s) => {
                  const cut = teams.length >= 6 ? 4 : 2;
                  return (
                    <tr key={s.fantasy_team_id} className={`border-t border-zinc-100 ${s.fantasy_team_id === myTeam?.id ? "font-semibold" : ""}`}>
                      <td className="py-1.5 pr-2 text-zinc-500">{s.rank}</td>
                      <td className="py-1.5 pr-2">
                        {teamName(s.fantasy_team_id)}
                        {anyFinal && s.rank <= cut && <span className="ml-1.5 text-[10px] font-bold text-emerald-700">PLAYOFF SPOT</span>}
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">
                        {s.wins}-{s.losses}-{s.ties}
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{Number(s.points_for).toFixed(1)}</td>
                      <td className="py-1.5 text-right tabular-nums">{Number(s.points_against).toFixed(1)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-zinc-500">
            Top {teams.length >= 6 ? 4 : 2} make the playoffs (weeks 9–10). Tiebreaker: points for.
          </p>
        </Card>
      )}

      {/* Playoffs */}
      {playoffs.length > 0 && (
        <Card className="mb-5">
          <H2>Playoffs</H2>
          <div className="space-y-2">
            {playoffs.map((m, i) => (
              <div key={i} className="rounded-lg border border-zinc-100 p-3 text-sm">
                <div className="mb-1 text-xs font-semibold uppercase text-zinc-500">
                  Week {m.week} · {teams.length >= 6 ? (m.week === 9 ? "Semifinal" : "Championship") : "Championship (weeks 9 + 10 combined)"}
                </div>
                <div className="flex justify-between">
                  <span>{teamName(m.away_team_id)}</span>
                  <span className="tabular-nums">{m.away_points !== null ? Number(m.away_points).toFixed(2) : "–"}</span>
                </div>
                <div className="flex justify-between">
                  <span>{teamName(m.home_team_id)} <span className="text-xs text-zinc-400">(higher seed)</span></span>
                  <span className="tabular-nums">{m.home_points !== null ? Number(m.home_points).toFixed(2) : "–"}</span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Commissioner tools */}
      {isCommish && league.draft_status === "done" && (
        <Card className="mb-5">
          <H2>Commissioner tools</H2>
          <div className="flex flex-wrap gap-2">
            <Link href={`/leagues/${league.id}/trade`} className={btnGhost}>
              Enter a trade
            </Link>
            <Link href={`/leagues/${league.id}/players`} className={btnGhost}>
              Waivers (run now)
            </Link>
          </div>
        </Card>
      )}

      {/* Teams */}
      <Card className="mb-5">
        <H2>Teams</H2>
        <ul className="divide-y divide-zinc-100">
          {teams.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <div className="truncate font-medium">
                  {t.draft_slot && <span className="mr-2 text-xs text-zinc-400">#{t.draft_slot}</span>}
                  {league.draft_status === "done" ? (
                    <Link href={`/leagues/${league.id}/team/${t.id}`} className="hover:underline">
                      {t.name}
                    </Link>
                  ) : (
                    t.name
                  )}
                  {t.owner_id === profile.id && <span className="ml-2 text-xs font-semibold text-emerald-700">You</span>}
                </div>
                <div className="truncate text-xs text-zinc-500">{teamOwnerLabel(t)}</div>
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
          <div className="mt-4 border-t border-zinc-100 pt-4">
            <div className="mb-2 text-sm font-medium text-zinc-700">Add a team you run</div>
            <p className="mb-2 text-xs text-zinc-500">
              For testing on your own, or for a friend who hasn&apos;t signed up. You&apos;ll make its picks and set its
              lineup.
            </p>
            <ActionForm action={addUnclaimedTeam} submitLabel="Add team" buttonClassName={btnGhost} className="flex flex-wrap gap-2">
              <input type="hidden" name="league_id" value={league.id} />
              <input name="team_name" required minLength={2} maxLength={40} placeholder="Team name" className={`${input} max-w-xs`} />
            </ActionForm>
          </div>
        )}
      </Card>

      {/* Schedule */}
      {weeks.length > 0 && (
        <Card className="mb-5">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="text-lg font-semibold text-zinc-900">Schedule</h2>
            <Link href={`/leagues/${league.id}/matchups`} className="text-sm font-medium text-emerald-700">
              Live matchups →
            </Link>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {weeks.map((w) => (
              <div key={w} className="rounded-lg border border-zinc-100 p-3">
                <div className="mb-1 text-xs font-semibold uppercase text-zinc-500">Week {w}</div>
                {matchups
                  .filter((m) => m.week === w)
                  .map((m, i) => {
                    const involvesMe = mine.includes(m.home_team_id) || mine.includes(m.away_team_id);
                    const done = finalWeeks.has(m.week) && m.home_points !== null;
                    return (
                      <div key={i} className={`flex justify-between gap-2 text-sm ${involvesMe ? "font-semibold" : ""}`}>
                        <span className="truncate">
                          {teamName(m.away_team_id)} <span className="text-zinc-400">at</span> {teamName(m.home_team_id)}
                        </span>
                        {done && (
                          <span className="shrink-0 tabular-nums text-zinc-600">
                            {Number(m.away_points).toFixed(1)}–{Number(m.home_points).toFixed(1)}
                          </span>
                        )}
                      </div>
                    );
                  })}
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-zinc-500">Weeks 9–10 are the playoffs (set after week 8).</p>
        </Card>
      )}

      {/* Rename my team */}
      {myTeam && (
        <Card>
          <H2>Your team name</H2>
          <ActionForm action={renameTeam} submitLabel="Save" buttonClassName={btnGhost} className="flex flex-wrap items-start gap-2">
            <input type="hidden" name="league_id" value={league.id} />
            <input type="hidden" name="team_id" value={myTeam.id} />
            <input name="name" defaultValue={myTeam.name} required minLength={2} maxLength={40} className={`${input} max-w-xs`} />
          </ActionForm>
        </Card>
      )}
    </>
  );
}
