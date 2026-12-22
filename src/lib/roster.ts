// Roster legality for adds and waiver claims, mirroring the database's roster_change_error()
// (012): a move can't push a position over its limit or the roster over its size,
// and can't make an existing overage worse. Pure, so the UI and tests share it.

export type RosterLimits = { roster_size: number; position_max: Partial<Record<string, number>> };
type P = { id: number; position: string };

function countBy(players: P[]) {
  const m: Record<string, number> = {};
  for (const p of players) m[p.position] = (m[p.position] ?? 0) + 1;
  return m;
}

/** Why removing `out` and adding `add` breaks the rules, or null if it's legal. */
export function moveError(roster: P[], outIds: number[], add: P[], limits: RosterLimits): string | null {
  const after = [...roster.filter((p) => !outIds.includes(p.id)), ...add];
  if (after.length > limits.roster_size && after.length > roster.length) {
    return `Rosters max out at ${limits.roster_size} players. Choose someone to drop.`;
  }
  const before = countBy(roster);
  const now = countBy(after);
  for (const [pos, n] of Object.entries(now)) {
    const max = limits.position_max[pos];
    if (max !== undefined && n > max && n > (before[pos] ?? 0)) return `That would give the team ${n} ${pos} (max ${max}).`;
  }
  return null;
}

export type DropChoices = {
  /** Can he be added without dropping anyone? */
  noDropOk: boolean;
  /** Roster players whose drop makes the claim legal. */
  allowed: P[];
  /** One line explaining the restriction, or null when anyone can go. */
  reason: string | null;
};

/** Which drops make claiming `add` legal. */
export function dropChoices(roster: P[], add: P, limits: RosterLimits): DropChoices {
  const noDropOk = moveError(roster, [], [add], limits) === null;
  const allowed = roster.filter((p) => moveError(roster, [p.id], [add], limits) === null);
  const max = limits.position_max[add.position];
  const have = roster.filter((p) => p.position === add.position).length;
  let reason: string | null = null;
  if (max !== undefined && have >= max) {
    reason = max === 1
      ? `You already have a ${add.position} (limit 1), so he's the only one you can drop.`
      : `You have ${have} ${add.position} (limit ${max}), so you have to drop one of them.`;
  } else if (!noDropOk) {
    reason = `Your roster is full (${limits.roster_size}), so pick someone to drop.`;
  }
  return { noDropOk, allowed, reason };
}
