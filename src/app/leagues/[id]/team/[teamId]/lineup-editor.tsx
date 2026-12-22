"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Player, Position } from "@/lib/league";
import { H2, LockIcon, PosBadge, StatusPill, btn, btnGhost, fmt } from "@/components/ui";
import { dropPlayer, saveLineup } from "../../../actions";
import { issueSummary, lineupIssues, suggestLineup } from "@/lib/lineup-help";

const SLOTS = ["QB", "RB", "WR1", "WR2", "TE", "FLEX", "K", "DST"] as const;
type Slot = (typeof SLOTS)[number];
const SLOT_LABEL: Record<Slot, string> = { QB: "QB", RB: "RB", WR1: "WR", WR2: "WR", TE: "TE", FLEX: "FLEX", K: "K", DST: "DST" };

function accepts(slot: Slot, pos: Position) {
  if (slot === "FLEX") return pos === "RB" || pos === "WR" || pos === "TE";
  if (slot === "WR1" || slot === "WR2") return pos === "WR";
  return slot === pos;
}

const kickoffLabel = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });

/**
 * Lineup editor: one row per slot. Tap a starter to see who can go there (bench players
 * and other starters who fit), pick one to swap. Same saveLineup / dropPlayer actions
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
  /** Model projection for this week (mean and the ±2σ floor/ceiling), open weeks only. */
  proj?: Record<number, { mean: number; floor: number; ceiling: number }>;
}) {
  const router = useRouter();
  const [slots, setSlots] = useState<Record<Slot, number | null>>(
    () => Object.fromEntries(SLOTS.map((s) => [s, initialSlots[s] ?? null])) as Record<Slot, number | null>,
  );
  const [open, setOpen] = useState<Slot | null>(null);
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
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

  const meta = (p: Player) => {
    const m = baseMeta(p);
    const pr = proj[p.id];
    const projText = pr && hasGame(p.id) && !locked.has(p.id) ? ` · Proj ${pr.mean.toFixed(1)} (${pr.floor.toFixed(0)}–${pr.ceiling.toFixed(0)})` : "";
    if (seasonAvg[p.id] === undefined) return { ...m, text: `${m.text}${projText}` };
    return { ...m, text: `${m.text} · ${seasonAvg[p.id].toFixed(1)}/g${posRanks[p.id] ? ` · ${posRanks[p.id]}` : ""}${projText}` };
  };
  const baseMeta = (p: Player) => {
    const team = p.status === "released" ? "Released" : (p.ufl_team?.abbrev ?? "FA");
    if (former.has(p.id)) return { text: `${team} · No longer on roster`, locked: true };
    if (locked.has(p.id)) return { text: `${team} · Locked`, locked: true };
    if (kickoffs[p.id]) return { text: `${team} · ${kickoffLabel(kickoffs[p.id])}`, locked: false };
    return { text: `${team} · No game`, locked: false };
  };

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
          {anyStats && (
            <div className="mb-3 text-right">
              <div className="numeral text-3xl leading-none font-extrabold">{fmt(total, 2)}</div>
              <div className="mt-1">
                <StatusPill tone={weekFinal ? "final" : "live"}>{weekFinal ? "Final" : "Live"}</StatusPill>
              </div>
            </div>
          )}
        </div>
        <ul>
          {SLOTS.map((slot) => {
            const current = slots[slot] !== null ? byId.get(slots[slot]!) : null;
            const slotLocked = current ? locked.has(current.id) : false;
            const editable = canEdit && !slotLocked;
            const isOpen = open === slot;
            const options = players.filter(
              (p) => p.id !== slots[slot] && accepts(slot, p.position) && !locked.has(p.id),
            );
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
                  <span className={`block truncate text-sm font-semibold ${current ? "" : "text-warn"}`}>{current?.full_name ?? "Empty slot"}</span>
                  {m && (
                    <span className="flex items-center gap-1 truncate text-xs text-muted">
                      {m.locked && <LockIcon />}
                      {m.text}
                    </span>
                  )}
                </span>
                <span className="numeral w-14 shrink-0 text-right text-lg">{pts(slots[slot]) !== null ? fmt(pts(slots[slot])!) : "–"}</span>
                {editable && (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={`shrink-0 text-muted transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true">
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                )}
              </>
            );
            return (
              <li key={slot} className="border-t border-line-soft">
                {editable ? (
                  <button
                    type="button"
                    onClick={() => setOpen(isOpen ? null : slot)}
                    aria-expanded={isOpen}
                    aria-label={`${SLOT_LABEL[slot]} slot: ${current?.full_name ?? "empty"}. Change`}
                    className={`flex min-h-14 w-full items-center gap-3 px-4 py-2 sm:px-5 ${isOpen ? "bg-brand-soft" : "hover:bg-ground"}`}
                  >
                    {rowInner}
                  </button>
                ) : (
                  <div className="flex min-h-14 w-full items-center gap-3 px-4 py-2 sm:px-5">{rowInner}</div>
                )}
                {isOpen && (
                  <div className="border-t border-line-soft bg-ground px-4 py-2 sm:px-5">
                    <div className="mb-1 text-xs font-medium text-muted">Move into {SLOT_LABEL[slot]}</div>
                    <ul className="space-y-1">
                      {options.map((p) => {
                        const startingAt = SLOTS.find((s) => slots[s] === p.id);
                        const pm = meta(p);
                        return (
                          <li key={p.id}>
                            <button
                              type="button"
                              onClick={() => choose(slot, p.id)}
                              className="flex min-h-12 w-full items-center gap-3 rounded-md border border-line bg-surface px-3 py-1.5 text-left hover:border-brand/50"
                            >
                              <PosBadge pos={p.position} />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-semibold">{p.full_name}</span>
                                <span className="block truncate text-xs text-muted">
                                  {pm.text}
                                  {startingAt ? ` · starting at ${SLOT_LABEL[startingAt]} (swap)` : " · bench"}
                                </span>
                              </span>
                              <span className="numeral w-12 text-right text-base">{pts(p.id) !== null ? fmt(pts(p.id)!) : "–"}</span>
                            </button>
                          </li>
                        );
                      })}
                      {options.length === 0 && <li className="py-1 text-sm text-muted">Nobody else on your roster fits this slot right now.</li>}
                      {current && (
                        <li>
                          <button type="button" onClick={() => choose(slot, null)} className="min-h-10 w-full rounded-md px-3 text-left text-sm font-medium text-muted hover:bg-surface">
                            Leave {SLOT_LABEL[slot]} empty (scores 0)
                          </button>
                        </li>
                      )}
                    </ul>
                  </div>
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
        <ul>
          {bench.map((p) => {
            const pm = meta(p);
            return (
              <li key={p.id} className="flex min-h-14 items-center gap-3 border-t border-line-soft px-4 py-2 sm:px-5">
                <PosBadge pos={p.position} />
                <span className="min-w-0 flex-1">
                  <Link href={`/leagues/${leagueId}/players/${p.id}`} className="block truncate text-sm font-semibold hover:underline">
                    {p.full_name}
                  </Link>
                  <span className="flex items-center gap-1 truncate text-xs text-muted">
                    {pm.locked && <LockIcon />}
                    {pm.text}
                  </span>
                </span>
                <span className="numeral w-14 text-right text-lg text-muted">{pts(p.id) !== null ? fmt(pts(p.id)!) : "–"}</span>
                {canEdit && !locked.has(p.id) && (
                  <button onClick={() => drop(p)} disabled={pending} className="min-h-9 rounded-md px-2 text-xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-40">
                    Drop
                  </button>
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
