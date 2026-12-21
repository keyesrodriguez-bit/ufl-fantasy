import Link from "next/link";
import type { LineupRow } from "@/lib/scoreboard";
import { shortKickoff } from "@/lib/scoreboard";
import { LockIcon, PosBadge, fmt } from "@/components/ui";

const SLOT_LABEL: Record<string, string> = { QB: "QB", RB: "RB", WR1: "WR", WR2: "WR", TE: "TE", FLEX: "FLEX", K: "K", DST: "DST" };

/** Nothing to show yet: not played, or played with no box score in. */
const noPoints = (r: LineupRow) => r.status === "upcoming" || r.status === "awaiting";

function sub(r: LineupRow) {
  if (!r.player) return "No player set";
  const team = r.player.ufl_team?.abbrev ?? "FA";
  const flexPos = r.slot === "FLEX" ? ` · ${r.player.position}` : "";
  if (r.status === "final") return `${team}${flexPos} · Final`;
  if (r.status === "upcoming" && r.kickoff) return `${team}${flexPos} · ${shortKickoff(r.kickoff)}`;
  if (r.status === "awaiting") return `${team}${flexPos} · Awaiting stats`;
  if (r.status === "played") return `${team}${flexPos}`; // lock icon shown beside it
  return `${team}${flexPos}`;
}

function Points({ r, win }: { r: LineupRow; win: boolean }) {
  if (!r.player) return <span className="numeral text-lg text-muted">–</span>;
  if (noPoints(r)) return <span className="numeral text-lg text-muted">–</span>;
  return <span className={`numeral text-[19px] ${win ? "text-brand" : "text-ink"}`}>{fmt(r.points)}</span>;
}

/** Slot-by-slot comparison of two lineups. Left is the viewer's team when they're in it. */
export function HeadToHead({
  left,
  right,
  leftLabel = "Lineup",
  rightLabel = "Lineup",
  leagueId,
}: {
  left: LineupRow[];
  right: LineupRow[];
  leftLabel?: string;
  rightLabel?: string;
  /** When set, player names link to their player card. */
  leagueId?: string;
}) {
  const name = (r: LineupRow) =>
    r.player && leagueId ? (
      <Link href={`/leagues/${leagueId}/players/${r.player.id}`} className="hover:underline">
        {r.player.full_name}
      </Link>
    ) : (
      (r.player?.full_name ?? "Empty")
    );
  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface">
      <div className="flex justify-between px-3.5 pt-2.5 pb-1.5 font-display text-[13px] font-bold uppercase tracking-[0.08em] text-muted sm:px-4">
        <span>{leftLabel}</span>
        <span>{rightLabel}</span>
      </div>
      <ul>
        {left.map((l, i) => {
          const r = right[i];
          const bothIn = !noPoints(l) && !noPoints(r) && !!l.player && !!r.player;
          const pos = l.player?.position ?? r.player?.position ?? "DST";
          return (
            <li
              key={l.slot}
              className={`grid grid-cols-[minmax(0,1fr)_44px_minmax(0,1fr)] items-center gap-2 border-t border-line-soft px-3.5 py-2 sm:px-4 ${
                l.status === "upcoming" || r.status === "upcoming" ? "bg-ground" : ""
              }`}
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className={`truncate text-[13px] font-semibold ${l.player ? "" : "text-muted"}`}>{name(l)}</div>
                  <div className="flex items-center gap-1 truncate text-[11px] text-muted">
                    {(l.status === "played" || l.status === "awaiting") && <LockIcon />}
                    {sub(l)}
                  </div>
                </div>
                <Points r={l} win={bothIn && l.points > r.points} />
              </div>
              <div className="flex justify-center">
                <PosBadge pos={l.slot === "FLEX" ? (l.player?.position ?? "DST") : pos} label={SLOT_LABEL[l.slot]} />
              </div>
              <div className="flex min-w-0 items-center justify-between gap-2">
                <Points r={r} win={bothIn && r.points > l.points} />
                <div className="min-w-0 text-right">
                  <div className={`truncate text-[13px] font-semibold ${r.player ? "" : "text-muted"}`}>{name(r)}</div>
                  <div className="flex items-center justify-end gap-1 truncate text-[11px] text-muted">
                    {(r.status === "played" || r.status === "awaiting") && <LockIcon />}
                    {sub(r)}
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
