import Link from "next/link";
import type { ActivityEvent } from "@/lib/activity";
import type { Player } from "@/lib/league";
import { PosBadge } from "@/components/ui";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const TAG: Record<ActivityEvent["kind"], { label: string; cls: string }> = {
  claim: { label: "Waivers", cls: "bg-brand-soft text-brand" },
  drop: { label: "Drop", cls: "bg-danger-soft text-danger" },
  trade: { label: "Trade", cls: "bg-ink text-white" },
  draft: { label: "Draft", cls: "bg-ground text-muted ring-1 ring-line" },
};

/** League activity: waiver claims, drops, trades (Sleeper/CBS-style feed). */
export function ActivityFeed({
  leagueId,
  events,
  players,
  teamName,
}: {
  leagueId: string;
  events: ActivityEvent[];
  players: Record<number, Player>;
  teamName: (id: string) => string;
}) {
  if (events.length === 0) return <p className="text-sm text-muted">No roster moves yet.</p>;
  const P = ({ id, sign }: { id: number; sign: "+" | "−" }) => {
    const p = players[id];
    return (
      <li className="flex min-w-0 items-center gap-2 text-sm">
        <span className={`w-3 shrink-0 text-center font-bold ${sign === "+" ? "text-brand" : "text-danger"}`} aria-label={sign === "+" ? "Added" : "Dropped"}>
          {sign}
        </span>
        {p && <PosBadge pos={p.position} />}
        <Link href={`/leagues/${leagueId}/players/${id}`} className="truncate font-semibold hover:underline">
          {p?.full_name ?? "Unknown player"}
        </Link>
        <span className="shrink-0 text-xs text-muted">{p?.ufl_team?.abbrev ?? ""}</span>
      </li>
    );
  };
  return (
    <ul className="divide-y divide-line-soft">
      {events.map((e) => (
        <li key={`${e.kind}-${e.id}`} className="py-2.5">
          <div className="mb-1 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className={`shrink-0 rounded-sm px-1.5 py-0.5 font-display text-[11px] font-bold uppercase tracking-[0.08em] ${TAG[e.kind].cls}`}>
                {e.kind === "claim" && e.free ? "Free agent" : TAG[e.kind].label}
              </span>
              <span className="truncate text-sm font-semibold">
                {e.kind === "trade"
                  ? `${teamName(e.teamA)} ⇄ ${teamName(e.teamB)}`
                  : e.kind === "draft"
                    ? `Draft finished (${e.picks} picks)`
                    : teamName(e.teamId)}
              </span>
            </div>
            <span className="shrink-0 text-xs text-muted">
              {e.week ? `Wk ${e.week} · ` : ""}
              {when(e.at)}
            </span>
          </div>
          {e.kind === "claim" && (
            <ul className="space-y-0.5">
              <P id={e.add} sign="+" />
              {e.drop !== null && <P id={e.drop} sign="−" />}
            </ul>
          )}
          {e.kind === "drop" && (
            <ul>
              <P id={e.drop} sign="−" />
            </ul>
          )}
          {e.kind === "trade" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <div className="text-xs text-muted">{teamName(e.teamA)} gets</div>
                <ul className="space-y-0.5">{e.got.length ? e.got.map((p) => <P key={p} id={p} sign="+" />) : <li className="text-sm text-muted">Nothing</li>}</ul>
              </div>
              <div>
                <div className="text-xs text-muted">{teamName(e.teamB)} gets</div>
                <ul className="space-y-0.5">{e.gave.length ? e.gave.map((p) => <P key={p} id={p} sign="+" />) : <li className="text-sm text-muted">Nothing</li>}</ul>
              </div>
              {!e.viaOffer && <p className="text-xs text-muted sm:col-span-2">Entered by the commissioner.</p>}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
