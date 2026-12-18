"use client";

import { useState } from "react";
import Link from "next/link";
import type { Performer } from "@/lib/performers";
import { H2, PosBadge, chip, fmt } from "@/components/ui";

const POSITIONS = ["ALL", "QB", "RB", "WR", "TE", "K", "DST"] as const;

/** Week leaders with who had them (Sleeper's Game Center). */
export function TopPerformers({
  leagueId,
  week,
  performers,
  names,
  myTeamId,
  isFinal,
}: {
  leagueId: string;
  week: number;
  performers: Performer[];
  names: Record<string, string>;
  myTeamId?: string;
  isFinal: boolean;
}) {
  const [pos, setPos] = useState<(typeof POSITIONS)[number]>("ALL");
  const rows = performers.filter((p) => pos === "ALL" || p.position === pos).slice(0, 10);
  return (
    <section className="mt-6 rounded-card border border-line bg-surface p-4 shadow-card sm:p-5">
      <H2 aside={<span className="text-xs text-muted">{isFinal ? "Final" : "So far"}</span>}>Week {week} top performers</H2>
      <div className="mb-3 flex flex-wrap gap-1" role="group" aria-label="Position">
        {POSITIONS.map((p) => (
          <button key={p} onClick={() => setPos(p)} className={chip(pos === p)} aria-pressed={pos === p}>
            {p}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">Nobody at this position has stats yet.</p>
      ) : (
        <ol className="divide-y divide-line-soft">
          {rows.map((p, i) => (
            <li key={p.playerId} className="flex items-center gap-3 py-2">
              <span className="numeral w-5 shrink-0 text-right text-base text-muted">{i + 1}</span>
              <PosBadge pos={p.position} />
              <div className="min-w-0 flex-1">
                <Link href={`/leagues/${leagueId}/players/${p.playerId}`} className="block truncate text-sm font-semibold hover:underline">
                  {p.name}
                </Link>
                <div className={`truncate text-xs ${p.teamId === myTeamId ? "font-semibold text-brand" : "text-muted"}`}>
                  {p.abbrev && `${p.abbrev} · `}
                  {p.teamId ? `${p.started ? "Started by" : "On the bench for"} ${names[p.teamId] ?? "?"}` : "Free agent"}
                </div>
              </div>
              <span className="numeral shrink-0 text-lg font-bold">{fmt(p.points)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
