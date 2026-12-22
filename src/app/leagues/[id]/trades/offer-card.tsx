import Link from "next/link";
import { PosBadge, StatusPill } from "@/components/ui";
import { OfferActions, type TPlayer } from "./trade-ui";

export type Offer = {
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
export const OFFER_SELECT = "id, from_team_id, to_team_id, give_players, get_players, message, status, note, created_at, responded_at";

const STATUS_TONE: Record<string, "brand" | "muted" | "danger" | "warn" | "final"> = {
  accepted: "final",
  rejected: "danger",
  cancelled: "muted",
  vetoed: "warn",
  failed: "muted",
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** One trade offer: both sides, note, status, and the buttons `mode` allows. */
export function OfferCard({
  leagueId,
  offer: o,
  mode,
  viewAs,
  teamName,
  players,
  warnings = [],
}: {
  leagueId: string;
  offer: Offer;
  mode?: "incoming" | "outgoing" | "commish";
  /** Word the sides as "You get / You send" for this team; otherwise by team name. */
  viewAs?: string;
  teamName: (teamId: string) => string;
  players: Map<number, TPlayer>;
  warnings?: string[];
}) {
  const side = (title: string, ids: number[]) => (
    <div className="min-w-0">
      <div className="mb-1 text-xs text-muted">{title}</div>
      <ul className="space-y-1">
        {ids.map((pid) => {
          const p = players.get(pid);
          return (
            <li key={pid} className="flex min-w-0 items-center gap-2 text-sm">
              {p && <PosBadge pos={p.position} />}
              <Link href={`/leagues/${leagueId}/players/${pid}`} className="truncate font-semibold hover:underline">
                {p?.name ?? "Unknown player"}
              </Link>
              {p && <span className="shrink-0 text-xs text-muted">{[p.abbrev, p.rank].filter(Boolean).join(" · ")}</span>}
            </li>
          );
        })}
        {ids.length === 0 && <li className="text-sm text-muted">Nothing</li>}
      </ul>
    </div>
  );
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
        {viewAs === o.to_team_id ? (
          <>
            {side("You get", o.give_players)}
            {side("You send", o.get_players)}
          </>
        ) : viewAs === o.from_team_id ? (
          <>
            {side("You send", o.give_players)}
            {side("You get", o.get_players)}
          </>
        ) : (
          <>
            {side(`${teamName(o.from_team_id)} sends`, o.give_players)}
            {side(`${teamName(o.to_team_id)} sends`, o.get_players)}
          </>
        )}
      </div>
      {o.message && <p className="mt-2 rounded-md bg-ground px-3 py-2 text-sm italic">&ldquo;{o.message}&rdquo;</p>}
      {o.status !== "pending" && o.note && o.status !== "accepted" && <p className="mt-2 text-xs text-muted">{o.note}</p>}
      {warnings.map((w) => (
        <p key={w} className="mt-2 rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">
          {w}
        </p>
      ))}
      {mode && <OfferActions leagueId={leagueId} offerId={o.id} mode={mode} />}
    </li>
  );
}
