import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { getLeague } from "@/lib/league";
import { getActivity } from "@/lib/activity-server";
import { ActivityFeed } from "@/components/activity-feed";
import { LeagueTabs } from "@/components/league-tabs";
import { BackLink, Card, H1, Loading, Page } from "@/components/ui";

type Props = PageProps<"/leagues/[id]/activity">;

export default function ActivityPage(props: Props) {
  return (
    <Page>
      <Suspense fallback={<Loading />}>
        <ActivityContent params={props.params} />
      </Suspense>
    </Page>
  );
}

async function ActivityContent({ params }: Pick<Props, "params">) {
  const { id } = await params;
  const profile = await requireProfile(`/leagues/${id}/activity`);
  const data = await getLeague(id);
  if (!data) notFound();
  const { league, teams } = data;
  const myTeam = teams.find((t) => t.owner_id === profile.id);
  const { events, players } = await getActivity(id);
  const teamName = (tid: string) => teams.find((t) => t.id === tid)?.name ?? "?";
  return (
    <>
      <BackLink href={`/leagues/${id}`}>{league.name}</BackLink>
      <H1 sub="Every waiver claim, drop and trade, newest first.">League activity</H1>
      <LeagueTabs leagueId={id} active="overview" myTeamId={myTeam?.id} drafted={league.draft_status === "done"} />
      <Card>
        <ActivityFeed leagueId={id} events={events} players={players} teamName={teamName} />
      </Card>
    </>
  );
}
