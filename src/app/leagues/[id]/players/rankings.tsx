"use client";

import { useState } from "react";
import Link from "next/link";
import type { Player, Position } from "@/lib/league";
import type { Rank } from "@/lib/rankings";
import { Card, H2, PosBadge, chip } from "@/components/ui";

const POSITIONS: (Position | "ALL")[] = ["ALL", "QB", "RB", "WR", "TE", "K", "DST"];

/** Every player ranked by points per game, with position rank and fantasy owner. */
export function PlayerRankings({
  players,
  season,
  ranks,
  owner,
  myTeamId,
  leagueId,
}: {
  leagueId: string;
  players: Player[];
  season: Record<number, { games: number; total: number; avg: number }>;
  ranks: Record<number, Rank>;
  /** player id -> fantasy team name (absent = free agent) */
  owner: Record<number, { teamId: string; name: string }>;
  myTeamId?: string;
}) {
  const [pos, setPos] = useState<Position | "ALL">("ALL");
  const [sort, setSort] = useState<"ppg" | "total">("ppg");
  const [q, setQ] = useState("");

  const rows = players
    .filter((p) => ranks[p.id])
    .filter((p) => (pos === "ALL" || p.position === pos) && (q === "" || p.full_name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) =>
      sort === "ppg" ? ranks[a.id].overall - ranks[b.id].overall : season[b.id].total - season[a.id].total || ranks[a.id].overall - ranks[b.id].overall,
    );
  const unranked = players.filter((p) => !ranks[p.id] && (pos === "ALL" || p.position === pos)).length;

  return (
    <Card>
      <H2 aside={<span className="text-xs text-muted">Ranked by points per game</span>}>Player rankings</H2>
      <div className="mb-3 flex flex-wrap gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search players"
          aria-label="Search players"
          className="w-full max-w-[200px] rounded-md border border-line bg-surface px-3 py-2 text-sm"
        />
        <div className="flex gap-1" role="group" aria-label="Sort">
          <button onClick={() => setSort("ppg")} className={chip(sort === "ppg")} aria-pressed={sort === "ppg"}>
            PPG
          </button>
          <button onClick={() => setSort("total")} className={chip(sort === "total")} aria-pressed={sort === "total"}>
            Total
          </button>
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Position">
          {POSITIONS.map((p) => (
            <button key={p} onClick={() => setPos(p)} className={chip(pos === p)} aria-pressed={pos === p}>
              {p}
            </button>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="py-4 text-sm text-muted">No stats yet. Rankings fill in once box scores are entered.</p>
      ) : (
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th scope="col" className="py-1.5 pr-2 pl-4 font-medium sm:pl-5">#</th>
                <th scope="col" className="py-1.5 pr-2 font-medium">Pos rank</th>
                <th scope="col" className="py-1.5 pr-2 font-medium">Player</th>
                <th scope="col" className="hidden py-1.5 pr-2 font-medium sm:table-cell">Owner</th>
                <th scope="col" className="py-1.5 pr-2 text-right font-medium">
                  <abbr title="Games played" className="no-underline">GP</abbr>
                </th>
                <th scope="col" className="py-1.5 pr-2 text-right font-medium">Total</th>
                <th scope="col" className="py-1.5 pr-4 text-right font-medium sm:pr-5">
                  <abbr title="Points per game" className="no-underline">PPG</abbr>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const o = owner[p.id];
                const mine = o && o.teamId === myTeamId;
                return (
                  <tr key={p.id} className={`border-t border-line-soft ${mine ? "bg-brand-soft" : ""}`}>
                    <td className="numeral py-2 pr-2 pl-4 text-base text-muted sm:pl-5">{ranks[p.id].overall}</td>
                    <td className="py-2 pr-2">
                      <PosBadge pos={p.position} label={ranks[p.id].label} />
                    </td>
                    <td className="max-w-[10rem] py-2 pr-2">
                      <Link href={`/leagues/${leagueId}/players/${p.id}`} className="block truncate font-semibold hover:underline">
                        {p.full_name}
                      </Link>
                      <div className="truncate text-xs text-muted">
                        {p.ufl_team?.abbrev ?? "FA"}
                        <span className="sm:hidden"> · {o ? o.name : "Free agent"}</span>
                      </div>
                    </td>
                    <td className="hidden max-w-[10rem] truncate py-2 pr-2 sm:table-cell">
                      {o ? <span className={mine ? "font-semibold" : ""}>{o.name}</span> : <span className="text-muted">Free agent</span>}
                    </td>
                    <td className="numeral py-2 pr-2 text-right text-base text-muted">{season[p.id].games}</td>
                    <td className="numeral py-2 pr-2 text-right text-base">{season[p.id].total.toFixed(2)}</td>
                    <td className="numeral py-2 pr-4 text-right text-base font-bold sm:pr-5">{season[p.id].avg.toFixed(2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {unranked > 0 && rows.length > 0 && (
        <p className="mt-2 text-xs text-muted">{unranked} more player{unranked === 1 ? "" : "s"} with no games yet aren&apos;t ranked.</p>
      )}
    </Card>
  );
}
