import Link from "next/link";
import { movesSummary, totalMoves, type MoveCounts } from "@/lib/moves";

/** Row linking to a team's Pending moves page, with how many are open. */
export function PendingMovesLink({ leagueId, teamId, counts }: { leagueId: string; teamId: string; counts: MoveCounts }) {
  const total = totalMoves(counts);
  return (
    <Link
      href={`/leagues/${leagueId}/moves?team=${teamId}`}
      className="mb-4 flex min-h-12 items-center gap-3 rounded-card border border-line bg-surface px-4 py-2.5 text-sm shadow-card hover:bg-ground"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-ink">Pending moves ({total})</span>
        <span className="block text-xs text-muted">{movesSummary(counts)}</span>
      </span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="shrink-0 text-muted" aria-hidden="true">
        <path d="M9 18l6-6-6-6" />
      </svg>
    </Link>
  );
}
