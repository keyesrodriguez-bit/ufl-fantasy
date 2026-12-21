import Link from "next/link";
import type { LineupRow } from "@/lib/scoreboard";
import { issueSummary, lineupIssues } from "@/lib/lineup-help";

/**
 * "Your lineup has problems" banner (CBS-style roster warning) for the viewer's team.
 * Shows nothing when the week is final, has no real games yet, or the lineup is fine.
 */
export function LineupAlert({
  leagueId,
  teamId,
  week,
  rows,
  weekHasGames,
  isFinal,
}: {
  leagueId: string;
  teamId: string;
  week: number;
  rows: LineupRow[];
  weekHasGames: boolean;
  isFinal: boolean;
}) {
  if (isFinal || !weekHasGames) return null;
  const slots = Object.fromEntries(rows.map((r) => [r.slot, r.player?.id ?? null]));
  const players = rows.filter((r) => r.player).map((r) => r.player!);
  const byId = new Map(rows.filter((r) => r.player).map((r) => [r.player!.id, r]));
  const issues = lineupIssues(
    slots,
    players,
    (id) => !!byId.get(id)?.kickoff,
    (id) => ["played", "awaiting"].includes(byId.get(id)?.status ?? ""),
  );
  // An empty slot only matters while someone could still fill it; past the last kickoff it's moot.
  if (issues.length === 0 || rows.every((r) => r.status === "played" || r.status === "awaiting" || r.status === "final")) return null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card border border-warn/40 bg-warn-soft px-4 py-3">
      <div className="min-w-0 text-sm text-warn">
        <div className="font-display text-[13px] font-bold uppercase tracking-[0.08em]">Lineup warning · Week {week}</div>
        <div className="text-ink">{issueSummary(issues)}. They score 0.</div>
      </div>
      <Link href={`/leagues/${leagueId}/team/${teamId}?week=${week}`} className="inline-flex min-h-10 shrink-0 items-center rounded-md bg-ink px-3 text-sm font-semibold text-white hover:bg-ink-2">
        Fix lineup
      </Link>
    </div>
  );
}
