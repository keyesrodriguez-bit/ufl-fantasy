// Auto-subs: a bench player who takes a starter's spot if the starter doesn't play. The database
// (024) enforces every rule; this decides what to show. Pure, so it can be unit-tested.
import { LINEUP_SLOTS, slotAccepts, type LineupSlot } from "./lineup-help";

export type AutoSubState = "set" | "locked" | "going_in" | "both_out" | "not_needed" | "in";
export type AutoSub = { starterId: number; subId: number; state: AutoSubState };
export type AutoSubRules = { max: number; laterOnly: boolean };

export function autoSubRules(settings: { auto_subs?: number; auto_sub_later_only?: boolean }): AutoSubRules {
  return { max: settings.auto_subs ?? 3, laterOnly: settings.auto_sub_later_only ?? false };
}

export const AUTO_SUB_LABEL: Record<AutoSubState, string> = {
  set: "",
  locked: "locked",
  going_in: "going in",
  both_out: "neither has stats",
  not_needed: "not needed",
  in: "went in",
};

type Slots = Partial<Record<LineupSlot, number | null>>;

/** Bench players who can back up the starter in this slot. */
export function autoSubOptions<P extends { id: number; position: string }>(
  slot: LineupSlot,
  slots: Slots,
  players: P[],
  pairs: AutoSub[],
  kickoffs: Record<number, string>,
  locked: (id: number) => boolean,
  laterOnly: boolean,
): P[] {
  const starter = slots[slot];
  if (!starter || locked(starter)) return [];
  const starting = new Set(Object.values(slots));
  const taken = new Set(pairs.filter((a) => a.starterId !== starter).map((a) => a.subId));
  const from = laterOnly && kickoffs[starter] ? Date.parse(kickoffs[starter]) : -Infinity;
  return players.filter(
    (p) =>
      !starting.has(p.id) && !taken.has(p.id) && !locked(p.id) && slotAccepts(slot, p.position) &&
      !!kickoffs[p.id] && Date.parse(kickoffs[p.id]) >= from,
  );
}

/** Pairs that saving this lineup would remove: the starter left or changed to a slot the sub can't play, or the sub starts. */
export function brokenPairs(slots: Slots, players: { id: number; position: string }[], pairs: AutoSub[]): AutoSub[] {
  const pos = new Map(players.map((p) => [p.id, p.position]));
  const slotOf = (id: number) => LINEUP_SLOTS.find((s) => slots[s] === id);
  return pairs.filter((a) => {
    const slot = slotOf(a.starterId);
    return !slot || !slotAccepts(slot, pos.get(a.subId) ?? "") || !!slotOf(a.subId);
  });
}
