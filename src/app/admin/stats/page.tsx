import { Suspense } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { FIELDS_BY_POS, STAT_LABEL, type StatField } from "@/lib/stats";
import { ActionForm } from "@/components/action-form";
import { BackLink, Card, H1, H2, Loading, Page, PosBadge, btn, btnGhost } from "@/components/ui";
import { AdminNav, SeasonWeekPicker } from "../admin-nav";
import { finalizeWeek, saveTeamStats, unfinalizeWeek } from "../stats-actions";
import { BoxScoreImport } from "./box-score-import";
import { FoxWeekImport } from "./fox-week-import";

type Props = PageProps<"/admin/stats">;

export default function StatsPage(props: Props) {
  return (
    <Page>
      <BackLink href="/">Home</BackLink>
      <H1 sub="Box scores come in by themselves after each game. Check anything flagged, then finalize the week to lock scores in.">
        Stats &amp; finalize
      </H1>
      <AdminNav active="/admin/stats" />
      <Suspense fallback={<Loading />}>
        <StatsContent searchParams={props.searchParams} />
      </Suspense>
    </Page>
  );
}

const POS_ORDER = ["QB", "RB", "WR", "TE", "K", "DST"];
type GameRow = {
  id: number;
  home_team_id: number;
  away_team_id: number;
  home_score: number | null;
  away_score: number | null;
  auto: { saved_at: string | null; players: number | null; problem: string | null; notes: string[] } | null;
};
type Row = Record<StatField, number | null> & { player_id: number };

