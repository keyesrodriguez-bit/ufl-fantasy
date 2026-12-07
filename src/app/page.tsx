import { Suspense } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { Card, H1, Loading, Page, btn, btnGhost } from "@/components/ui";

export default function Home() {
  return (
    <Page>
      <Suspense fallback={<Loading />}>
        <HomeContent />
      </Suspense>
    </Page>
  );
}

const STATUS: Record<string, string> = {
  not_started: "Waiting to draft",
  in_progress: "Drafting now",
  done: "Season mode",
};

async function HomeContent() {
  const profile = await getProfile();

  if (!profile) {
    return (
      <div className="py-10 text-center">
        <p className="text-sm font-semibold uppercase tracking-widest text-emerald-600">Spring 2027</p>
        <h1 className="mt-2 text-4xl font-extrabold tracking-tight">UFL Fantasy</h1>
        <p className="mx-auto mt-3 max-w-md text-zinc-600">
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
  const { data: leagues, error } = await supabase
    .from("leagues")
    .select("id, name, season, draft_status, max_teams, fantasy_teams!fantasy_teams_league_id_fkey(count)")
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Couldn't load your leagues: ${error.message}`);

  return (
    <>
      <H1 sub={`Signed in as ${profile.display_name}`}>Your leagues</H1>
      <div className="mb-6 flex flex-wrap gap-3">
        <Link href="/leagues/new" className={btn}>
          Create a league
        </Link>
        <Link href="/join" className={btnGhost}>
          Join with a code
        </Link>
      </div>
      {leagues && leagues.length > 0 ? (
        <div className="space-y-3">
          {leagues.map((l) => {
            const count = (l.fantasy_teams as unknown as { count: number }[])[0]?.count ?? 0;
            return (
              <Link key={l.id} href={`/leagues/${l.id}`} className="block">
                <Card className="transition hover:border-emerald-300">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold">{l.name}</div>
                      <div className="text-sm text-zinc-500">
                        {l.season === 2026 ? "2026 dry run" : `${l.season} season`} · {count}/{l.max_teams} teams
                      </div>
                    </div>
                    <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-700">
                      {STATUS[l.draft_status] ?? l.draft_status}
                    </span>
                  </div>
                </Card>
              </Link>
            );
          })}
        </div>
      ) : (
        <Card>
          <p className="text-sm text-zinc-600">
            You&apos;re not in a league yet. Create one and send your friends the invite code, or join with a code
            someone sent you.
          </p>
        </Card>
      )}
    </>
  );
}
