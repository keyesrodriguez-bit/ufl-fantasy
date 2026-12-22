import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, manageableTeamIds, PLAYER_SELECT, type Player } from "@/lib/league";
import { getSeasonPoints } from "@/lib/scoreboard";
import { rankPlayers } from "@/lib/rankings";
import { moveConflicts, totalMoves } from "@/lib/moves";
import { getMoveCounts } from "@/lib/moves-server";
import { getWaiverWire } from "@/lib/waivers-server";
import { claimRuns } from "@/lib/waivers";
import { LeagueTabs } from "@/components/league-tabs";
import { BackLink, Card, H1, H2, Loading, Page, btnGhost, chip } from "@/components/ui";
import { OFFER_SELECT, OfferCard, type Offer } from "../trades/offer-card";
import type { TPlayer } from "../trades/trade-ui";
import { PendingClaims } from "./claims-ui";
import { CLAIM_SELECT, ClaimResults, type Claim } from "./claim-results";

type Props = PageProps<"/leagues/[id]/moves">;

export default function MovesPage(props: Props) {
  return (
    <Page>
      <Suspense fallback={<Loading />}>
        <MovesContent params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </Page>
  );
}

const SENT: Record<string, string> = {
  claim: "Claim submitted. You'll see when it runs below.",
  trade: "Offer sent. You'll see it here until they answer.",
};

