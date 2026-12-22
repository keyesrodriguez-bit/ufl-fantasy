import { fmt } from "@/components/ui";
import { matchupTone, ordinal } from "@/lib/roster-stats";

export type RosterStat = {
  /** Points this week, null = no box score yet. */
  pts: number | null;
  /** Points the week before, null = didn't play. */
  last: number | null;
  avg: number | null;
  proj: { mean: number; floor: number; ceiling: number } | null;
  /** How the opponent ranks against his position: 1 = toughest. */
  opp: { rank: number; teams: number } | null;
};
/** Which columns this week has: no "last week" in week 1, no projections once final. */
export type RosterCols = { opp: boolean; lastWeek: number | null; proj: boolean };

const COL = { opp: "w-10", last: "w-11", avg: "w-10", proj: "w-14", pts: "w-14" };
const TONE = { tough: "font-semibold text-danger", easy: "font-semibold text-pos-qb" };
const one = (n: number | null) => (n === null ? "–" : n.toFixed(1));
const oppTone = (o: RosterStat["opp"]) => {
  const tone = o && matchupTone(o.rank, o.teams);
  return tone ? TONE[tone] : "";
};

/** Column titles (wide screens only; phones label each number in the row). */
export function RosterHead({ cols, trailing }: { cols: RosterCols; trailing: boolean }) {
  return (
    <div aria-hidden="true" className="hidden items-end gap-3 border-t border-line-soft bg-ground px-5 py-1.5 text-right text-[11px] font-semibold text-muted md:flex">
      <span className="flex-1 text-left">Player</span>
      {cols.opp && <span className={COL.opp}>Opp</span>}
      {cols.lastWeek !== null && <span className={COL.last}>Wk {cols.lastWeek}</span>}
      <span className={COL.avg}>Avg</span>
      {cols.proj && <span className={COL.proj}>Proj</span>}
      <span className={COL.pts}>Pts</span>
      {trailing && <span className="w-11" />}
    </div>
  );
}

/** Wide screens: one column per number. */
export function RosterCells({ s, cols }: { s: RosterStat; cols: RosterCols }) {
  return (
    <span className="hidden shrink-0 items-center gap-3 text-right text-sm tabular-nums md:flex">
      {cols.opp && <span className={`${COL.opp} ${oppTone(s.opp)}`}>{s.opp ? ordinal(s.opp.rank) : "–"}</span>}
      {cols.lastWeek !== null && <span className={COL.last}>{one(s.last)}</span>}
      <span className={COL.avg}>{one(s.avg)}</span>
      {cols.proj && (
        <span className={`${COL.proj} leading-tight`}>
          <span className="block font-semibold">{one(s.proj?.mean ?? null)}</span>
          {s.proj && (
            <span className="block text-[11px] text-muted">
              {s.proj.floor.toFixed(0)}–{s.proj.ceiling.toFixed(0)}
            </span>
          )}
        </span>
      )}
      <span className={`numeral ${COL.pts} text-lg`}>{s.pts === null ? "–" : fmt(s.pts)}</span>
    </span>
  );
}

/** Phones: the same numbers as a labeled line under the matchup. */
export function RosterLine({ s, cols }: { s: RosterStat; cols: RosterCols }) {
  const items = [
    cols.opp && s.opp && { k: "Opp", v: ordinal(s.opp.rank), tone: oppTone(s.opp) },
    cols.lastWeek !== null && s.last !== null && { k: `Wk ${cols.lastWeek}`, v: s.last.toFixed(1), tone: "" },
    s.avg !== null && { k: "Avg", v: s.avg.toFixed(1), tone: "" },
  ].filter((x) => !!x);
  if (!items.length) return null;
  return (
    <span className="block truncate text-xs text-muted md:hidden">
      {items.map((x, i) => (
        <span key={x.k}>
          {i > 0 && " · "}
          {x.k} <span className={x.tone}>{x.v}</span>
        </span>
      ))}
    </span>
  );
}

/** One number for narrow spots: the score once it's in (projection under it), the projection until then. */
export function ScoreOrProj({ s, className = "" }: { s: RosterStat; className?: string }) {
  const { pts, proj } = s;
  return (
    <span className={`w-[52px] shrink-0 text-right leading-none ${className}`}>
      <span className="numeral block text-lg leading-none">{pts !== null ? fmt(pts) : proj ? proj.mean.toFixed(1) : "–"}</span>
      {proj && <span className="mt-1 block text-[11px] text-muted">{pts !== null ? `Proj ${proj.mean.toFixed(1)}` : "Proj"}</span>}
    </span>
  );
}
