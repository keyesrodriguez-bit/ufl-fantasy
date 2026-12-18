"use client";

import { useState } from "react";
import Link from "next/link";
import { H2, chip, fmt } from "@/components/ui";

export type PowerView = { teamId: string; rank: number; score: number; record: string; allPlay: string; allPlayPct: number; pointsFor: number; standing: number };
export type ManagerView = { teamId: string; rating: number | null; left: number; winsLost: number; perfect: number; weeks: number };

/** Power rankings + manager stats (CBS-style), one card with a toggle. */
export function LeagueInsights({
  leagueId,
  names,
  myTeamId,
  power,
  managers,
}: {
  leagueId: string;
  names: Record<string, string>;
  myTeamId?: string;
  power: PowerView[];
  managers: ManagerView[];
}) {
  const [view, setView] = useState<"power" | "managers">("power");
  const th = "py-1.5 pr-2 font-medium";
  const team = (id: string) => (
    <Link href={`/leagues/${leagueId}/team/${id}`} className="hover:underline">
      {names[id] ?? "?"}
    </Link>
  );
  return (
    <section className="mb-5 rounded-card border border-line bg-surface p-4 shadow-card sm:p-5">
      <H2
        aside={
          <div className="flex gap-1" role="group" aria-label="View">
            <button onClick={() => setView("power")} className={chip(view === "power")} aria-pressed={view === "power"}>
              Power
            </button>
            <button onClick={() => setView("managers")} className={chip(view === "managers")} aria-pressed={view === "managers"}>
              Managers
            </button>
          </div>
        }
      >
        {view === "power" ? "Power rankings" : "Manager stats"}
      </H2>
      <div className="-mx-4 overflow-x-auto sm:-mx-5">
        {view === "power" ? (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th scope="col" className={`${th} pl-4 sm:pl-5`}>#</th>
                <th scope="col" className={th}>Team</th>
                <th scope="col" className={`${th} text-right`}>Record</th>
                <th scope="col" className={`${th} text-right`}>
                  <abbr title="Record if you played every team every week" className="no-underline">All-play</abbr>
                </th>
                <th scope="col" className={`${th} pr-4 text-right sm:pr-5`}>Power</th>
              </tr>
            </thead>
            <tbody>
              {power.map((r) => {
                const move = r.standing - r.rank; // + means power rank is better than the standings say
                return (
                  <tr key={r.teamId} className={`border-t border-line-soft ${r.teamId === myTeamId ? "bg-brand-soft font-semibold" : ""}`}>
                    <td className="numeral py-2 pr-2 pl-4 text-base text-muted sm:pl-5">{r.rank}</td>
                    <td className="py-2 pr-2">
                      {team(r.teamId)}
                      {move !== 0 && (
                        <span className={`ml-1.5 text-xs font-semibold ${move > 0 ? "text-brand" : "text-muted"}`} title={`${Math.abs(move)} spot${Math.abs(move) > 1 ? "s" : ""} ${move > 0 ? "above" : "below"} the standings`}>
                          {move > 0 ? "▲" : "▼"}
                          {Math.abs(move)}
                        </span>
                      )}
                    </td>
                    <td className="numeral py-2 pr-2 text-right text-base">{r.record}</td>
                    <td className="numeral py-2 pr-2 text-right text-base">
                      {r.allPlay} <span className="text-xs text-muted">({Math.round(r.allPlayPct * 100)}%)</span>
                    </td>
                    <td className="numeral py-2 pr-4 text-right text-base font-bold sm:pr-5">{r.score % 1 ? r.score.toFixed(1) : r.score}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th scope="col" className={`${th} pl-4 sm:pl-5`}>Team</th>
                <th scope="col" className={`${th} text-right`}>
                  <abbr title="Points scored ÷ best possible lineup, all season" className="no-underline">Coach</abbr>
                </th>
                <th scope="col" className={`${th} text-right`}>
                  <abbr title="Points left on the bench, all season" className="no-underline">Bench pts</abbr>
                </th>
                <th scope="col" className={`${th} text-right`}>
                  <abbr title="Games lost (or tied) that your best possible lineup would have won" className="no-underline">Wins lost</abbr>
                </th>
                <th scope="col" className={`${th} pr-4 text-right sm:pr-5`}>
                  <abbr title="Weeks you started the best possible lineup" className="no-underline">Perfect</abbr>
                </th>
              </tr>
            </thead>
            <tbody>
              {managers.map((m) => (
                <tr key={m.teamId} className={`border-t border-line-soft ${m.teamId === myTeamId ? "bg-brand-soft font-semibold" : ""}`}>
                  <td className="py-2 pr-2 pl-4 sm:pl-5">{team(m.teamId)}</td>
                  <td className="numeral py-2 pr-2 text-right text-base">{m.rating !== null ? `${m.rating}%` : "–"}</td>
                  <td className="numeral py-2 pr-2 text-right text-base">{fmt(m.left)}</td>
                  <td className={`numeral py-2 pr-2 text-right text-base ${m.winsLost > 0 ? "text-danger" : ""}`}>{m.winsLost}</td>
                  <td className="numeral py-2 pr-4 text-right text-base sm:pr-5">
                    {m.perfect}
                    <span className="text-xs text-muted">/{m.weeks}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="mt-2 text-xs text-muted">
        {view === "power"
          ? "Power = rank points for win %, points for, and all-play win % added together (higher is better). ▲▼ = spots above or below the standings."
          : "From finalized weeks. Wins lost = games your bench would have won."}
      </p>
    </section>
  );
}
