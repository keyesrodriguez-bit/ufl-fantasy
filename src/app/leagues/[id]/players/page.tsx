import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, manageableTeamIds, PLAYER_SELECT, type Player } from "@/lib/league";
import { LeagueTabs } from "@/components/league-tabs";
import { ActionForm } from "@/components/action-form";
import { BackLink, Card, H2, Loading, Page, btnGhost } from "@/components/ui";
import { runWaiversNow } from "../../actions";
import { FreeAgents, MyClaims, type Claim } from "./waiver-ui";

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

  const [r1, r2, r3, r4, r5] = await Promise.all([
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

  return (
    <>
      <BackLink href={`/leagues/${id}`}>{league.name}</BackLink>
      <LeagueTabs leagueId={id} active="players" myTeamId={myTeam?.id} drafted={league.draft_status === "done"} />

      {league.draft_status !== "done" ? (
        <Card>
          <p className="text-sm text-zinc-600">Waivers open after the draft.</p>
        </Card>
      ) : (
        <>
          {manageable.length > 1 && (
            <div className="mb-4 flex flex-wrap gap-1 text-sm">
              <span className="mr-1 self-center text-zinc-500">Acting for:</span>
              {manageable.map((tid) => (
                <Link
                  key={tid}
                  href={`/leagues/${id}/players?team=${tid}`}
                  className={`rounded-md px-3 py-1.5 font-semibold ${tid === teamId ? "bg-zinc-900 text-white" : "bg-white text-zinc-700 ring-1 ring-zinc-200"}`}
                >
                  {teamName(tid)}
                </Link>
              ))}
            </div>
          )}

          <Card className="mb-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <H2>How waivers work</H2>
                <p className="text-sm text-zinc-600">
                  Every add is a waiver claim. Claims run <span className="font-semibold">Wed, Thu and Fri at 9 AM ET</span>.
                  The worst team picks first, and the order stays fixed all week. Rosters max out at 12 (QB 1, RB 4, WR 5,
                  TE 3, K 1, DST 1).
                </p>
              </div>
              {isCommish && (
                <ActionForm action={runWaiversNow} submitLabel="Run waivers now" buttonClassName={btnGhost} className="space-y-1">
                  <input type="hidden" name="league_id" value={id} />
                </ActionForm>
              )}
            </div>
            <div className="mt-3 text-xs text-zinc-500">
              Week {week} waiver order:{" "}
              {(r4.data ?? []).map((w, i) => (
                <span key={w.fantasy_team_id} className={w.fantasy_team_id === teamId ? "font-semibold text-zinc-900" : ""}>
                  {i > 0 && " → "}
                  {w.priority}. {teamName(w.fantasy_team_id)}
                </span>
              ))}
            </div>
          </Card>

          {teamId && (
            <MyClaims
              leagueId={id}
              pending={pending}
              recent={recentResults}
              names={Object.fromEntries(players.map((p) => [p.id, `${p.full_name} (${p.position})`]))}
            />
          )}

          {teamId && <FreeAgents leagueId={id} teamId={teamId} freeAgents={freeAgents} myRoster={myRoster} />}

          <Card className="mt-5">
            <H2>Recent moves</H2>
            {(r5.data ?? []).length === 0 && <p className="text-sm text-zinc-500">No roster moves yet.</p>}
            <ul className="space-y-1.5 text-sm">
              {(r5.data ?? []).map((t) => {
                const d = (t.details ?? {}) as { team_a?: string; team_b?: string; gave?: number[]; got?: number[] };
                return (
                  <li key={t.id} className="flex gap-2">
                    <span className="w-28 shrink-0 text-xs text-zinc-500">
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
  );
}
