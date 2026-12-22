"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { dropChoices, type RosterLimits } from "@/lib/roster";
import { H2, LockIcon, PosBadge, btn, btnGhost } from "@/components/ui";
import { addFreeAgent, submitClaim } from "../../../actions";

export type PickerPlayer = {
  id: number;
  name: string;
  position: string;
  /** "BHAM · RB12 · Proj 9.1" */
  meta: string;
  ppg: number | null;
  locked: boolean;
};

/**
 * Adding a player, step 2: he's chosen, so show the whole team (starters, then
 * bench) and ask who goes. Nothing happens until the pick is confirmed. A free agent joins
 * right away; a player on waivers gets a claim.
 */
export function DropPicker({
  leagueId,
  teamId,
  add,
  claimRuns,
  starters,
  bench,
  limits,
}: {
  leagueId: string;
  teamId: string;
  add: PickerPlayer;
  /** On waivers: when the claim runs ("Wed 9 AM ET"). null = free agent, added right away. */
  claimRuns: string | null;
  starters: { slot: string; player: PickerPlayer }[];
  bench: PickerPlayer[];
  limits: RosterLimits;
}) {
  const router = useRouter();
  /** undefined = not chosen yet, null = add without dropping anyone. */
  const [drop, setDrop] = useState<PickerPlayer | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const roster = [...starters.map((s) => s.player), ...bench];
  const isClaim = claimRuns !== null;
  const { noDropOk, allowed: fits, reason } = dropChoices(roster, add, limits);
  // Someone who already played can go out in a claim (it waits), but not in a move that happens now.
  const byId = new Map(roster.map((p) => [p.id, p]));
  const allowed = isClaim ? fits : fits.filter((p) => !byId.get(p.id)?.locked);
  const legal = new Set(allowed.map((p) => p.id));
  const max = limits.position_max[add.position];
  const have = roster.filter((p) => p.position === add.position).length;
  const blockedText =
    max !== undefined && have >= max ? `Leaves ${have + 1} ${add.position} (limit ${max})` : "Doesn't make room";
  const back = `/leagues/${leagueId}/players?team=${teamId}`;

  const pick = (p: PickerPlayer | null) => {
    setErr(null);
    setDrop(p);
  };
  const submit = () =>
    start(async () => {
      setErr(null);
      const res = await (isClaim ? submitClaim : addFreeAgent)(leagueId, teamId, add.id, drop?.id ?? null);
      if (res?.error) setErr(res.error);
      // Replace, so Back goes to Players instead of a move that's already made.
      else router.replace(isClaim ? `/leagues/${leagueId}/moves?team=${teamId}&sent=claim` : `/leagues/${leagueId}/team/${teamId}?added=${add.id}`);
    });

  const row = (p: PickerPlayer, slot?: string) => {
    const ok = legal.has(p.id);
    const on = drop?.id === p.id;
    return (
      <li key={p.id} className={`flex min-h-14 items-center gap-3 border-t border-line-soft px-4 py-2 sm:px-5 ${on ? "bg-danger-soft" : ""}`}>
        <span className={`flex min-w-0 flex-1 items-center gap-3 ${ok ? "" : "opacity-50"}`}>
          <PosBadge pos={p.position} label={slot} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{p.name}</span>
            <span className="flex items-center gap-1 truncate text-xs text-muted">
              {p.locked && <LockIcon />}
              {p.meta}
            </span>
            {!ok && <span className="block text-xs text-ink">{!isClaim && p.locked && fits.some((f) => f.id === p.id) ? "Already played" : blockedText}</span>}
          </span>
          <span className="shrink-0 text-right">
            <span className="numeral block text-lg leading-none">{p.ppg === null ? "–" : p.ppg.toFixed(1)}</span>
            <span className="block text-[11px] text-muted">per game</span>
          </span>
        </span>
        <button
          type="button"
          disabled={!ok || pending}
          aria-pressed={on}
          aria-label={`Drop ${p.name}`}
          onClick={() => pick(p)}
          className={`min-h-10 w-[4.75rem] shrink-0 rounded-md border text-xs font-semibold disabled:opacity-35 ${
            on ? "border-danger bg-danger text-white" : "border-danger/25 bg-surface text-danger hover:bg-danger-soft"
          }`}
        >
          {on ? "Dropping" : "Drop"}
        </button>
      </li>
    );
  };

  return (
    <div className="space-y-4">
      <section className="rounded-card bg-ink p-4 text-white sm:p-5">
        <div className="font-display text-[13px] font-bold uppercase tracking-[0.08em] text-win">{isClaim ? "Waiver claim" : "Free agent"}</div>
        <h2 className="mt-1 text-lg font-bold">
          Adding {add.name}: {noDropOk ? "want to drop anyone?" : "who are you dropping?"}
        </h2>
        <p className="mt-0.5 text-sm text-ink-muted">
          {[add.position, add.meta, add.ppg === null ? "No stats yet" : `${add.ppg.toFixed(1)} per game`].filter(Boolean).join(" · ")}
        </p>
        <p className="mt-2 text-sm">
          {allowed.length === 0 && !noDropOk
            ? fits.length > 0
              ? "Everyone you could drop for him has already played. Try again once the week is final."
              : "There's no one you could drop to make room for him."
            : (reason ?? "You have room for him, so a drop is optional.")}{" "}
          <span className="text-ink-muted">{isClaim ? `Your claim runs ${claimRuns}. You only lose the player if you win it.` : "He joins your team right away."}</span>
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {noDropOk && (
            <button type="button" disabled={pending} onClick={() => pick(null)} aria-pressed={drop === null} className="inline-flex min-h-11 items-center rounded-md bg-white px-4 text-sm font-semibold text-ink disabled:opacity-45">
              Add without dropping anyone
            </button>
          )}
          <Link href={back} className="inline-flex min-h-11 items-center rounded-md border border-ink-muted px-4 text-sm font-semibold text-white hover:bg-ink-2">
            Cancel
          </Link>
        </div>
      </section>

      <section className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
        <div className="px-4 pt-4 sm:px-5">
          <H2>Starters</H2>
        </div>
        <ul>
          {starters.map((s) => row(s.player, s.slot))}
          {starters.length === 0 && <li className="border-t border-line-soft px-4 py-3 text-sm text-muted sm:px-5">No starters set.</li>}
        </ul>
      </section>
      <section className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
        <div className="px-4 pt-4 sm:px-5">
          <H2 aside={<span className="text-xs text-muted">{bench.length} players</span>}>Bench</H2>
        </div>
        <ul>
          {bench.map((p) => row(p))}
          {bench.length === 0 && <li className="border-t border-line-soft px-4 py-3 text-sm text-muted sm:px-5">Nobody on the bench.</li>}
        </ul>
      </section>

      {drop !== undefined && (
        <div
          role="region"
          aria-label={isClaim ? "Confirm claim" : "Confirm add"}
          className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 rounded-card border border-line bg-surface p-3 shadow-lg sm:bottom-4"
        >
          <div className="mb-2 text-sm">
            <span className="font-semibold text-ink">Add</span> {add.name} · <span className="font-semibold text-danger">Drop</span> {drop ? drop.name : "nobody"}
          </div>
          {drop?.locked && <p className="mb-2 text-xs text-warn">His game has started, so this claim waits until the week is final.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={submit} disabled={pending} className={btn}>
              {isClaim ? (pending ? "Submitting…" : "Submit claim") : pending ? "Adding…" : "Add to my team"}
            </button>
            <button type="button" onClick={() => setDrop(undefined)} disabled={pending} className={btnGhost}>
              Change
            </button>
          </div>
          {err && (
            <p role="alert" className="mt-2 text-sm font-medium text-danger">
              {err}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
