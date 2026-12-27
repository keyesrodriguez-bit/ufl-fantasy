"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Player, Position } from "@/lib/league";
import { H2, LockIcon, PosBadge, StatusPill, btn, btnGhost, fmt } from "@/components/ui";
import { dropPlayer, saveLineup, setAutoSub } from "../../../actions";
import { issueSummary, lineupIssues, suggestLineup } from "@/lib/lineup-help";
import { AUTO_SUB_LABEL, autoSubOptions, brokenPairs, type AutoSub, type AutoSubRules } from "@/lib/auto-subs";
import { SwapSheet } from "./swap-sheet";
import { kickoffLabel } from "@/lib/roster-stats";
import { RosterCells, RosterHead, RosterLine, ScoreOrProj, type RosterCols, type RosterStat } from "./roster-cells";

const SLOTS = ["QB", "RB", "WR1", "WR2", "TE", "FLEX", "K", "DST"] as const;
type Slot = (typeof SLOTS)[number];
const SLOT_LABEL: Record<Slot, string> = { QB: "QB", RB: "RB", WR1: "WR", WR2: "WR", TE: "TE", FLEX: "FLEX", K: "K", DST: "DST" };

function accepts(slot: Slot, pos: Position) {
  if (slot === "FLEX") return pos === "RB" || pos === "WR" || pos === "TE";
  if (slot === "WR1" || slot === "WR2") return pos === "WR";
  return slot === pos;
}

const LockMark = () => (
  <span className="shrink-0">
    <LockIcon />
    <span className="sr-only">Locked. </span>
  </span>
);

/**
 * Lineup editor: one row per slot. Tap a starter to see who can go there (bench players
 * and other starters who fit) in a sheet, pick one to swap or set an auto-sub. Same saveLineup / dropPlayer actions
 * and the same swap rules as before.
 */
