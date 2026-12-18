import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { formatEastern } from "@/lib/time";
import { ActionForm } from "@/components/action-form";
import { BackLink, Card, H1, H2, Loading, Page, btn, btnDanger, btnGhost, input, label } from "@/components/ui";
import { AdminNav, SeasonWeekPicker } from "../admin-nav";
import { addGame, deleteGame, saveGameScore } from "../stats-actions";
import { ScheduleImport } from "./schedule-import";
import { getGameWeather } from "@/lib/weather-server";
import { weatherFactor, weatherLabel } from "@/lib/weather";

type Props = PageProps<"/admin/games">;

export default function GamesPage(props: Props) {
  return (
    <Page>
      <BackLink href="/">Home</BackLink>
      <H1 sub="Kickoff times lock lineups and roster moves. Final scores feed DST points allowed.">UFL games</H1>
      <AdminNav active="/admin/games" />
      <Suspense fallback={<Loading />}>
        <GamesContent searchParams={props.searchParams} />
      </Suspense>
    </Page>
  );
}

async function GamesContent({ searchParams }: { searchParams: Props["searchParams"] }) {
  const profile = await requireProfile("/admin/games");
  if (!profile.is_admin) return <Card>This page is for the site admin.</Card>;
  const sp = await searchParams;
  const supabase = await createClient();

  const { data: allTeams, error: e1 } = await supabase.from("ufl_teams").select("id, season, name, abbrev").order("name");
  if (e1) throw new Error(e1.message);
  const seasons = [...new Set((allTeams ?? []).map((t) => t.season))].sort();
  const season = Number(sp.season) || seasons[seasons.length - 1] || 2026;
  const week = Math.min(10, Math.max(1, Number(sp.week) || 1));
  const teams = (allTeams ?? []).filter((t) => t.season === season);
  const abbr = new Map(teams.map((t) => [t.id, t.abbrev]));

  const { data: games, error: e2 } = await supabase
    .from("ufl_games")
    .select("id, week, home_team_id, away_team_id, kickoff_at, home_score, away_score, is_final")
    .eq("season", season)
    .eq("week", week)
    .order("kickoff_at");
  if (e2) throw new Error(e2.message);
  const wx = await getGameWeather(
    (games ?? []).map((g) => ({ id: g.id, kickoff_at: g.kickoff_at, home: abbr.get(g.home_team_id) ?? "", away: abbr.get(g.away_team_id) ?? "", is_final: g.is_final })),
  );
  const effect = (id: number) => {
    const f = weatherFactor(wx[id] ?? null);
    const pct = (m: number) => `${m >= 1 ? "+" : "−"}${Math.round(Math.abs(m - 1) * 100)}%`;
    const parts = [
      f.QB !== 1 && `QB/WR/TE ${pct(f.QB)}`,
      f.K !== 1 && `K ${pct(f.K)}`,
      f.RB !== 1 && `RB ${pct(f.RB)}`,
      f.DST !== 1 && `DST ${pct(f.DST)}`,
    ].filter(Boolean);
    return parts.length ? parts.join(", ") : "no projection change";
  };

  return (
    <>
      <SeasonWeekPicker base="/admin/games" season={season} week={week} seasons={seasons} />

      <Card className="mb-5">
        <H2>
          {season} · Week {week} games
        </H2>
        {(games ?? []).length === 0 && <p className="text-sm text-muted">No games entered for this week yet.</p>}
        <ul className="divide-y divide-line-soft">
          {(games ?? []).map((g) => (
            <li key={g.id} className="py-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">
                    {abbr.get(g.away_team_id)} at {abbr.get(g.home_team_id)}
                    {g.is_final && <span className="ml-2 rounded bg-ground px-1.5 py-0.5 text-xs text-muted">Final</span>}
                  </div>
                  <div className="text-xs text-muted">{formatEastern(g.kickoff_at)}</div>
                  {!g.is_final && (
                    <div className="text-xs text-muted">
                      {wx[g.id] ? `Weather: ${weatherLabel(wx[g.id])} (${effect(g.id)})` : "Weather: no forecast (more than ~15 days out, or unavailable)"}
                    </div>
                  )}
                </div>
                <ActionForm action={deleteGame} submitLabel="Delete" pendingLabel="…" buttonClassName={btnDanger} className="" confirmText={`Delete ${abbr.get(g.away_team_id)} at ${abbr.get(g.home_team_id)}? Its kickoff and final score are removed.`}>
                  <input type="hidden" name="game_id" value={g.id} />
                </ActionForm>
              </div>
              <ActionForm action={saveGameScore} submitLabel="Save score" buttonClassName={btnGhost} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="game_id" value={g.id} />
                <div className="w-24">
                  <label className="text-xs text-muted">{abbr.get(g.away_team_id)}</label>
                  <input name="away_score" type="number" min={0} defaultValue={g.away_score ?? ""} className={input} />
                </div>
                <div className="w-24">
                  <label className="text-xs text-muted">{abbr.get(g.home_team_id)}</label>
                  <input name="home_score" type="number" min={0} defaultValue={g.home_score ?? ""} className={input} />
                </div>
              </ActionForm>
            </li>
          ))}
        </ul>
      </Card>

      {teams.length >= 2 && (
        <Card className="mb-5">
          <H2>Paste the {season} schedule</H2>
          <ScheduleImport season={season} teams={teams.map((t) => t.abbrev)} />
        </Card>
      )}

      <Card>
        <H2>Add a game</H2>
        {teams.length < 2 ? (
          <p className="text-sm text-muted">Add this season&apos;s UFL teams first (Players &amp; teams tab).</p>
        ) : (
          <ActionForm action={addGame} submitLabel="Add game" buttonClassName={btn} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="season" value={season} />
            <input type="hidden" name="week" value={week} />
            <div>
              <label className={label}>Away team</label>
              <select name="away_team_id" className={input} required>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={label}>Home team</label>
              <select name="home_team_id" className={input} required defaultValue={teams[1]?.id}>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={label}>Kickoff (Eastern time)</label>
              <input name="kickoff" type="datetime-local" required className={`${input} max-w-xs`} />
            </div>
          </ActionForm>
        )}
      </Card>
    </>
  );
}
