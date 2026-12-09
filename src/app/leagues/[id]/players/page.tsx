import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, manageableTeamIds, PLAYER_SELECT, type Player } from "@/lib/league";
import { LeagueTabs } from "@/components/league-tabs";
import { ActionForm } from "@/components/action-form";
import { Card, H2, Loading, Page, btnGhost, chip } from "@/components/ui";
import { runWaiversNow } from "../../actions";
import { getSeasonPoints } from "@/lib/scoreboard";
import { FreeAgents, MyClaims, type Claim } from "./waiver-ui";
import { PlayerRankings } from "./rankings";
import { rankPlayers } from "@/lib/rankings";

type Props = PageProps<"/leagues/[id]/players">;

export default function PlayersPage(props: Props) {
  return (
    <Page>
      <Suspense fallback={<Loading />}>
        <PlayersContent params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </Page>
  );
}

const TX_LABEL: Record<string, string> = { waiver_add: "Added (waivers)", drop: "Dropped", trade: "Trade", draft: "Drafted" };

async function PlayersContent({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const { id } = await params;
  const sp = await searchParams;
  const profile = await requireProfile(`/leagues/${id}/players`);
  const data = await getLeague(id);
  if (!data) notFound();
  const { league, teams } = data;
  const myTeam = teams.find((t) => t.owner_id === profile.id);
  const isCommish = league.commissioner_id === profile.id;
  const manageable = manageableTeamIds(league, teams, profile.id);
  const teamId = typeof sp.team === "string" && manageable.includes(sp.team) ? sp.team : (myTeam?.id ?? manageable[0]);
  const supabase = await createClient();

  const { data: cur, error: e0 } = await supabase.rpc("league_current_week", { p_league: id });
  if (e0) throw new Error(e0.message);
  const week = (cur as number) ?? 1;

  const [r1, r2, r3, r4, r5, seasonPts] = await Promise.all([
    supabase.from("players").select(PLAYER_SELECT).eq("season", league.season).neq("status", "released").order("full_name").returns<Player[]>(),
    supabase.from("roster_spots").select("player_id, fantasy_team_id").eq("league_id", id),
    supabase
      .from("waiver_claims")
      .select("id, add_player_id, drop_player_id, team_rank, status, note, week")
      .eq("fantasy_team_id", teamId ?? "")
      .order("week", { ascending: false })
      .order("team_rank"),
    supabase.from("waiver_priority").select("fantasy_team_id, priority").eq("league_id", id).eq("week", week).order("priority"),
    supabase
      .from("transactions")
      .select("id, type, fantasy_team_id, player_id, details, created_at")
      .eq("league_id", id)
      .neq("type", "draft")
      .order("created_at", { ascending: false })
      .limit(25),
    getSeasonPoints(id),
  ]);
  const err = r1.error ?? r2.error ?? r3.error ?? r4.error ?? r5.error;
  if (err) throw new Error(err.message);

  const players = r1.data ?? [];
  const byId = new Map(players.map((p) => [p.id, p]));
  const rostered = new Map((r2.data ?? []).map((r) => [r.player_id, r.fantasy_team_id]));
  const freeAgents = players.filter((p) => !rostered.has(p.id));
  const myRoster = players.filter((p) => rostered.get(p.id) === teamId);
  const claims = (r3.data ?? []) as Claim[];
  const pending = claims.filter((c) => c.status === "pending");
  const recentResults = claims.filter((c) => c.status !== "pending").slice(0, 8);
  const teamName = (tid: string | null) => teams.find((t) => t.id === tid)?.name ?? "?";
  const view = sp.view === "rankings" ? "rankings" : "waivers";
  const ranks = rankPlayers(players, seasonPts);
  const owner = Object.fromEntries([...rostered].map(([pid, tid]) => [pid, { teamId: tid, name: teamName(tid) }]));
  const viewHref = (v: string) => `/leagues/${id}/players?${new URLSearchParams({ ...(teamId && manageable.length > 1 ? { team: teamId } : {}), ...(v === "rankings" ? { view: v } : {}) })}`;

  return (
    <>
      <LeagueTabs leagueId={id} active="players" myTeamId={myTeam?.id} drafted={league.draft_status === "done"} />

      {league.draft_status !== "done" ? (
        <Card>
          <p className="text-sm text-muted">Waivers open after the draft.</p>
        </Card>
      ) : (
        <>
          <nav aria-label="Players view" className="mb-4 flex gap-1">
            <Link href={viewHref("waivers")} aria-current={view === "waivers" ? "page" : undefined} className={chip(view === "waivers")}>
              Waivers
            </Link>
            <Link href={viewHref("rankings")} aria-current={view === "rankings" ? "page" : undefined} className={chip(view === "rankings")}>
              Rankings
            </Link>
          </nav>

          {view === "rankings" ? (
            <PlayerRankings players={players} season={seasonPts} ranks={ranks} owner={owner} myTeamId={myTeam?.id} />
          ) : (
          <>
          {manageable.length > 1 && (
            <div className="mb-4 flex flex-wrap gap-1 text-sm">
              <span className="mr-1 self-center text-muted">Acting for:</span>
              {manageable.map((tid) => (
                <Link
                  key={tid}
                  href={`/leagues/${id}/players?team=${tid}`}
                  className={chip(tid === teamId)}
                >
                  {teamName(tid)}
                </Link>
              ))}
            </div>
          )}

          <Card className="mb-5">
            <H2
              aside={
                isCommish ? (
                  <ActionForm action={runWaiversNow} submitLabel="Run waivers now" buttonClassName={`${btnGhost} min-h-9 px-3 py-1.5 text-xs`} className="space-y-1">
                    <input type="hidden" name="league_id" value={id} />
                  </ActionForm>
                ) : undefined
              }
            >
              Week {week} waiver order
            </H2>
            <ol className="flex gap-2 overflow-x-auto pb-1">
              {(r4.data ?? []).map((w) => {
                const me = w.fantasy_team_id === teamId;
                return (
                  <li
                    key={w.fantasy_team_id}
                    className={`flex shrink-0 items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm ${me ? "border-brand/50 bg-brand-soft font-semibold" : "border-line bg-surface"}`}
                  >
                    <span className="numeral text-base text-muted">{w.priority}</span>
                    {teamName(w.fantasy_team_id)}
                  </li>
                );
              })}
            </ol>
            <details className="group mt-3">
              <summary className="no-marker inline-flex min-h-9 cursor-pointer items-center gap-1 text-sm font-semibold text-brand">
                How waivers work
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="transition-transform group-open:rotate-180" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </summary>
              <p className="mt-1 text-sm text-muted">
                Every add is a waiver claim. Claims run <span className="font-semibold text-ink">Wed, Thu and Fri at 9 AM ET</span>.
                The worst team picks first, and the order stays fixed all week. Rosters max out at 12 (QB 1, RB 4, WR 5,
                TE 3, K 1, DST 1). A claim has to keep your roster inside those limits, so at a full position you can only drop someone who plays it.
              </p>
            </details>
          </Card>

          {teamId && (
            <MyClaims
              leagueId={id}
              pending={pending}
              recent={recentResults}
              names={Object.fromEntries(players.map((p) => [p.id, `${p.full_name} (${p.position})`]))}
            />
          )}

          {teamId && (
            <FreeAgents
              leagueId={id}
              teamId={teamId}
              freeAgents={freeAgents}
              myRoster={myRoster}
              season={seasonPts}
              ranks={ranks}
              limits={league.settings}
            />
          )}

          <Card className="mt-5">
            <H2>Recent moves</H2>
            {(r5.data ?? []).length === 0 && <p className="text-sm text-muted">No roster moves yet.</p>}
            <ul className="space-y-1.5 text-sm">
              {(r5.data ?? []).map((t) => {
                const d = (t.details ?? {}) as { team_a?: string; team_b?: string; gave?: number[]; got?: number[] };
                return (
                  <li key={t.id} className="flex gap-2">
                    <span className="w-28 shrink-0 text-xs text-muted">
                      {new Date(t.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}
                    </span>
                    {t.type === "trade" ? (
                      <span>
                        <span className="font-semibold">Trade:</span> {teamName(d.team_a ?? null)} sent{" "}
                        {(d.gave ?? []).map((p) => byId.get(p)?.full_name).join(", ") || "nothing"} to {teamName(d.team_b ?? null)} for{" "}
                        {(d.got ?? []).map((p) => byId.get(p)?.full_name).join(", ") || "nothing"}
                      </span>
                    ) : (
                      <span>
                        <span className="font-semibold">{teamName(t.fantasy_team_id)}</span> · {TX_LABEL[t.type] ?? t.type}{" "}
                        {t.player_id ? byId.get(t.player_id)?.full_name : ""}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
          </>
          )}
        </>
      )}
    </>
  );
}
