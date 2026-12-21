import { Suspense } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import type { League } from "@/lib/league";
import { getCurrentWeek, getWeekBoard, orient } from "@/lib/scoreboard";
import { Card, H1, H2, Loading, Page, StatusPill, btn, btnGhost, fmt } from "@/components/ui";

const PHASE_NOTE = { final: " · Final", unofficial: " · Unofficial", awaiting: " · Awaiting stats", live: "", upcoming: "" } as const;

export default function Home() {
  return (
    <Page>
      <Suspense fallback={<Loading />}>
        <HomeContent />
      </Suspense>
    </Page>
  );
}

async function HomeContent() {
  const profile = await getProfile();

  if (!profile) {
    return (
      <div className="py-12 text-center">
        <p className="inline-block rounded-sm bg-live px-2 py-0.5 font-display text-sm font-bold uppercase tracking-[0.12em] text-white">Spring 2027</p>
        <h1 className="mt-3 font-display text-5xl font-extrabold tracking-[0.02em] sm:text-6xl">
          UFL <span className="text-brand">FANTASY</span>
        </h1>
        <p className="mx-auto mt-3 max-w-md text-muted">
          Redraft, head-to-head fantasy football for the United Football League. Draft week: March 22–25, 2027.
        </p>
        <div className="mt-8 flex justify-center gap-3">
          <Link href="/login?mode=signup" className={btn}>
            Create account
          </Link>
          <Link href="/login" className={btnGhost}>
            Sign in
          </Link>
        </div>
      </div>
    );
  }

  const supabase = await createClient();
  // "fantasy_teams!fantasy_teams_league_id_fkey": leagues and teams are linked several ways
  // (directly, and through draft picks / rosters / matchups), so name the exact link.
  const [{ data: leagues, error }, { data: teams, error: tErr }] = await Promise.all([
    supabase
      .from("leagues")
      .select("id, name, season, draft_status, max_teams, settings, fantasy_teams!fantasy_teams_league_id_fkey(count)")
      .order("created_at", { ascending: false }),
    supabase.from("fantasy_teams").select("id, name, league_id, owner_id"),
  ]);
  if (error) throw new Error(`Couldn't load your leagues: ${error.message}`);
  if (tErr) throw new Error(`Couldn't load your teams: ${tErr.message}`);

  const nameOf = (tid: string) => teams?.find((t) => t.id === tid)?.name ?? "?";

  // This week's score for each league that's in season.
  const snapshots = await Promise.all(
    (leagues ?? []).map(async (l) => {
      if (l.draft_status !== "done") return null;
      const mine = teams?.find((t) => t.league_id === l.id && t.owner_id === profile.id);
      if (!mine) return null;
      const week = await getCurrentWeek(l.id);
      const board = await getWeekBoard(l as unknown as League, week);
      const m = board.matchups.find((x) => x.home_team_id === mine.id || x.away_team_id === mine.id);
      if (!m) return { week, bye: true as const };
      const o = orient(m, mine.id);
      return {
        week,
        bye: false as const,
        me: nameOf(o.leftId),
        them: nameOf(o.rightId),
        mePts: o.leftPts,
        themPts: o.rightPts,
        status: board.phase,
        left: board.leftToPlay(o.leftId),
      };
    }),
  );

  return (
    <>
      <H1 sub={`Signed in as ${profile.display_name}`}>Your leagues</H1>

      {leagues && leagues.length > 0 ? (
        <div className="space-y-3">
          {leagues.map((l, i) => {
            const count = (l.fantasy_teams as unknown as { count: number }[])[0]?.count ?? 0;
            const snap = snapshots[i];
            return (
              <Link key={l.id} href={snap && !snap.bye ? `/leagues/${l.id}/matchups` : `/leagues/${l.id}`} className="group block">
                <Card className="transition-colors group-hover:border-brand/40">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{l.name}</div>
                      <div className="text-sm text-muted">
                        {l.season === 2026 ? "2026 dry run" : `${l.season} season`} · {count}/{l.max_teams} teams
                      </div>
                    </div>
                    {l.draft_status === "not_started" && <StatusPill tone="muted">Waiting to draft</StatusPill>}
                    {l.draft_status === "in_progress" && <StatusPill tone="live">Drafting now</StatusPill>}
                    {snap && <StatusPill tone={snap.bye ? "muted" : snap.status === "live" ? "live" : snap.status === "final" ? "final" : "muted"}>Week {snap.week}{snap.bye ? " · Bye" : PHASE_NOTE[snap.status]}</StatusPill>}
                  </div>

                  {snap && !snap.bye && (
                    <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 rounded-card bg-ink px-4 py-3 text-white">
                      <div className="min-w-0">
                        <div className="truncate text-xs text-ink-muted">You · {snap.me}</div>
                        <div className={`numeral text-3xl font-extrabold leading-none ${snap.mePts < snap.themPts ? "text-[#c9d3e3]" : ""}`}>{fmt(snap.mePts)}</div>
                      </div>
                      <div className="text-center text-[11px] text-ink-muted">
                        {snap.status === "upcoming" ? "vs" : snap.left > 0 ? `${snap.left} left` : "vs"}
                      </div>
                      <div className="min-w-0 text-right">
                        <div className="truncate text-xs text-ink-muted">{snap.them}</div>
                        <div className={`numeral text-3xl font-extrabold leading-none ${snap.themPts < snap.mePts ? "text-[#c9d3e3]" : ""}`}>{fmt(snap.themPts)}</div>
                      </div>
                    </div>
                  )}
                </Card>
              </Link>
            );
          })}
        </div>
      ) : (
        <Card>
          <p className="text-sm text-muted">
            You&apos;re not in a league yet. Create one and send your friends the invite code, or join with a code
            someone sent you.
          </p>
        </Card>
      )}

      <div className="mt-8">
        <H2>Start or join</H2>
        <div className="flex flex-wrap gap-3">
          <Link href="/leagues/new" className={btn}>
            Create a league
          </Link>
          <Link href="/join" className={btnGhost}>
            Join with a code
          </Link>
        </div>
      </div>
    </>
  );
}
