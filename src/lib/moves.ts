// Pending moves (waiver claims + trade offers) for one team. Pure, so the page and tests share it.

export type PendingMove = {
  key: string;
  /** How another move refers to this one, e.g. "claim #1 (for Jo Smith)". */
  label: string;
  /** Players who leave the team if this move goes through. */
  out: number[];
};

/**
 * Moves that would send away the same player can't all happen: whichever goes through
 * first ends the others. Returns the warnings to show on each move.
 */
export function moveConflicts(moves: PendingMove[], name: (playerId: number) => string): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const m of moves) {
    for (const pid of m.out) {
      const others = moves.filter((o) => o.key !== m.key && o.out.includes(pid));
      if (others.length) (result[m.key] ??= []).push(`${name(pid)} is also in ${listText(others.map((o) => o.label))}. Only one can go through.`);
    }
  }
  return result;
}

function listText(items: string[]) {
  return items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export type MoveCounts = { claims: number; sent: number; received: number };
export const NO_MOVES: MoveCounts = { claims: 0, sent: 0, received: 0 };
export const totalMoves = (c: MoveCounts) => c.claims + c.sent + c.received;

/** "2 waiver claims · 1 offer sent · 1 offer to answer" */
export function movesSummary(c: MoveCounts): string {
  const n = (k: number, one: string, many: string) => (k ? [`${k} ${k === 1 ? one : many}`] : []);
  return (
    [
      ...n(c.claims, "waiver claim", "waiver claims"),
      ...n(c.sent, "offer sent", "offers sent"),
      ...n(c.received, "offer to answer", "offers to answer"),
    ].join(" · ") || "No claims or trade offers right now"
  );
}
