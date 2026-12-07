import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, PLAYER_SELECT, SLOTS, type Player } from "@/lib/league";
import { LeagueTabs } from "@/components/league-tabs";
import { BackLink, Card, Loading, Page, PosBadge } from "@/components/ui";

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

const SLOT_LABEL: Record<string, string> = { QB: "QB", RB: "RB", WR1: "WR", WR2: "WR", TE: "TE", FLEX: "FLX", K: "K", DST: "DST" };

async function MatchupsContent({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const { id } = await params;
  const sp = await searchParams;
  const profile = await requireProfile(`/leagues/${id}/matchups`);
  const data = await getLeague(id);
  if (!data) notFound();
  const { league, teams } = data;
  const myTeam = teams.find((t) => t.owner_id === profile.id);
  const supabase = await createClient();

  const { data: cur, error: e0 } = await supabase.rpc("league_current_week", { p_league: id });
  if (e0) throw new Error(e0.message);
  const weeks = league.settings.weeks ?? 10;
  const req = Number(sp.week);
  const week = Number.isInteger(req) && req >= 1 && req <= weeks ? req : (cur as number) ?? 1;

  const [{ data: matchups, error: e1 }, { data: scores, error: e2 }, { data: sw, error: e3 }] = await Promise.all([
    supabase
      .from("matchups")
      .select("id, home_team_id, away_team_id, home_points, away_points, is_playoff")
      .eq("league_id", id)
      .eq("week", week)
      .order("id"),
    supabase.rpc("league_week_scores", { p_league: id, p_week: week }),
    supabase.from("stat_weeks").select("is_final").eq("season", league.season).eq("week", week).maybeSingle(),
  ]);
  const err = e1 ?? e2 ?? e3;
  if (err) throw new Error(err.message);

  type ScoreRow = { fantasy_team_id: string; slot: string; player_id: number; points: number };
  const rows = (scores ?? []) as ScoreRow[];
  const playerIds = [...new Set(rows.map((r) => r.player_id))];
  const { data: players, error: e4 } = playerIds.length
    ? await supabase.from("players").select(PLAYER_SELECT).in("id", playerIds).returns<Player[]>()
    : { data: [] as Player[], error: null };
  if (e4) throw new Error(e4.message);
  const playerById = new Map((players ?? []).map((p) => [p.id, p]));

  const isFinal = !!sw?.is_final;
  const liveTotal = (teamId: string) =>
    rows.filter((r) => r.fantasy_team_id === teamId).reduce((s, r) => s + Number(r.points), 0);
  const total = (teamId: string, stored: number | null) => (isFinal && stored !== null ? Number(stored) : liveTotal(teamId));
  const teamName = (tid: string) => teams.find((t) => t.id === tid)?.name ?? "?";
  const lineupOf = (tid: string) =>
    SLOTS.map((slot) => {
      const r = rows.find((x) => x.fantasy_team_id === tid && x.slot === slot);
      return { slot, player: r ? playerById.get(r.player_id) : undefined, points: r ? Number(r.points) : 0 };
    });

  return (
    <>
      <BackLink href={`/leagues/${id}`}>{league.name}</BackLink>
      <LeagueTabs leagueId={id} active="matchups" myTeamId={myTeam?.id} drafted={league.draft_status === "done"} />

      <div className="mb-4 flex gap-1 overflow-x-auto pb-1">
        {Array.from({ length: weeks }, (_, i) => i + 1).map((w) => (
          <Link
            key={w}
            href={`/leagues/${id}/matchups?week=${w}`}
            className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-semibold ${
              w === week ? "bg-zinc-900 text-white" : "bg-white text-zinc-700 ring-1 ring-zinc-200"
            }`}
          >
            Wk {w}
          </Link>
        ))}
      </div>

      <p className="mb-4 text-sm text-zinc-600">
        Week {week} ·{" "}
        <span className={isFinal ? "font-semibold text-emerald-700" : "font-semibold text-amber-700"}>
          {isFinal ? "Final" : "Live / provisional"}
        </span>
        {!isFinal && " (updates as stats are entered)"}
      </p>

      {(matchups ?? []).length === 0 && (
        <Card>
          <p className="text-sm text-zinc-600">
            {week > (league.settings.regular_season_weeks ?? 8)
              ? "Playoff matchups are set once the regular season is finalized."
              : "No matchups this week."}
          </p>
        </Card>
      )}

      <div className="space-y-4">
        {(matchups ?? []).map((m) => {
          const h = total(m.home_team_id, m.home_points);
          const a = total(m.away_team_id, m.away_points);
          const mine = m.home_team_id === myTeam?.id || m.away_team_id === myTeam?.id;
          return (
            <Card key={m.id} className={mine ? "border-emerald-300" : ""}>
              {m.is_playoff && (
                <div className="mb-2 text-xs font-bold uppercase tracking-wide text-amber-700">
                  Playoffs{week === 10 || teams.length < 6 ? " · Championship" : " · Semifinal"}
                </div>
              )}
              <div className="mb-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                <div>
                  <div className="truncate font-semibold">{teamName(m.away_team_id)}</div>
                  <div className={`text-2xl font-bold ${a > h ? "text-emerald-700" : "text-zinc-900"}`}>{a.toFixed(2)}</div>
                </div>
                <div className="text-xs text-zinc-400">at</div>
                <div className="text-right">
                  <div className="truncate font-semibold">{teamName(m.home_team_id)}</div>
                  <div className={`text-2xl font-bold ${h > a ? "text-emerald-700" : "text-zinc-900"}`}>{h.toFixed(2)}</div>
                </div>
              </div>
              <details>
                <summary className="cursor-pointer text-sm font-medium text-emerald-700">Show lineups</summary>
                <div className="mt-3 grid grid-cols-2 gap-x-4 text-xs">
                  {[m.away_team_id, m.home_team_id].map((tid) => (
                    <ul key={tid} className="space-y-1">
                      {lineupOf(tid).map(({ slot, player, points }) => (
                        <li key={slot} className="flex items-center gap-1.5">
                          <span className="w-7 text-zinc-400">{SLOT_LABEL[slot]}</span>
                          {player ? <PosBadge pos={player.position} /> : null}
                          <span className="min-w-0 flex-1 truncate">{player?.full_name ?? <span className="text-zinc-400">Empty</span>}</span>
                          <span className="font-semibold tabular-nums">{points.toFixed(1)}</span>
                        </li>
                      ))}
                    </ul>
                  ))}
                </div>
              </details>
            </Card>
          );
        })}
      </div>
    </>
  );
}
