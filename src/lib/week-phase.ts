// What state is a fantasy week in? Pure, so it can be unit-tested and used by client components.

/** Longest a UFL game takes, roughly. After this it's over, whether or not the stats are in. */
export const GAME_MS = 4 * 60 * 60 * 1000;

/**
 * upcoming   = nothing has kicked off
 * live       = a game is being played now, or some are done and others are still to come
 * awaiting   = every game that can be over is over, and at least one has no box score yet
 * unofficial = every box score is in, but the week isn't finalized
 * final      = finalized
 */
export type WeekPhase = "upcoming" | "live" | "awaiting" | "unofficial" | "final";

export function weekPhase(isFinal: boolean, anyStarted: boolean, games: { kickoff_at: string; is_final: boolean }[], now: number): WeekPhase {
  if (isFinal) return "final";
  if (!anyStarted) return "upcoming";
  const over = (g: { kickoff_at: string; is_final: boolean }) => g.is_final || new Date(g.kickoff_at).getTime() <= now - GAME_MS;
  if (games.length === 0 || !games.every(over)) return "live";
  return games.every((g) => g.is_final) ? "unofficial" : "awaiting";
}
