"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { StatLine } from "@/lib/boxscore";
import type { Pick } from "@/lib/fox-import";
import { STAT_LABEL, type StatField } from "@/lib/stats";
import { btn, btnGhost } from "@/components/ui";
import { previewFoxWeek, saveFoxWeek, type FoxWeekPreview } from "../stats-actions";

const describe = (line: StatLine | undefined) =>
  Object.entries(line ?? {})
    .filter(([, v]) => v)
    .map(([k, v]) => `${v} ${STAT_LABEL[k as StatField] ?? k}`)
    .join(", ") || "nothing that scores";

/**
 * One click per week: download every game's Fox Sports box score, show what it read and who it
 * matched, then "Save all" writes the stats and final scores. The per-team sheet below stays
 * for fixes (and for 2-pt / safeties / blocked kicks, which no box score has).
 */
export function FoxWeekImport({ season, week }: { season: number; week: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [data, setData] = useState<FoxWeekPreview | null>(null);
  // Choice per box-score line, keyed "gameId:teamId:name" → player id or "" (skip).
  const [pickMap, setPickMap] = useState<Record<string, number | "">>({});
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);

  const key = (g: number, t: number, n: string) => `${g}:${t}:${n}`;
  const ready = (data?.games ?? []).filter((g) => g.final && !g.problem);

  function preview() {
    setMsg(null);
    start(async () => {
      const d = await previewFoxWeek(season, week);
      setData(d);
      const m: Record<string, number | ""> = {};
      for (const g of d.games) for (const t of g.teams) for (const l of t.lines) m[key(g.gameId, t.teamId, l.name)] = l.playerId ?? "";
      setPickMap(m);
      if (d.error) setMsg({ error: d.error });
    });
  }

  function save() {
    if (!data) return;
    const picks: Pick[] = [];
    const dstPointsAllowed: { playerId: number; pa: number | null }[] = [];
    for (const g of ready) {
      for (const t of g.teams) {
        for (const l of t.lines) {
          const pid = pickMap[key(g.gameId, t.teamId, l.name)];
          if (pid !== "" && pid !== undefined) picks.push({ playerId: pid, line: l.line });
        }
        if (t.dst.playerId) {
          picks.push({ playerId: t.dst.playerId, line: t.dst.line });
          dstPointsAllowed.push({ playerId: t.dst.playerId, pa: t.oppScore });
        }
      }
    }
    const games = ready
      .filter((g) => g.homeScore !== null && g.awayScore !== null)
      .map((g) => ({ gameId: g.gameId, homeScore: g.homeScore!, awayScore: g.awayScore! }));
    start(async () => {
      const r = await saveFoxWeek({ season, week, games, picks, dstPointsAllowed });
      setMsg(r ?? null);
      if (r?.ok) router.refresh();
    });
  }

  const unmatched = ready.reduce(
    (n, g) => n + g.teams.reduce((m, t) => m + t.lines.filter((l) => pickMap[key(g.gameId, t.teamId, l.name)] === "").length, 0),
    0,
  );

  return (
    <details className="group mb-5 rounded-card border border-line bg-surface shadow-card" open={!!data}>
      <summary className="no-marker flex min-h-12 cursor-pointer items-center justify-between px-4 sm:px-5">
        <span className="font-display text-[15px] font-bold uppercase tracking-[0.08em] text-muted">Import week {week} from Fox Sports</span>
        <span className="text-xs text-muted group-open:hidden">Every game at once, no copying</span>
      </summary>
      <div className="space-y-3 px-4 pb-4 sm:px-5 sm:pb-5">
        <p className="text-sm text-muted">
          Downloads each week {week} box score from foxsports.com and matches the names. Nothing saves until you click{" "}
          <span className="font-semibold text-ink">Save all</span>. 2-pt / 3-pt tries, safeties, blocked kicks and field-goal
          distances for kickers with 2+ makes still go in by hand on the team sheets below (they&apos;re kept on re-import).
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={preview} disabled={pending} className={btn}>
            {pending && !data ? "Loading Fox Sports…" : data ? "Load again" : `Preview week ${week}`}
          </button>
          {data && (
            <button type="button" onClick={() => { setData(null); setMsg(null); }} className={btnGhost}>
              Close
            </button>
          )}
        </div>

        {data?.games.map((g) => (
          <div key={g.gameId} className="overflow-hidden rounded-md border border-line">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-ground px-3 py-2 text-sm">
              <span className="font-semibold">
                {g.label}
                {g.homeScore !== null && (
                  <span className="ml-2 font-normal text-muted">
                    {g.awayScore}–{g.homeScore}
                    {g.final ? " final" : ""}
                  </span>
                )}
              </span>
              <span className="flex items-center gap-3 text-xs">
                {g.problem ? <span className="font-medium text-warn">{g.problem} Skipped.</span> : <span className="text-brand">Ready</span>}
                {g.url && (
                  <a href={g.url} target="_blank" rel="noreferrer" className="text-muted underline">
                    Fox page
                  </a>
                )}
              </span>
            </div>
            {!g.problem &&
              g.teams.map((t) => (
                <div key={t.teamId} className="border-t border-line-soft">
                  <div className="px-3 pt-2 text-xs font-semibold uppercase tracking-wide text-muted">
                    {t.abbrev} · defense: {describe(t.dst.line)}, {t.oppScore ?? "?"} points allowed
                  </div>
                  <table className="w-full text-sm">
                    <tbody>
                      {t.lines.map((l) => {
                        const k = key(g.gameId, t.teamId, l.name);
                        return (
                          <tr key={k} className={`border-t border-line-soft ${pickMap[k] === "" ? "bg-warn-soft" : ""}`}>
                            <td className="w-1/3 px-3 py-1.5">
                              <div className="font-medium">{l.short}</div>
                              <div className="text-xs text-muted sm:hidden">{describe(l.line)}</div>
                            </td>
                            <td className="px-3 py-1.5">
                              <select
                                value={pickMap[k]}
                                onChange={(e) => setPickMap({ ...pickMap, [k]: e.target.value === "" ? "" : Number(e.target.value) })}
                                aria-label={`Match ${l.short}`}
                                className="w-full max-w-[14rem] rounded-md border border-line bg-surface px-2 py-1.5 text-sm"
                              >
                                <option value="">Skip (not in the player pool)</option>
                                {(data.sheets[t.teamId] ?? [])
                                  .filter((p) => p.position !== "DST")
                                  .map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.full_name} ({p.position})
                                    </option>
                                  ))}
                              </select>
                            </td>
                            <td className="hidden px-3 py-1.5 text-xs text-muted sm:table-cell">{describe(l.line)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {t.notes.length > 0 && (
                    <ul className="list-disc px-8 py-2 text-xs text-muted">
                      {t.notes.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
          </div>
        ))}

        {data && ready.length > 0 && (
          <div className="space-y-2">
            {unmatched > 0 && (
              <p className="text-sm text-warn">
                {unmatched} name{unmatched === 1 ? "" : "s"} didn&apos;t match anyone (highlighted). Pick the player, or leave Skip
                if he isn&apos;t in the player pool.
              </p>
            )}
            <button type="button" onClick={save} disabled={pending} className={btn}>
              {pending ? "Saving…" : `Save all (${ready.length} game${ready.length === 1 ? "" : "s"})`}
            </button>
          </div>
        )}
        {msg && (
          <p role="status" className={`text-sm font-medium ${msg.error ? "text-warn" : "text-ink"}`}>
            {msg.error ?? msg.ok}
          </p>
        )}
      </div>
    </details>
  );
}
