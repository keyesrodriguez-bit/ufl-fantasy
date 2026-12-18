// Lineup warnings and the "Best lineup" button. Pure, so it can be unit-tested.

export const LINEUP_SLOTS = ["QB", "RB", "WR1", "WR2", "TE", "FLEX", "K", "DST"] as const;
export type LineupSlot = (typeof LINEUP_SLOTS)[number];
export const SLOT_NAME: Record<LineupSlot, string> = { QB: "QB", RB: "RB", WR1: "WR", WR2: "WR", TE: "TE", FLEX: "FLEX", K: "K", DST: "DST" };

export function slotAccepts(slot: LineupSlot, pos: string): boolean {
  if (slot === "FLEX") return pos === "RB" || pos === "WR" || pos === "TE";
  if (slot === "WR1" || slot === "WR2") return pos === "WR";
  return slot === pos;
}

export type HelpPlayer = { id: number; position: string; full_name: string };

export type LineupIssue =
  | { kind: "empty"; slot: LineupSlot }
  | { kind: "no_game"; slot: LineupSlot; playerId: number; name: string };

/**
 * What's wrong with a lineup: empty slots, and starters whose real team has no game
 * this week (they'll score 0). Locked slots are skipped: nothing can be done about them.
 */
export function lineupIssues(
  slots: Partial<Record<LineupSlot, number | null>>,
  players: HelpPlayer[],
  hasGame: (id: number) => boolean,
  locked: (id: number) => boolean = () => false,
): LineupIssue[] {
  const byId = new Map(players.map((p) => [p.id, p]));
  const out: LineupIssue[] = [];
  for (const slot of LINEUP_SLOTS) {
    const id = slots[slot] ?? null;
    if (id === null) out.push({ kind: "empty", slot });
    else if (!locked(id) && !hasGame(id)) out.push({ kind: "no_game", slot, playerId: id, name: byId.get(id)?.full_name ?? "?" });
  }
  return out;
}

/** One-line summary for banners: "1 empty slot (WR) and 1 starter with no game (Smith)". */
export function issueSummary(issues: LineupIssue[]): string {
  const empty = issues.filter((i) => i.kind === "empty");
  const noGame = issues.filter((i): i is Extract<LineupIssue, { kind: "no_game" }> => i.kind === "no_game");
  const parts: string[] = [];
  if (empty.length) parts.push(`${empty.length} empty slot${empty.length > 1 ? "s" : ""} (${empty.map((i) => SLOT_NAME[i.slot]).join(", ")})`);
  if (noGame.length) parts.push(`${noGame.length} starter${noGame.length > 1 ? "s" : ""} with no game (${noGame.map((i) => i.name).join(", ")})`);
  return parts.join(" and ");
}

/**
 * Best lineup by projection: locked starters stay where they are; every other slot gets the
 * highest-projected unlocked player who fits (FLEX last, from the leftovers). Players with
 * no game project 0, so they only start if nobody else fits. Ties keep the current starter,
 * then the lower id, so pressing the button twice changes nothing.
 */
export function suggestLineup(
  current: Partial<Record<LineupSlot, number | null>>,
  players: HelpPlayer[],
  projection: (id: number) => number,
  locked: (id: number) => boolean,
): Record<LineupSlot, number | null> {
  const next = {} as Record<LineupSlot, number | null>;
  const used = new Set<number>();
  // Locked starters can't move.
  for (const slot of LINEUP_SLOTS) {
    const id = current[slot] ?? null;
    if (id !== null && locked(id)) {
      next[slot] = id;
      used.add(id);
    }
  }
  const starting = new Set(Object.values(current).filter((v): v is number => v !== null && v !== undefined));
  const pool = players
    .filter((p) => !locked(p.id) && !used.has(p.id))
    .sort((a, b) => projection(b.id) - projection(a.id) || Number(starting.has(b.id)) - Number(starting.has(a.id)) || a.id - b.id);
  const order: LineupSlot[] = ["QB", "RB", "WR1", "WR2", "TE", "K", "DST", "FLEX"];
  for (const slot of order) {
    if (next[slot] !== undefined) continue;
    const pick = pool.find((p) => !used.has(p.id) && slotAccepts(slot, p.position));
    next[slot] = pick?.id ?? null;
    if (pick) used.add(pick.id);
  }
  // A locked player can't start somewhere new, so a locked slot holding nobody stays empty only if no one fits.
  return next;
}
