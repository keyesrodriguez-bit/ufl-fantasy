import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, manageableTeamIds, PLAYER_SELECT, type Player } from "@/lib/league";
import { getSeasonPoints } from "@/lib/scoreboard";
import { rankPlayers } from "@/lib/rankings";
import { LeagueTabs } from "@/components/league-tabs";
import { BackLink, Card, H1, H2, Loading, Page, PosBadge, StatusPill } from "@/components/ui";
import { BlockToggles, OfferActions, ProposeLink, TradeBuilder, type TPlayer, type TTeam } from "./trade-ui";

type Props = PageProps<"/leagues/[id]/trades">;

export default function TradesPage(props: Props) {
  return (
    <Page>
      <Suspense fallback={<Loading />}>
        <TradesContent params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </Page>
  );
}

type Offer = {
  id: number;
  from_team_id: string;
  to_team_id: string;
  give_players: number[];
  get_players: number[];
  message: string | null;
  status: string;
  note: string | null;
  created_at: string;
  responded_at: string | null;
};

const STATUS_TONE: Record<string, "brand" | "muted" | "danger" | "warn" | "final"> = {
  accepted: "final",
  rejected: "danger",
  cancelled: "muted",
  vetoed: "warn",
  failed: "muted",
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

async function TradesContent({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const { id } = await params;
  const sp = await searchParams;
  const profile = await requireProfile(`/leagues/${id}/trades`);
  const data = await getLeague(id);
  if (!data) notFound();
  const { league, teams } = data;
  const myTeam = teams.find((t) => t.owner_id === profile.id);
  const isCommish = league.commissioner_id === profile.id;
  const manageable = manageableTeamIds(league, teams, profile.id);
  const teamName = (tid: string) => teams.find((t) => t.id === tid)?.name ?? "?";

  if (league.draft_status !== "done") {
    return (
      <>
        <BackLink href={`/leagues/${id}`}>{league.name}</BackLink>
        <H1>Trades</H1>
        <Card>
          <p className="text-sm text-muted">Trades open after the draft.</p>
        </Card>
      </>
    );
  }

  const supabase = await createClient();
  const [spots, offers, season, pool] = await Promise.all([
    supabase
      .from("roster_spots")
      .select(`fantasy_team_id, on_block, player:players!roster_spots_player_id_fkey(${PLAYER_SELECT})`)
      .eq("league_id", id)
      .returns<{ fantasy_team_id: string; on_block: boolean; player: Player }[]>(),
    supabase
      .from("trade_offers")
      .select("id, from_team_id, to_team_id, give_players, get_players, message, status, note, created_at, responded_at")
      .eq("league_id", id)
      .order("id", { ascending: false })
      .limit(60)
      .returns<Offer[]>(),
    getSeasonPoints(id),
    supabase.from("players").select("id, position, full_name").eq("season", league.season).neq("status", "released"),
  ]);
  const err = spots.error ?? offers.error ?? pool.error;
  if (err) throw new Error(`Couldn't load trades: ${err.message}`);
  const ranks = rankPlayers(pool.data ?? [], season);

  const tPlayer = (s: { on_block: boolean; player: Player }): TPlayer => ({
    id: s.player.id,
    name: s.player.full_name,
    position: s.player.position,
    abbrev: s.player.ufl_team?.abbrev ?? "FA",
    ppg: season[s.player.id]?.avg ?? null,
    rank: ranks[s.player.id]?.label ?? null,
    onBlock: s.on_block,
  });
  const tTeams: TTeam[] = teams.map((t) => ({
    id: t.id,
    name: t.name,
    players: (spots.data ?? []).filter((s) => s.fantasy_team_id === t.id).map(tPlayer),
  }));
  const playerById = new Map<number, TPlayer>();
  for (const t of tTeams) for (const p of t.players) playerById.set(p.id, p);
  // Offers can mention players who've since moved or been dropped: load any we don't have.
  const missing = [...new Set((offers.data ?? []).flatMap((o) => [...o.give_players, ...o.get_players]))].filter((pid) => !playerById.has(pid));
  if (missing.length) {
    const { data: extra, error: xe } = await supabase.from("players").select(PLAYER_SELECT).in("id", missing).returns<Player[]>();
    if (xe) throw new Error(xe.message);
    for (const p of extra ?? []) playerById.set(p.id, tPlayer({ on_block: false, player: p }));
  }

  const all = offers.data ?? [];
  const pendingAll = all.filter((o) => o.status === "pending");
  const incoming = pendingAll.filter((o) => manageable.includes(o.to_team_id));
  const outgoing = pendingAll.filter((o) => manageable.includes(o.from_team_id));
  const othersPending = isCommish ? pendingAll.filter((o) => !manageable.includes(o.to_team_id) && !manageable.includes(o.from_team_id)) : [];
  const history = all.filter((o) => o.status !== "pending").slice(0, 12);
  const block = tTeams.flatMap((t) => t.players.filter((p) => p.onBlock).map((p) => ({ team: t, p })));
  const myTTeams = tTeams.filter((t) => manageable.includes(t.id));
  const getParam = Number(sp.get);

  const PlayerRow = ({ pid }: { pid: number }) => {
    const p = playerById.get(pid);
    return (
      <li className="flex min-w-0 items-center gap-2 text-sm">
        {p && <PosBadge pos={p.position} />}
        <Link href={`/leagues/${id}/players/${pid}`} className="truncate font-semibold hover:underline">
          {p?.name ?? "Unknown player"}
        </Link>
        {p && <span className="shrink-0 text-xs text-muted">{[p.abbrev, p.rank].filter(Boolean).join(" · ")}</span>}
      </li>
    );
  };
  const Side = ({ title, ids }: { title: string; ids: number[] }) => (
    <div className="min-w-0">
      <div className="mb-1 text-xs text-muted">{title}</div>
      <ul className="space-y-1">{ids.length ? ids.map((pid) => <PlayerRow key={pid} pid={pid} />) : <li className="text-sm text-muted">Nothing</li>}</ul>
    </div>
  );
  const OfferCard = ({ o, mode }: { o: Offer; mode?: "incoming" | "outgoing" | "commish" }) => {
    const viewerIsTo = manageable.includes(o.to_team_id) && !manageable.includes(o.from_team_id);
    return (
      <li className="rounded-card border border-line-soft p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold">
            {teamName(o.from_team_id)} <span className="text-muted">→</span> {teamName(o.to_team_id)}
          </div>
          <div className="flex items-center gap-2 text-xs text-muted">
            {o.status !== "pending" && <StatusPill tone={STATUS_TONE[o.status] ?? "muted"}>{o.status}</StatusPill>}
            {when(o.responded_at ?? o.created_at)}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {viewerIsTo ? (
            <>
              <Side title="You get" ids={o.give_players} />
              <Side title="You send" ids={o.get_players} />
            </>
          ) : (
            <>
              <Side title={`${teamName(o.from_team_id)} sends`} ids={o.give_players} />
              <Side title={`${teamName(o.to_team_id)} sends`} ids={o.get_players} />
            </>
          )}
        </div>
        {o.message && <p className="mt-2 rounded-md bg-ground px-3 py-2 text-sm italic">&ldquo;{o.message}&rdquo;</p>}
        {o.status !== "pending" && o.note && o.status !== "accepted" && <p className="mt-2 text-xs text-muted">{o.note}</p>}
        {mode && <OfferActions leagueId={id} offerId={o.id} mode={mode} />}
      </li>
    );
  };

  return (
    <>
      <BackLink href={`/leagues/${id}`}>{league.name}</BackLink>
      <H1 sub="Send offers, answer them, and see who's on the block.">Trades</H1>
      <LeagueTabs leagueId={id} active="overview" myTeamId={myTeam?.id} drafted />

      {incoming.length > 0 && (
        <Card className="mb-5">
          <H2 aside={<StatusPill tone="live">{incoming.length} new</StatusPill>}>Offers for you</H2>
          <ul className="space-y-3">
            {incoming.map((o) => (
              <OfferCard key={o.id} o={o} mode="incoming" />
            ))}
          </ul>
        </Card>
      )}

      {myTTeams.length > 0 && (
        <section id="propose" className="mb-5 scroll-mt-4 rounded-card border border-line bg-surface p-4 shadow-card sm:p-5">
          <H2>Propose a trade</H2>
          <TradeBuilder
            key={`${typeof sp.to === "string" ? sp.to : ""}-${getParam}`}
            leagueId={id}
            myTeams={myTTeams}
            otherTeams={tTeams}
            initialFrom={myTeam && manageable.includes(myTeam.id) ? myTeam.id : undefined}
            initialTo={typeof sp.to === "string" ? sp.to : undefined}
            initialGet={Number.isInteger(getParam) && getParam > 0 ? [getParam] : []}
          />
        </section>
      )}

      {outgoing.length > 0 && (
        <Card className="mb-5">
          <H2>Your offers</H2>
          <ul className="space-y-3">
            {outgoing.map((o) => (
              <OfferCard key={o.id} o={o} mode={manageable.includes(o.to_team_id) ? undefined : "outgoing"} />
            ))}
          </ul>
        </Card>
      )}

      {othersPending.length > 0 && (
        <Card className="mb-5">
          <H2 aside={<span className="text-xs text-muted">Only you see these</span>}>Open offers in the league</H2>
          <ul className="space-y-3">
            {othersPending.map((o) => (
              <OfferCard key={o.id} o={o} mode="commish" />
            ))}
          </ul>
        </Card>
      )}

      <Card className="mb-5">
        <H2 aside={<span className="text-xs text-muted">{block.length} player{block.length === 1 ? "" : "s"}</span>}>Trade block</H2>
        {block.length === 0 ? (
          <p className="text-sm text-muted">Nobody&apos;s on the block yet.</p>
        ) : (
          <ul className="divide-y divide-line-soft">
            {block.map(({ team, p }) => (
              <li key={p.id} className="flex items-center gap-3 py-2">
                <PosBadge pos={p.position} />
                <div className="min-w-0 flex-1">
                  <Link href={`/leagues/${id}/players/${p.id}`} className="block truncate text-sm font-semibold hover:underline">
                    {p.name}
                  </Link>
                  <div className="truncate text-xs text-muted">
                    {team.name} · {[p.abbrev, p.rank, p.ppg !== null ? `${p.ppg.toFixed(1)}/g` : null].filter(Boolean).join(" · ")}
                  </div>
                </div>
                {!manageable.includes(team.id) && myTTeams.length > 0 && (
                  <ProposeLink leagueId={id} to={team.id} get={p.id}>
                    Make an offer
                  </ProposeLink>
                )}
              </li>
            ))}
          </ul>
        )}
        {myTTeams.map((t) => (
          <div key={t.id} className="mt-4 border-t border-line-soft pt-4">
            <div className="mb-2 text-sm font-medium">{myTTeams.length > 1 ? `${t.name}: shop players` : "Shop your players"}</div>
            <BlockToggles leagueId={id} team={t} />
          </div>
        ))}
      </Card>

      {history.length > 0 && (
        <Card className="mb-5">
          <H2>Recent offers</H2>
          <ul className="space-y-3">
            {history.map((o) => (
              <OfferCard key={o.id} o={o} />
            ))}
          </ul>
        </Card>
      )}

      <p className="text-xs text-muted">
        Accepted trades happen right away; the players involved leave every lineup from this week on. Players whose game has
        started can&apos;t move until the week is final. The commissioner can veto an offer before it&apos;s accepted
        {isCommish && (
          <>
            {" "}
            and can still{" "}
            <Link href={`/leagues/${id}/trade`} className="font-semibold text-brand hover:underline">
              enter a trade directly
            </Link>
          </>
        )}
        .
      </p>
    </>
  );
}
