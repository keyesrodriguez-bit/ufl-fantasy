"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Player } from "@/lib/league";
import type { AutoSub, AutoSubRules } from "@/lib/auto-subs";
import { PosBadge } from "@/components/ui";

const LinkMark = () => (
  <span className="inline-flex h-6 w-10 shrink-0 items-center justify-center rounded-md bg-ink text-white">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M9 15l6-6M11 6.5l1.5-1.5a4.2 4.2 0 0 1 6 6L17 12.5M13 17.5L11.5 19a4.2 4.2 0 0 1-6-6L7 11.5" />
    </svg>
  </span>
);
const Badge = ({ children }: { children: ReactNode }) => (
  <span className="inline-flex h-6 w-10 shrink-0 items-center justify-center rounded-md bg-pos-dst-bg text-[11px] font-bold text-pos-dst">{children}</span>
);
const row = "flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left sm:px-5";
const tap = `${row} hover:bg-ground disabled:opacity-50 disabled:hover:bg-transparent`;

/**
 * Bottom sheet for one lineup slot: the starter, who can swap in (other starters, then the
 * bench), and the auto-sub row last. The auto-sub row opens a second list in the same sheet.
 */
export function SwapSheet({
  slotLabel,
  current,
  starters,
  bench,
  autoSub,
  onSwap,
  onClose,
  meta,
  score,
}: {
  slotLabel: string;
  current: Player | null;
  /** Players starting in another slot who fit here. */
  starters: { slot: string; player: Player }[];
  bench: Player[];
  /** Missing when the league has auto-subs off or the slot is empty. */
  autoSub?: {
    rules: AutoSubRules;
    used: number;
    pair?: AutoSub;
    options: Player[];
    /** Why it can't be set right now, if it can't. */
    blocked: string | null;
    pending: boolean;
    error?: string;
    onSet: (subId: number | null) => void;
  };
  onSwap: (playerId: number | null) => void;
  onClose: () => void;
  meta: (p: Player) => string;
  score: (p: Player) => ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, []);

  const who = (p: Player) => (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">
          {p.full_name} <span className="ml-0.5 text-xs font-normal text-muted">{p.position}</span>
        </span>
        <span className="block truncate text-xs text-muted">{meta(p)}</span>
      </span>
      {score(p)}
    </>
  );
  const sub = autoSub?.pair ? autoSub.options.find((p) => p.id === autoSub.pair!.subId) : undefined;
  const left = autoSub ? Math.max(0, autoSub.rules.max - autoSub.used) : 0;
  const divider = (text: string) => (
    <div className="flex items-center gap-3 border-t border-line bg-surface px-4 pt-3 pb-1 sm:px-5">
      <h3 className="font-display text-[13px] font-bold uppercase tracking-[0.08em] text-muted">{text}</h3>
    </div>
  );

  return (
    <dialog
      ref={ref}
      aria-labelledby="swap-title"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      className="mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-2xl bg-surface p-0 text-ink shadow-lg backdrop:bg-ink/60 sm:mb-auto sm:rounded-2xl"
    >
      <div className="pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="sticky top-0 z-10 border-b border-line bg-ground">
          <div className="mx-auto mt-2 h-1 w-12 rounded-full bg-line sm:hidden" aria-hidden="true" />
          <div className="grid grid-cols-[4rem_1fr_4rem] items-center px-2 py-1">
            {picking ? (
              <button type="button" onClick={() => setPicking(false)} className="min-h-11 text-sm font-semibold text-muted">
                Back
              </button>
            ) : (
              <span />
            )}
            <h2 id="swap-title" className="text-center font-display text-xl font-bold">
              {picking ? "Set an auto-sub" : "Swap player"}
            </h2>
            <button type="button" onClick={() => ref.current?.close()} className="min-h-11 text-sm font-semibold text-muted">
              Close
            </button>
          </div>
          <div className={row}>
            {current ? <PosBadge pos={current.position} label={slotLabel} /> : <Badge>{slotLabel}</Badge>}
            {current ? who(current) : <span className="text-sm font-semibold text-warn">Empty slot</span>}
          </div>
        </div>

        {picking && autoSub && current ? (
          <>
            {divider(`If ${current.full_name} doesn't play`)}
            <ul>
              {autoSub.options.map((p) => {
                const chosen = p.id === autoSub.pair?.subId;
                return (
                  <li key={p.id} className="border-t border-line-soft first:border-t-0">
                    <button type="button" aria-pressed={chosen} disabled={autoSub.pending} onClick={() => autoSub.onSet(p.id)} className={`${tap} ${chosen ? "bg-brand-soft" : ""}`}>
                      <Badge>BN</Badge>
                      {who(p)}
                    </button>
                  </li>
                );
              })}
              {autoSub.options.length === 0 && (
                <li className="px-4 py-3 text-sm text-muted sm:px-5">
                  Nobody on your bench can back him up: a sub has to fit this slot, have a game that hasn&apos;t started
                  {autoSub.rules.laterOnly ? ", play at the same time or later," : ""} and not be paired already.
                </li>
              )}
            </ul>
            {autoSub.pair && (
              <button type="button" disabled={autoSub.pending} onClick={() => autoSub.onSet(null)} className="min-h-12 w-full border-t border-line-soft px-4 text-left text-sm font-semibold text-danger disabled:opacity-50 sm:px-5">
                Remove auto-sub
              </button>
            )}
            {autoSub.error && (
              <p role="alert" className="px-4 py-2 text-sm font-medium text-danger sm:px-5">
                {autoSub.error}
              </p>
            )}
            <p className="border-t border-line-soft px-4 pt-2.5 text-xs text-muted sm:px-5">
              He goes in when the week is finalized if {current.full_name} has no stats. Both players lock when the first of their games starts.
            </p>
          </>
        ) : (
          <>
            {divider("Choose player to swap")}
            <ul>
              {starters.map(({ slot, player }) => (
                <li key={player.id}>
                  <button type="button" onClick={() => onSwap(player.id)} className={tap}>
                    <PosBadge pos={player.position} label={slot} />
                    {who(player)}
                  </button>
                </li>
              ))}
              {starters.length === 0 && bench.length === 0 && (
                <li className="px-4 py-3 text-sm text-muted sm:px-5">Nobody else on your roster fits this slot right now.</li>
              )}
            </ul>
            {(bench.length > 0 || current) && divider("Bench")}
            <ul>
              {bench.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => onSwap(p.id)} className={tap}>
                    <Badge>BN</Badge>
                    {who(p)}
                  </button>
                </li>
              ))}
              {current && (
                <li>
                  <button type="button" onClick={() => onSwap(null)} className={tap}>
                    <Badge>BN</Badge>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">Empty</span>
                      <span className="block text-xs text-muted">Leave {slotLabel} empty (scores 0)</span>
                    </span>
                  </button>
                </li>
              )}
            </ul>
            {autoSub && (
              <button
                type="button"
                disabled={!!autoSub.blocked || (!autoSub.pair && left === 0)}
                onClick={() => setPicking(true)}
                className={`${tap} border-t border-line`}
              >
                <LinkMark />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{sub ? `Auto-sub: ${sub.full_name}` : "Set an auto-sub"}</span>
                  <span className="block text-xs text-muted">
                    {autoSub.blocked ?? (sub ? "Tap to change or remove" : "Goes in if the starter doesn't play")}
                  </span>
                </span>
                <span className="shrink-0 text-xs font-semibold text-muted">
                  {left}/{autoSub.rules.max} left
                </span>
              </button>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