export function LineupEditor({
  leagueId,
  teamId,
  week,
  players,
  initialSlots,
  lockedIds,
  canEdit,
  points,
  kickoffs,
  weekFinal,
  formerIds = [],
  seasonAvg = {},
  posRanks = {},
  weekHasGames = false,
  proj = {},
  matchups = {},
  lastPoints = {},
  pairs = [],
  subRules = { max: 0, laterOnly: false },
}: {
  leagueId: string;
  teamId: string;
  week: number;
  players: Player[];
  initialSlots: Record<string, number>;
  lockedIds: number[];
  canEdit: boolean;
  points: Record<number, number | null>;
  kickoffs: Record<number, string>;
  weekFinal: boolean;
  /** On the team that week but no longer on the roster (history only, locked). */
  formerIds?: number[];
  /** Season points per game by player id. */
  seasonAvg?: Record<number, number>;
  /** League-wide position rank by PPG, e.g. "WR3". */
  posRanks?: Record<number, string>;
  /** Does this week have any real UFL games scheduled? (No → don't flag "no game".) */
  weekHasGames?: boolean;
  /** Model projection for this week, open weeks only. */
  proj?: Record<number, { mean: number }>;
  /** This week's opponent, game weather and the opponent's rank against his position. */
  matchups?: Record<number, { opp: string; weather: string | null; rank: { rank: number; teams: number } | null }>;
  /** Points in the week before this one. */
  lastPoints?: Record<number, number>;
  /** This week's auto-subs (saved). */
  pairs?: AutoSub[];
  subRules?: AutoSubRules;
}) {
  const router = useRouter();
  const [slots, setSlots] = useState<Record<Slot, number | null>>(
    () => Object.fromEntries(SLOTS.map((s) => [s, initialSlots[s] ?? null])) as Record<Slot, number | null>,
  );
  const [open, setOpen] = useState<Slot | null>(null);
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  const [subError, setSubError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const byId = new Map(players.map((p) => [p.id, p]));
  const locked = new Set(lockedIds);
  const starters = new Set(Object.values(slots).filter((v): v is number => v !== null));
  const former = new Set(formerIds);
  const bench = players.filter((p) => !starters.has(p.id));
  const dirty = SLOTS.some((s) => (initialSlots[s] ?? null) !== slots[s]);

  function choose(slot: Slot, newId: number | null) {
    setMsg(null);
    setSlots((prev) => {
      const next = { ...prev };
      const oldId = prev[slot];
      // If the chosen player already starts elsewhere, swap them (when the swap is legal).
      const from = newId === null ? undefined : SLOTS.find((s) => s !== slot && prev[s] === newId);
      if (from) {
        const old = oldId !== null ? byId.get(oldId) : null;
        next[from] = old && accepts(from, old.position) ? oldId : null;
      }
      next[slot] = newId;
      return next;
    });
    setOpen(null);
  }

  function save() {
    setMsg(null);
    startTransition(async () => {
      const res = await saveLineup(leagueId, teamId, week, slots);
      setMsg(res ?? { ok: "Lineup saved." });
      router.refresh();
    });
  }

  function pairUp(starterId: number, subId: number | null) {
    setSubError(undefined);
    startTransition(async () => {
      const res = await setAutoSub(leagueId, teamId, week, starterId, subId);
      if (res?.error) return setSubError(res.error);
      setOpen(null);
      setMsg(res);
      router.refresh();
    });
  }
  function openSlot(slot: Slot | null) {
    setSubError(undefined);
    setOpen(slot);
  }

  function reset() {
    setSlots(Object.fromEntries(SLOTS.map((s) => [s, initialSlots[s] ?? null])) as Record<Slot, number | null>);
    setOpen(null);
    setMsg(null);
  }

  const hasGame = (id: number) => !weekHasGames || !!kickoffs[id];
  const issues = lineupIssues(slots, players, hasGame, (id) => locked.has(id));
  // Projection for the "Best lineup" button: the model's mean (season PPG if no model), -1 with no game.
  const projection = (id: number) => (hasGame(id) ? (proj[id]?.mean ?? seasonAvg[id] ?? 0) : -1);
  const suggested = suggestLineup(slots, players.filter((p) => !former.has(p.id)), projection, (id) => locked.has(id));
  const suggestionDiffers = SLOTS.some((s) => suggested[s] !== slots[s]);
  function applyBest() {
    setMsg(null);
    setOpen(null);
    setSlots(suggested);
  }
  const pts = (id: number | null) => (id !== null && points[id] !== undefined && points[id] !== null ? points[id]! : null);
  const savedStarters = SLOTS.map((s) => initialSlots[s]).filter((v): v is number => v !== undefined && v !== null);
  const total = savedStarters.reduce((sum, id) => sum + (pts(id) ?? 0), 0);
  const anyStats = players.some((p) => pts(p.id) !== null);

  // Team, opponent, kickoff and weather. The lock icon says "locked", so the line can keep the matchup.
  const meta = (p: Player) => {
    const team = p.status === "released" ? "Released" : (p.ufl_team?.abbrev ?? "FA");
    if (former.has(p.id)) return { text: `${team} · No longer on roster`, locked: true };
    const g = matchups[p.id];
    if (!kickoffs[p.id] || !g) return { text: `${team} · No game`, locked: locked.has(p.id) };
    return { text: [`${team} ${g.opp}`, kickoffLabel(kickoffs[p.id]), g.weather].filter(Boolean).join(" · "), locked: locked.has(p.id) };
  };
  const stat = (id: number): RosterStat => ({
    pts: pts(id),
    last: lastPoints[id] ?? null,
    avg: seasonAvg[id] ?? null,
    proj: proj[id] ?? null,
    opp: matchups[id]?.rank ?? null,
  });
  const cols: RosterCols = {
    opp: players.some((p) => matchups[p.id]?.rank),
    lastWeek: week > 1 ? week - 1 : null,
    proj: Object.keys(proj).length > 0,
  };
  // Points already scored plus projections for everyone still to come, for the lineup on screen.
  const projTotal = Object.values(slots).reduce<number>((sum, id) => (id === null ? sum : sum + (pts(id) ?? proj[id]?.mean ?? 0)), 0);
  const removed = dirty ? brokenPairs(slots, players, pairs) : [];
  const nameLine = (p: Player) =>
    posRanks[p.id] ? <span className="ml-1.5 text-xs font-normal text-muted">{posRanks[p.id]}</span> : null;

  function drop(p: Player) {
    if (!window.confirm(`Drop ${p.full_name}? Other teams can claim him for the next 24 hours.`)) return;
    setMsg(null);
    startTransition(async () => {
      const res = await dropPlayer(leagueId, teamId, p.id);
      setMsg(res ?? null);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
        <div className="flex items-end justify-between gap-3 px-4 pt-4 pb-2 sm:px-5">
          <div>
            <H2>Starters</H2>
            {canEdit && (
              <button
                type="button"
                onClick={applyBest}
                disabled={!suggestionDiffers || pending}
                title="Starts your highest-projected players who have a game this week. Locked players stay put. Review, then save."
                className="-mt-1 mb-2 inline-flex min-h-9 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-ground disabled:opacity-45"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <path d="M13 2L3 14h9l-1 8 10-12h-9z" />
                </svg>
                {suggestionDiffers ? "Best projected lineup" : "Best lineup is set"}
              </button>
            )}
          </div>
          <div className="mb-3 flex items-end gap-5 text-right">
            {cols.proj && (
              <div>
                <div className={`numeral leading-none ${anyStats ? "text-xl text-muted" : "text-3xl font-extrabold"}`}>{fmt(projTotal, 2)}</div>
                <div className="mt-1 text-xs text-muted">Projected</div>
              </div>
            )}
            {anyStats && (
              <div>
                <div className="numeral text-3xl leading-none font-extrabold">{fmt(total, 2)}</div>
                <div className="mt-1">
                  <StatusPill tone={weekFinal ? "final" : "live"}>{weekFinal ? "Final" : "Live"}</StatusPill>
                </div>
              </div>
            )}
          </div>
        </div>
        <RosterHead cols={cols} trailing={canEdit} />
        <ul>
          {SLOTS.map((slot) => {
            const current = slots[slot] !== null ? byId.get(slots[slot]!) : null;
            const slotLocked = current ? locked.has(current.id) : false;
            const editable = canEdit && !slotLocked;
            const pair = current ? pairs.find((a) => a.starterId === current.id) : undefined;
            const m = current ? meta(current) : null;
            const rowInner = (
              <>
                {current ? (
                  <PosBadge pos={current.position} label={SLOT_LABEL[slot]} />
                ) : (
                  <span className="inline-flex h-6 w-10 shrink-0 items-center justify-center rounded-md border border-dashed border-warn/60 text-[11px] font-bold text-warn">
                    {SLOT_LABEL[slot]}
                  </span>
                )}
                <span className="min-w-0 flex-1 text-left">
                  <span className={`block truncate text-sm font-semibold ${current ? "" : "text-warn"}`}>
                    {current?.full_name ?? "Empty slot"}
                    {current && nameLine(current)}
                  </span>
                  {m && (
                    <span className="flex items-center gap-1 truncate text-xs text-muted">
                      {m.locked && <LockMark />}
                      <span className="truncate">{m.text}</span>
                    </span>
                  )}
                  {current && <RosterLine s={stat(current.id)} cols={cols} />}
                  {pair && (
                    <span className="block truncate text-xs font-medium text-ink">
                      Auto-sub: {byId.get(pair.subId)?.full_name ?? "former player"}
                      {AUTO_SUB_LABEL[pair.state] && <span className="font-normal text-muted"> · {AUTO_SUB_LABEL[pair.state]}</span>}
                    </span>
                  )}
                </span>
                {current && (
                  <>
                    <RosterCells s={stat(current.id)} cols={cols} />
                    <ScoreOrProj s={stat(current.id)} className="md:hidden" />
                  </>
                )}
                {canEdit && (
                  <span className={`${editable ? "flex" : "hidden md:flex"} shrink-0 justify-end md:w-11`}>
                    {editable && (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-muted" aria-hidden="true">
                        <path d="M6 9l6 6 6-6" />
                      </svg>
                    )}
                  </span>
                )}
              </>
            );
            return (
              <li key={slot} className="border-t border-line-soft">
                {editable ? (
                  <button
                    type="button"
                    onClick={() => openSlot(slot)}
                    aria-haspopup="dialog"
                    aria-label={`${SLOT_LABEL[slot]} slot: ${current?.full_name ?? "empty"}. Change`}
                    className={`flex min-h-14 w-full items-center gap-2 px-4 md:gap-3 py-2 sm:px-5 hover:bg-ground`}
                  >
                    {rowInner}
                  </button>
                ) : (
                  <div className="flex min-h-14 w-full items-center gap-2 px-4 md:gap-3 py-2 sm:px-5">{rowInner}</div>
                )}
              </li>
            );
          })}
        </ul>
        {issues.length > 0 && canEdit && (
          <p role="status" className="border-t border-line-soft bg-warn-soft px-4 py-2 text-sm text-warn sm:px-5">
            {issueSummary(issues)}. They score 0.
          </p>
        )}
        {cols.opp && (
          <p className="border-t border-line-soft px-4 py-2.5 text-xs text-muted sm:px-5">
            Opp is how this week&apos;s opponent ranks against his position: 1st is the toughest matchup, last is the easiest.
          </p>
        )}
        {weekFinal && (
          <p className="border-t border-line-soft px-4 py-2.5 text-xs text-muted sm:px-5">
            Week {week} is final: this is the lineup that scored, and it can&apos;t change.
          </p>
        )}
        {canEdit && (
          <p className="border-t border-line-soft px-4 py-2.5 text-xs text-muted sm:px-5">
            Tap a starter to swap. Saving applies to week {week} and every week after it. Players lock at their game&apos;s kickoff.
          </p>
        )}
      </section>

      {open && canEdit && (() => {
        const slot = open;
        const current = slots[slot] !== null ? (byId.get(slots[slot]!) ?? null) : null;
        const fits = players.filter((p) => p.id !== current?.id && accepts(slot, p.position) && !locked.has(p.id));
        const at = (id: number) => SLOTS.find((s) => slots[s] === id);
        return (
          <SwapSheet
            key={slot}
            slotLabel={SLOT_LABEL[slot]}
            current={current}
            starters={fits.flatMap((p) => (at(p.id) ? [{ slot: SLOT_LABEL[at(p.id)!], player: p }] : []))}
            bench={fits.filter((p) => !at(p.id))}
            onSwap={(id) => choose(slot, id)}
            onClose={() => openSlot(null)}
            meta={(p) => meta(p).text}
            score={(p) => <ScoreOrProj s={stat(p.id)} />}
            autoSub={
              current && subRules.max > 0
                ? {
                    rules: subRules,
                    used: pairs.length,
                    pair: pairs.find((a) => a.starterId === current.id),
                    options: autoSubOptions(slot, slots, players, pairs, kickoffs, (id) => locked.has(id), subRules.laterOnly),
                    blocked: dirty ? "Save your lineup first" : null,
                    pending,
                    error: subError,
                    onSet: (subId) => pairUp(current.id, subId),
                  }
                : undefined
            }
          />
        );
      })()}

      {/* Save bar: sticks above the phone tab bar while there are unsaved changes. */}
      {canEdit && (dirty || msg) && (
        <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface p-3 shadow-lg sm:bottom-4">
          {dirty && (
            <>
              <button onClick={save} disabled={pending} className={btn}>
                {pending ? "Saving…" : "Save lineup"}
              </button>
              <button onClick={reset} disabled={pending} className={btnGhost}>
                Undo changes
              </button>
              {removed.length > 0 && (
                <p className="text-sm text-warn">
                  Saving removes the auto-sub for {removed.map((a) => byId.get(a.starterId)?.full_name ?? "a starter").join(", ")}.
                </p>
              )}
            </>
          )}
          {msg?.error && (
            <p role="alert" className="text-sm font-medium text-danger">
              {msg.error}
            </p>
          )}
          {msg?.ok && !dirty && <p className="text-sm font-medium text-brand">{msg.ok}</p>}
        </div>
      )}

      <section className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
        <div className="px-4 pt-4 sm:px-5">
          <H2 aside={<span className="text-xs text-muted">{bench.length} players</span>}>Bench</H2>
        </div>
        {bench.length > 0 && <RosterHead cols={cols} trailing={canEdit} />}
        <ul>
          {bench.map((p) => {
            const pm = meta(p);
            return (
              <li key={p.id} className="flex min-h-14 items-center gap-2 border-t md:gap-3 border-line-soft px-4 py-2 sm:px-5">
                <PosBadge pos={p.position} />
                <span className="min-w-0 flex-1">
                  <Link href={`/leagues/${leagueId}/players/${p.id}`} className="block truncate text-sm font-semibold hover:underline">
                    {p.full_name}
                    {nameLine(p)}
                  </Link>
                  <span className="flex items-center gap-1 truncate text-xs text-muted">
                    {pm.locked && <LockMark />}
                    <span className="truncate">{pm.text}</span>
                  </span>
                  <RosterLine s={stat(p.id)} cols={cols} />
                </span>
                <RosterCells s={stat(p.id)} cols={cols} />
                <ScoreOrProj s={stat(p.id)} className="md:hidden" />
                {canEdit && (
                  <span className={`${locked.has(p.id) ? "hidden md:flex" : "flex"} w-8 shrink-0 justify-end md:w-11`}>
                    {!locked.has(p.id) && (
                      <button onClick={() => drop(p)} disabled={pending} className="min-h-11 rounded-md px-0.5 text-xs font-semibold text-danger md:min-h-9 md:px-2 hover:bg-danger-soft disabled:opacity-40">
                        Drop
                      </button>
                    )}
                  </span>
                )}
              </li>
            );
          })}
          {bench.length === 0 && <li className="border-t border-line-soft px-4 py-3 text-sm text-muted sm:px-5">Nobody on the bench.</li>}
        </ul>
        {canEdit && (
          <p className="border-t border-line-soft px-4 py-2.5 text-xs text-muted sm:px-5">
            To drop a starter, move him to the bench first. Add players on the Players tab.
          </p>
        )}
      </section>
    </div>
  );
}
