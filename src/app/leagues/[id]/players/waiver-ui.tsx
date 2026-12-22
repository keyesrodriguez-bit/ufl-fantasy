"use client";

import Link from "next/link";
import { useState } from "react";
import type { Player, Position } from "@/lib/league";
import { Card, H2, PosBadge, btn, btnGhost, chip, input } from "@/components/ui";

const POSITIONS: (Position | "ALL")[] = ["ALL", "QB", "RB", "WR", "TE", "K", "DST"];

export function FreeAgents({
  leagueId,
  teamId,
  freeAgents,
  onWaivers,
  season,
  ranks = {},
  initialQuery = "",
}: {
  leagueId: string;
  teamId: string;
  freeAgents: Player[];
  /** Players on waivers, by id: when that ends ("Wed 9 AM ET"). Everyone else can be added now. */
  onWaivers: Record<number, string>;
  /** Season points by player id (league scoring). */
  season: Record<number, { games: number; total: number; avg: number }>;
  /** Position rank by PPG, e.g. "WR3". */
  ranks?: Record<number, { label: string }>;
  /** Pre-filled search (from a player card's "Add" or "Claim"). */
  initialQuery?: string;
}) {
  const [pos, setPos] = useState<Position | "ALL">("ALL");
  const [q, setQ] = useState(initialQuery);
  const anyStats = Object.keys(season).length > 0;
  const [sort, setSort] = useState<"pts" | "name">("pts");

  const total = (p: Player) => season[p.id]?.total ?? 0;
  const list = freeAgents
    .filter((p) => (pos === "ALL" || p.position === pos) && (q === "" || p.full_name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (anyStats && sort === "pts" ? total(b) - total(a) : 0) || a.full_name.localeCompare(b.full_name));

  return (
    <Card>
      <H2>Free agents</H2>

      <div className="mb-2 flex flex-wrap gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search players" className={`${input} max-w-[200px]`} />
        {anyStats && (
          <div className="flex gap-1" role="group" aria-label="Sort">
            <button onClick={() => setSort("pts")} className={chip(sort === "pts")} aria-pressed={sort === "pts"}>
              Most pts
            </button>
            <button onClick={() => setSort("name")} className={chip(sort === "name")} aria-pressed={sort === "name"}>
              A–Z
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-1">
          {POSITIONS.map((p) => (
            <button
              key={p}
              onClick={() => setPos(p)}
              className={chip(pos === p)}
            >
              {p}
            </button>
          ))}
        </div>
      </div>
      <ul className="max-h-[55vh] divide-y divide-line-soft overflow-y-auto">
        {list.map((p) => (
          <li key={p.id} className="flex items-center gap-3 py-2">
            <PosBadge pos={p.position} />
            <div className="min-w-0 flex-1">
              <Link href={`/leagues/${leagueId}/players/${p.id}`} className="block truncate text-sm font-medium hover:underline">
                {p.full_name}
              </Link>
              <div className="text-xs text-muted">
                {p.ufl_team?.abbrev ?? "FA"}
                {ranks[p.id] && <span className="font-semibold text-ink"> · {ranks[p.id].label}</span>}
              </div>
              {onWaivers[p.id] && <div className="text-xs text-muted">Waivers until {onWaivers[p.id]}</div>}
            </div>
            {anyStats && (
              <div className="shrink-0 text-right">
                <div className="numeral text-lg leading-none">{season[p.id] ? season[p.id].total.toFixed(1) : "–"}</div>
                <div className="text-[11px] text-muted">{season[p.id] ? `${season[p.id].avg.toFixed(1)}/g` : "no stats"}</div>
              </div>
            )}
            {/* Next step is the Team page, which asks who to drop. */}
            <Link href={`/leagues/${leagueId}/team/${teamId}?claim=${p.id}`} aria-label={`${onWaivers[p.id] ? "Claim" : "Add"} ${p.full_name}`} className={`${onWaivers[p.id] ? btnGhost : btn} w-16 shrink-0 px-0 py-1.5 text-xs`}>
              {onWaivers[p.id] ? "Claim" : "Add"}
            </Link>
          </li>
        ))}
        {list.length === 0 && <li className="py-4 text-sm text-muted">No free agents match.</li>}
      </ul>
    </Card>
  );
}
