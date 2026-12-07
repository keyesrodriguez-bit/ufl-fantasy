import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, manageableTeamIds, teamOwnerLabel } from "@/lib/league";
import { ActionForm } from "@/components/action-form";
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

  let matchups: { week: number; home_team_id: string; away_team_id: string }[] = [];
  if (league.draft_status === "done") {
    const supabase = await createClient();
    const { data: m, error } = await supabase
      .from("matchups")
      .select("week, home_team_id, away_team_id")
      .eq("league_id", id)
      .order("week")
      .order("id");
    if (error) throw new Error(`Couldn't load the schedule: ${error.message}`);
    matchups = m ?? [];
  }
  const weeks = [...new Set(matchups.map((m) => m.week))];

  return (
    <>
      <H1
        sub={`${league.season === 2026 ? "2026 dry run (test players)" : `${league.season} season`} · ${teams.length}/${league.max_teams} teams${isCommish ? " · You're the commissioner" : ""}`}
      >
        {league.name}
      </H1>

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
              <div className="text-sm text-zinc-600">Set your lineup each week. Scoring arrives in Phase 3.</div>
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
          <H2>Schedule (regular season)</H2>
          <div className="grid gap-3 sm:grid-cols-2">
            {weeks.map((w) => (
              <div key={w} className="rounded-lg border border-zinc-100 p-3">
                <div className="mb-1 text-xs font-semibold uppercase text-zinc-500">Week {w}</div>
                {matchups
                  .filter((m) => m.week === w)
                  .map((m, i) => {
                    const involvesMe = mine.includes(m.home_team_id) || mine.includes(m.away_team_id);
                    return (
                      <div key={i} className={`text-sm ${involvesMe ? "font-semibold" : ""}`}>
                        {teamName(m.away_team_id)} <span className="text-zinc-400">at</span> {teamName(m.home_team_id)}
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
