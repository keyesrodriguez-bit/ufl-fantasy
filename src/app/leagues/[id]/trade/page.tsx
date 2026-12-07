import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague, PLAYER_SELECT, type Player } from "@/lib/league";
import { ActionForm } from "@/components/action-form";
import { BackLink, Card, H1, Loading, Page, PosBadge, btn } from "@/components/ui";
import { commishTrade } from "../../actions";

type Props = PageProps<"/leagues/[id]/trade">;

export default function TradePage(props: Props) {
  return (
    <Page>
      <Suspense fallback={<Loading />}>
        <TradeContent params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </Page>
  );
}

async function TradeContent({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const { id } = await params;
  const sp = await searchParams;
  const profile = await requireProfile(`/leagues/${id}/trade`);
  const data = await getLeague(id);
  if (!data) notFound();
  const { league, teams } = data;
  if (league.commissioner_id !== profile.id) {
    return (
      <Card>
        <p className="text-sm text-zinc-600">Only the commissioner can enter trades. Agree on it in the group chat, then send it to them.</p>
      </Card>
    );
  }

  const a = typeof sp.a === "string" ? sp.a : teams[0]?.id;
  const b = typeof sp.b === "string" && sp.b !== a ? sp.b : teams.find((t) => t.id !== a)?.id;
  const supabase = await createClient();
  const { data: roster, error } = await supabase
    .from("roster_spots")
    .select(`fantasy_team_id, player:players!roster_spots_player_id_fkey(${PLAYER_SELECT})`)
    .eq("league_id", id)
    .in("fantasy_team_id", [a ?? "", b ?? ""])
    .returns<{ fantasy_team_id: string; player: Player }[]>();
  if (error) throw new Error(error.message);
  const order: Record<string, number> = { QB: 0, RB: 1, WR: 2, TE: 3, K: 4, DST: 5 };
  const of = (tid?: string) =>
    (roster ?? [])
      .filter((r) => r.fantasy_team_id === tid)
      .map((r) => r.player)
      .sort((x, y) => order[x.position] - order[y.position] || x.full_name.localeCompare(y.full_name));

  const picker = (which: "a" | "b", current?: string, other?: string) => (
    <div className="mb-3 flex flex-wrap gap-1">
      {teams
        .filter((t) => t.id !== other)
        .map((t) => (
          <Link
            key={t.id}
            href={`/leagues/${id}/trade?a=${which === "a" ? t.id : a}&b=${which === "b" ? t.id : b}`}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold ${t.id === current ? "bg-zinc-900 text-white" : "bg-white text-zinc-700 ring-1 ring-zinc-200"}`}
          >
            {t.name}
          </Link>
        ))}
    </div>
  );

  return (
    <>
      <BackLink href={`/leagues/${id}`}>{league.name}</BackLink>
      <H1 sub="Commissioner tool. Pick two teams and check the players each one gives up. Rosters must stay legal (12 max, position limits).">
        Enter a trade
      </H1>
      {league.draft_status !== "done" ? (
        <Card>
          <p className="text-sm text-zinc-600">Trades open after the draft.</p>
        </Card>
      ) : (
        <ActionForm action={commishTrade} submitLabel="Make the trade" pendingLabel="Trading…" buttonClassName={btn}>
          <input type="hidden" name="league_id" value={id} />
          <input type="hidden" name="team_a" value={a} />
          <input type="hidden" name="team_b" value={b} />
          <div className="grid gap-4 sm:grid-cols-2">
            {(
              [
                ["a", a, b, "players_a"],
                ["b", b, a, "players_b"],
              ] as const
            ).map(([which, tid, other, field]) => (
              <Card key={which}>
                <div className="mb-1 text-xs font-semibold uppercase text-zinc-500">Team {which === "a" ? 1 : 2} gives up</div>
                {picker(which, tid, other)}
                <ul className="space-y-1">
                  {of(tid).map((p) => (
                    <li key={p.id}>
                      <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-zinc-50">
                        <input type="checkbox" name={field} value={p.id} className="h-4 w-4" />
                        <PosBadge pos={p.position} />
                        <span className="truncate">{p.full_name}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        </ActionForm>
      )}
    </>
  );
}
