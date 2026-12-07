import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, manageableTeamIds, PLAYER_SELECT, type Player } from "@/lib/league";
import { Loading } from "@/components/ui";
import { LeagueTabs } from "@/components/league-tabs";
import { DraftRoom, type Pick } from "./draft-room";

export default function DraftPage(props: PageProps<"/leagues/[id]/draft">) {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 pt-6 pb-28 sm:px-6 sm:pb-8">
      <Suspense fallback={<Loading />}>
        <DraftContent params={props.params} />
      </Suspense>
    </main>
  );
}

async function DraftContent({ params }: { params: PageProps<"/leagues/[id]/draft">["params"] }) {
  const { id } = await params;
  const profile = await requireProfile(`/leagues/${id}/draft`);
  const data = await getLeague(id);
  if (!data) notFound();
  const { league, teams } = data;
  if (league.draft_status === "not_started") redirect(`/leagues/${id}`);

  const supabase = await createClient();
  const [{ data: picks, error: e1 }, { data: players, error: e2 }] = await Promise.all([
    supabase
      .from("draft_picks")
      .select("overall_pick, round, fantasy_team_id, player_id")
      .eq("league_id", id)
      .order("overall_pick")
      .returns<Pick[]>(),
    supabase
      .from("players")
      .select(PLAYER_SELECT)
      .eq("season", league.season)
      .neq("status", "released")
      .order("position")
      .order("full_name")
      .returns<Player[]>(),
  ]);

  if (e1 || e2) throw new Error(`Couldn't load the draft: ${(e1 ?? e2)!.message}`);

  return (
    <>
      <LeagueTabs
        leagueId={id}
        active={league.draft_status === "in_progress" ? "draft" : "overview"}
        myTeamId={teams.find((t) => t.owner_id === profile.id)?.id}
        drafted={league.draft_status === "done"}
        drafting={league.draft_status === "in_progress"}
      />
      <DraftRoom
        leagueId={id}
        status={league.draft_status}
        teams={teams.map((t) => ({ id: t.id, name: t.name, draft_slot: t.draft_slot ?? 0 }))}
        picks={picks ?? []}
        players={players ?? []}
        myTeamIds={manageableTeamIds(league, teams, profile.id)}
        ownTeamId={teams.find((t) => t.owner_id === profile.id)?.id ?? null}
        isCommish={league.commissioner_id === profile.id}
        positionMax={league.settings.position_max ?? {}}
      />
    </>
  );
}