async function StatsContent({ searchParams }: { searchParams: Props["searchParams"] }) {
  const profile = await requireProfile("/admin/stats");
  if (!profile.is_admin) return <Card>This page is for the site admin.</Card>;
  const sp = await searchParams;
  const supabase = await createClient();

  const { data: allTeams, error: e1 } = await supabase.from("ufl_teams").select("id, season, name, abbrev").order("name");
  if (e1) throw new Error(e1.message);
  const seasons = [...new Set((allTeams ?? []).map((t) => t.season))].sort();
  const season = Number(sp.season) || seasons[seasons.length - 1] || 2026;
  const week = Math.min(10, Math.max(1, Number(sp.week) || 1));
  const teams = (allTeams ?? []).filter((t) => t.season === season);
  const teamId = Number(sp.team) || teams[0]?.id;
  const team = teams.find((t) => t.id === teamId);

  const [{ data: players, error: e2 }, { data: statRows, error: e3 }, { data: sw, error: e4 }, { data: games, error: e5 }] =
    await Promise.all([
      supabase
        .from("players")
        .select("id, full_name, position, is_test")
        .eq("season", season)
        .eq("ufl_team_id", teamId ?? -1)
        .neq("status", "released")
        .order("full_name"),
      supabase.from("player_week_stats").select("*").eq("season", season).eq("week", week),
      supabase.from("stat_weeks").select("is_final").eq("season", season).eq("week", week).maybeSingle(),
      supabase
        .from("ufl_games")
        .select("id, home_team_id, away_team_id, home_score, away_score, auto:autoscore_log!autoscore_log_game_id_fkey(saved_at, players, problem, notes)")
        .eq("season", season)
        .eq("week", week)
        .order("kickoff_at")
        .returns<GameRow[]>(),
    ]);
  const err = e2 ?? e3 ?? e4 ?? e5;
  if (err) throw new Error(err.message);

  const stats = new Map((statRows as Row[] | null ?? []).map((r) => [r.player_id, r]));
  const entered = new Set((statRows as Row[] | null ?? []).map((r) => r.player_id));
  const isFinal = !!sw?.is_final;

  // Default DST points allowed from the game's final score, if entered.
  const game = (games ?? []).find((g) => g.home_team_id === teamId || g.away_team_id === teamId);
  const oppScore = game ? (game.home_team_id === teamId ? game.away_score : game.home_score) : null;

  const sorted = [...(players ?? [])].sort(
    (a, b) => POS_ORDER.indexOf(a.position) - POS_ORDER.indexOf(b.position) || a.full_name.localeCompare(b.full_name),
  );

  return (
    <>
      <SeasonWeekPicker base="/admin/stats" season={season} week={week} seasons={seasons} extra={teamId ? `&team=${teamId}` : ""} />

      {/* Finalize */}
      <Card className="mb-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-semibold">
              {season} Week {week}:{" "}
              <span className={isFinal ? "text-brand" : "text-warn"}>{isFinal ? "Final" : "Provisional"}</span>
            </div>
            <div className="text-sm text-muted">
              {isFinal
                ? "Scores are locked into matchups and standings. Fixed a stat? Save it, then finalize again."
                : "Finalize after every game's stats are in. That locks matchup scores, updates standings and the waiver order, and sets playoffs after week 8."}
            </div>
          </div>
          <div className="flex gap-2">
            <ActionForm
              action={finalizeWeek}
              submitLabel={isFinal ? "Re-finalize" : `Finalize week ${week}`}
              pendingLabel="Finalizing…"
              buttonClassName={btn}
              className="space-y-1"
            >
              <input type="hidden" name="season" value={season} />
              <input type="hidden" name="week" value={week} />
            </ActionForm>
            {isFinal && (
              <ActionForm action={unfinalizeWeek} submitLabel="Reopen" buttonClassName={btnGhost} className="space-y-1">
                <input type="hidden" name="season" value={season} />
                <input type="hidden" name="week" value={week} />
              </ActionForm>
            )}
          </div>
        </div>
      </Card>

      {(games ?? []).some((g) => g.auto) && (
        <Card className="mb-5">
          <H2>Automatic import</H2>
          <ul className="space-y-3 text-sm">
            {(games ?? []).map((g) => {
              if (!g.auto) return null;
              const abbr = (tid: number) => teams.find((t) => t.id === tid)?.abbrev ?? "?";
              return (
                <li key={g.id}>
                  <div className="font-semibold">
                    {abbr(g.away_team_id)} @ {abbr(g.home_team_id)}:{" "}
                    {g.auto.saved_at ? (
                      <span className="text-brand">{g.auto.players} players saved</span>
                    ) : (
                      <span className="text-warn">not in yet{g.auto.problem ? ` (${g.auto.problem})` : ""}</span>
                    )}
                  </div>
                  {g.auto.notes.length > 0 && (
                    <ul className="mt-1 list-disc pl-5 text-xs text-muted">
                      {g.auto.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-muted">
            Runs every 30 minutes once a game should be over, and never changes stats you typed. PATs, field-goal distances, conversions,
            safeties and blocked kicks come from the play-by-play. Anything it couldn&apos;t settle is listed above.
          </p>
        </Card>
      )}

      <FoxWeekImport key={`fox-${season}-${week}`} season={season} week={week} />

      {/* Team picker */}
      <div className="mb-4 flex flex-wrap gap-1">
        {teams.map((t) => (
          <Link
            key={t.id}
            href={`/admin/stats?season=${season}&week=${week}&team=${t.id}`}
            className={`rounded-md px-3 py-1.5 text-sm font-semibold ${
              t.id === teamId ? "bg-ink text-white" : "bg-surface text-ink ring-1 ring-line"
            }`}
          >
            {t.abbrev}
          </Link>
        ))}
      </div>

      {team && sorted.length > 0 && (
        <BoxScoreImport
          key={`${team.id}-${week}`}
          sheet={sorted.map((p) => ({ id: p.id, full_name: p.full_name, position: p.position }))}
          teamName={team.name}
          abbrev={team.abbrev}
        />
      )}
      {team && (
        <Card>
          <H2>
            {team.name} · Week {week}
          </H2>
          {sorted.length === 0 ? (
            <p className="text-sm text-muted">No players for this team yet. Import them on the Players &amp; teams tab.</p>
          ) : (
            <ActionForm action={saveTeamStats} submitLabel="Save stats" buttonClassName={btn}>
              <input type="hidden" name="season" value={season} />
              <input type="hidden" name="week" value={week} />
              <input type="hidden" name="player_ids" value={sorted.map((p) => p.id).join(",")} />
              <p className="text-xs text-muted">
                Leave a player blank if he didn&apos;t play: he gets no stats, so it won&apos;t count as a 0. Count overtime-shootout conversions as 2-pt conversions. Players marked{" "}
                <span className="font-semibold text-brand">●</span> already have stats saved this week.
              </p>
              {POS_ORDER.map((pos) => {
                const group = sorted.filter((p) => p.position === pos);
                if (group.length === 0) return null;
                const fields = FIELDS_BY_POS[pos];
                return (
                  <div key={pos} className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-xs">
                      <thead>
                        <tr className="text-left text-muted">
                          <th className="w-48 py-1 pr-2">
                            <PosBadge pos={pos} />
                          </th>
                          {fields.map((f) => (
                            <th key={f} className="px-1 py-1 font-medium">
                              {STAT_LABEL[f]}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {group.map((p) => {
                          const s = stats.get(p.id);
                          return (
                            <tr key={p.id} className="border-t border-line-soft">
                              <td className="py-1 pr-2 text-sm">
                                {entered.has(p.id) && <span className="mr-1 text-brand">●</span>}
                                {p.full_name}
                              </td>
                              {fields.map((f) => {
                                const val = s ? s[f] : f === "points_allowed" ? oppScore : null;
                                return (
                                  <td key={f} className="px-1 py-1">
                                    <input
                                      name={`${p.id}.${f}`}
                                      type="number"
                                      step={f === "sacks" ? "0.5" : "1"}
                                      inputMode="numeric"
                                      defaultValue={val === null || val === undefined || (val === 0 && f !== "points_allowed") ? "" : val}
                                      placeholder="0"
                                      className="w-16 rounded border border-line px-1.5 py-1 text-sm"
                                    />
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
              })}
            </ActionForm>
          )}
        </Card>
      )}
    </>
  );
}