/** Everything a team has in motion: waiver claims, offers it sent, offers it has to answer. */
async function MovesContent({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const { id } = await params;
  const sp = await searchParams;
  const profile = await requireProfile(`/leagues/${id}/moves`);
  const data = await getLeague(id);
  if (!data) notFound();
  const { league, teams } = data;
  const myTeam = teams.find((t) => t.owner_id === profile.id);
  const manageable = manageableTeamIds(league, teams, profile.id);
  const teamId = typeof sp.team === "string" && manageable.includes(sp.team) ? sp.team : (myTeam?.id ?? manageable[0]);
  const teamName = (tid: string) => teams.find((t) => t.id === tid)?.name ?? "?";
  const drafted = league.draft_status === "done";

  if (!drafted || !teamId) {
    return (
      <>
        <BackLink href={`/leagues/${id}`}>{league.name}</BackLink>
        <H1>Pending moves</H1>
        <LeagueTabs leagueId={id} active="team" myTeamId={myTeam?.id} drafted={drafted} drafting={league.draft_status === "in_progress"} />
        <Card>
          <p className="text-sm text-muted">{drafted ? "You don't run a team in this league." : "Roster moves open after the draft."}</p>
        </Card>
      </>
    );
  }

  const supabase = await createClient();
  const [r1, r2, r3, season, counts, wire] = await Promise.all([
    supabase.from("players").select(PLAYER_SELECT).eq("season", league.season).returns<Player[]>(),
    supabase.from("waiver_claims").select(CLAIM_SELECT).eq("fantasy_team_id", teamId).order("week", { ascending: false }).order("team_rank").returns<Claim[]>(),
    supabase
      .from("trade_offers")
      .select(OFFER_SELECT)
      .eq("league_id", id)
      .eq("status", "pending")
      .or(`from_team_id.eq.${teamId},to_team_id.eq.${teamId}`)
      .order("id", { ascending: false })
      .returns<Offer[]>(),
    getSeasonPoints(id),
    getMoveCounts(id, manageable),
    getWaiverWire(id, teamId),
  ]);
  const err = r1.error ?? r2.error ?? r3.error;
  if (err) throw new Error(`Couldn't load your pending moves: ${err.message}`);

  const pool = r1.data ?? [];
  const ranks = rankPlayers(pool.filter((p) => p.status !== "released"), season);
  const players = new Map<number, TPlayer>(
    pool.map((p) => [
      p.id,
      {
        id: p.id,
        name: p.full_name,
        position: p.position,
        abbrev: p.ufl_team?.abbrev ?? "FA",
        ppg: season[p.id]?.avg ?? null,
        rank: ranks[p.id]?.label ?? null,
        onBlock: false,
      },
    ]),
  );
  const name = (pid: number) => players.get(pid)?.name ?? "Unknown player";
  const claims = (r2.data ?? []).filter((c) => c.status === "pending");
  const results = (r2.data ?? []).filter((c) => c.status !== "pending").slice(0, 8);
  const sent = (r3.data ?? []).filter((o) => o.from_team_id === teamId);
  const received = (r3.data ?? []).filter((o) => o.to_team_id === teamId);

  const warnings = moveConflicts(
    [
      ...claims.map((c, i) => ({
        key: `claim-${c.id}`,
        label: `claim #${i + 1} (for ${name(c.add_player_id)})`,
        out: c.drop_player_id === null ? [] : [c.drop_player_id],
      })),
      ...sent.map((o) => ({ key: `offer-${o.id}`, label: `your offer to ${teamName(o.to_team_id)}`, out: o.give_players })),
      ...received.map((o) => ({ key: `offer-${o.id}`, label: `the offer from ${teamName(o.from_team_id)}`, out: o.get_players })),
    ],
    name,
  );
  const claimIds = new Set(claims.flatMap((c) => [c.add_player_id, ...(c.drop_player_id === null ? [] : [c.drop_player_id])]));
  const claimPlayers = Object.fromEntries(
    [...claimIds].flatMap((pid) => {
      const p = players.get(pid);
      return p ? [[pid, { name: p.name, position: p.position, meta: [p.abbrev, p.rank].filter(Boolean).join(" · ") }]] : [];
    }),
  );
  const now = new Date().getTime();
  const runs = Object.fromEntries(claims.flatMap((c) => (wire[c.add_player_id] ? [[c.id, claimRuns(wire[c.add_player_id], now)]] : [])));
  const note = typeof sp.sent === "string" && claims.length + sent.length > 0 ? SENT[sp.sent] : undefined;
  const count = (n: number) => <span className="text-xs text-muted">{n}</span>;

  return (
    <>
      <BackLink href={`/leagues/${id}/team/${teamId}`}>{teamName(teamId)}</BackLink>
      <H1 sub="Every waiver claim and trade offer you have open.">Pending moves</H1>
      <LeagueTabs leagueId={id} active="team" myTeamId={myTeam?.id} drafted />

      {manageable.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-1 text-sm">
          <span className="mr-1 self-center text-muted">Acting for:</span>
          {manageable.map((tid) => (
            <Link key={tid} href={`/leagues/${id}/moves?team=${tid}`} aria-current={tid === teamId ? "page" : undefined} className={chip(tid === teamId)}>
              {teamName(tid)} ({totalMoves(counts[tid])})
            </Link>
          ))}
        </div>
      )}

      {note && (
        <p role="status" className="mb-4 rounded-card border border-brand/50 bg-brand-soft px-4 py-3 text-sm font-medium text-brand">
          {note}
        </p>
      )}

      {received.length > 0 && (
        <Card className="mb-5">
          <H2 aside={count(received.length)}>Trade offers to answer</H2>
          <ul className="space-y-3">
            {received.map((o) => (
              <OfferCard key={o.id} leagueId={id} offer={o} mode="incoming" viewAs={teamId} teamName={teamName} players={players} warnings={warnings[`offer-${o.id}`]} />
            ))}
          </ul>
        </Card>
      )}

      <Card className="mb-5">
        <H2 aside={count(claims.length)}>Waiver claims</H2>
        {claims.length > 0 ? (
          <>
            <PendingClaims
              leagueId={id}
              claims={claims}
              players={claimPlayers}
              runs={runs}
              warnings={Object.fromEntries(claims.map((c) => [c.id, warnings[`claim-${c.id}`] ?? []]))}
            />
            <p className="mt-3 text-xs text-muted">
              Worst team picks first.{claims.length > 1 && " Your #1 claim is tried first each round."}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted">No waiver claims in.</p>
        )}
        <Link href={`/leagues/${id}/players?team=${teamId}`} className={`${btnGhost} mt-3`}>
          Find a player to add
        </Link>
      </Card>

      <Card className="mb-5">
        <H2 aside={count(sent.length)}>Trade offers you sent</H2>
        {sent.length > 0 ? (
          <ul className="space-y-3">
            {sent.map((o) => (
              <OfferCard key={o.id} leagueId={id} offer={o} mode="outgoing" viewAs={teamId} teamName={teamName} players={players} warnings={warnings[`offer-${o.id}`]} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No trade offers out.</p>
        )}
        <Link href={`/leagues/${id}/trades#propose`} className={`${btnGhost} mt-3`}>
          Propose a trade
        </Link>
      </Card>

      <ClaimResults claims={results} name={name} />
    </>
  );
}
