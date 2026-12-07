"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Player, Position } from "@/lib/league";
import { Card, H2, PosBadge, btn, input } from "@/components/ui";
import { dropPlayer, saveLineup } from "../../../actions";

const SLOTS = ["QB", "RB", "WR1", "WR2", "TE", "FLEX", "K", "DST"] as const;
type Slot = (typeof SLOTS)[number];
const SLOT_LABEL: Record<Slot, string> = { QB: "QB", RB: "RB", WR1: "WR", WR2: "WR", TE: "TE", FLEX: "FLEX", K: "K", DST: "DST" };

function accepts(slot: Slot, pos: Position) {
  if (slot === "FLEX") return pos === "RB" || pos === "WR" || pos === "TE";
  if (slot === "WR1" || slot === "WR2") return pos === "WR";
  return slot === pos;
}

export function LineupEditor({
  leagueId,
  teamId,
  week,
  players,
  initialSlots,
  lockedIds,
  canEdit,
  points,
  weekFinal,
}: {
  leagueId: string;
  teamId: string;
  week: number;
  players: Player[];
  initialSlots: Record<string, number>;
  lockedIds: number[];
  canEdit: boolean;
  points: Record<number, number | null>;
  weekFinal: boolean;
}) {
  const router = useRouter();
  const [slots, setSlots] = useState<Record<Slot, number | null>>(
    () => Object.fromEntries(SLOTS.map((s) => [s, initialSlots[s] ?? null])) as Record<Slot, number | null>,
  );
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const byId = new Map(players.map((p) => [p.id, p]));
  const locked = new Set(lockedIds);
  const starters = new Set(Object.values(slots).filter((v): v is number => v !== null));
  const bench = players.filter((p) => !starters.has(p.id));
  const dirty = SLOTS.some((s) => (initialSlots[s] ?? null) !== slots[s]);

  function choose(slot: Slot, value: string) {
    const newId = value === "" ? null : Number(value);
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
  }

  function save() {
    setMsg(null);
    startTransition(async () => {
      const res = await saveLineup(leagueId, teamId, week, slots);
      setMsg(res ?? { ok: "Saved." });
      router.refresh();
    });
  }

  const empty = SLOTS.filter((s) => slots[s] === null);
  const pts = (id: number | null) => (id !== null && points[id] !== undefined && points[id] !== null ? points[id]! : null);
  const savedStarters = SLOTS.map((s) => initialSlots[s]).filter((v): v is number => v !== undefined && v !== null);
  const total = savedStarters.reduce((sum, id) => sum + (pts(id) ?? 0), 0);
  const anyStats = players.some((p) => pts(p.id) !== null);

  function drop(p: Player) {
    if (!window.confirm(`Drop ${p.full_name}? He goes straight to waivers.`)) return;
    setMsg(null);
    startTransition(async () => {
      const res = await dropPlayer(leagueId, teamId, p.id);
      setMsg(res ?? null);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <Card>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-lg font-semibold text-zinc-900">Starters</h2>
          {anyStats && (
            <div className="text-right">
              <div className="text-2xl font-bold tabular-nums">{total.toFixed(2)}</div>
              <div className={`text-[11px] font-semibold uppercase ${weekFinal ? "text-emerald-700" : "text-amber-700"}`}>
                {weekFinal ? "Final" : "Live"}
              </div>
            </div>
          )}
        </div>
        <ul className="space-y-2">
          {SLOTS.map((slot) => {
            const current = slots[slot] !== null ? byId.get(slots[slot]!) : null;
            const slotLocked = current ? locked.has(current.id) : false;
            const options = players.filter((p) => accepts(slot, p.position) && (!locked.has(p.id) || p.id === slots[slot]));
            return (
              <li key={slot} className="flex items-center gap-3">
                <span className="w-12 shrink-0 text-xs font-bold text-zinc-500">{SLOT_LABEL[slot]}</span>
                {canEdit && !slotLocked ? (
                  <select
                    value={slots[slot] ?? ""}
                    onChange={(e) => choose(slot, e.target.value)}
                    className={`${input} py-2`}
                    aria-label={`${slot} slot`}
                  >
                    <option value="">Empty</option>
                    {options.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name} ({p.position}, {p.ufl_team?.abbrev ?? "FA"})
                        {starters.has(p.id) && slots[slot] !== p.id ? " — starting elsewhere" : ""}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="flex flex-1 items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm">
                    {current ? (
                      <>
                        <PosBadge pos={current.position} />
                        <span className="truncate">{current.full_name}</span>
                      </>
                    ) : (
                      <span className="text-zinc-400">Empty</span>
                    )}
                    {slotLocked && <span className="ml-auto text-xs font-semibold text-zinc-500">🔒 Locked</span>}
                  </div>
                )}
                <span className="w-12 shrink-0 text-right text-sm font-semibold tabular-nums">
                  {pts(slots[slot]) !== null ? pts(slots[slot])!.toFixed(1) : "–"}
                </span>
              </li>
            );
          })}
        </ul>

        {canEdit && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button onClick={save} disabled={pending || !dirty} className={btn}>
              {pending ? "Saving…" : "Save lineup"}
            </button>
            <span className="text-xs text-zinc-500">Saving applies to week {week} and every week after it.</span>
          </div>
        )}
        {empty.length > 0 && canEdit && (
          <p className="mt-2 text-sm text-amber-700">Empty slot{empty.length > 1 ? "s" : ""}: {empty.map((s) => SLOT_LABEL[s]).join(", ")}. Empty slots score 0.</p>
        )}
        {msg?.error && (
          <p role="alert" className="mt-2 text-sm font-medium text-red-700">
            {msg.error}
          </p>
        )}
        {msg?.ok && <p className="mt-2 text-sm text-emerald-700">{msg.ok}</p>}
      </Card>

      <Card>
        <H2>Bench</H2>
        <ul className="space-y-1.5">
          {bench.map((p) => (
            <li key={p.id} className="flex items-center gap-2 text-sm">
              <PosBadge pos={p.position} />
              <span className="truncate">{p.full_name}</span>
              <span className="text-xs text-zinc-500">{p.ufl_team?.abbrev}</span>
              <span className="ml-auto flex items-center gap-3">
                {locked.has(p.id) && <span className="text-xs text-zinc-500">🔒</span>}
                <span className="w-10 text-right text-sm tabular-nums text-zinc-600">
                  {pts(p.id) !== null ? pts(p.id)!.toFixed(1) : "–"}
                </span>
                {canEdit && !locked.has(p.id) && (
                  <button onClick={() => drop(p)} disabled={pending} className="text-xs font-semibold text-red-700 disabled:opacity-40">
                    Drop
                  </button>
                )}
              </span>
            </li>
          ))}
          {bench.length === 0 && <li className="text-sm text-zinc-400">Nobody on the bench.</li>}
        </ul>
        {canEdit && (
          <p className="mt-3 text-xs text-zinc-500">
            To drop a starter, move him to the bench first. Add players with a waiver claim on the Players tab.
          </p>
        )}
      </Card>
    </div>
  );
}
