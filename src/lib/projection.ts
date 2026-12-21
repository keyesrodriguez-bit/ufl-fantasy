// Team projections and win probability. Each starter who hasn't played yet brings his
// model projection (mean ± sd from src/lib/model.ts); players already done bring their points.
// Pure, so it can be unit-tested.

export type ProjStarter = {
  /** "awaiting" = his game started but no box score is in yet. */
  status: "final" | "played" | "awaiting" | "upcoming" | "none";
  points: number; // points so far (live) or final
  /** Model projection for this week, null if none (e.g. not loaded). */
  proj: { mean: number; sd: number } | null;
  hasGame: boolean;
};

/**
 * Projected total = points already scored + projected points for starters with no box score yet.
 * `sd` is the uncertainty left (0 when every starter has played). Team floor/ceiling = ∓2·sd.
 */
export function projectTeam(starters: ProjStarter[]): { projected: number; sd: number; known: boolean } {
  let projected = 0;
  let variance = 0;
  let known = false;
  for (const s of starters) {
    if (s.status === "upcoming" || s.status === "awaiting") {
      if (!s.hasGame || !s.proj) continue;
      known = true;
      projected += s.proj.mean;
      variance += s.proj.sd ** 2;
    } else {
      projected += s.points;
      if (s.status !== "none") known = true;
    }
  }
  return { projected: Math.round(projected * 100) / 100, sd: Math.sqrt(variance), known };
}

/** Standard normal CDF (Abramowitz–Stegun 7.1.26, error < 1.5e-7). */
export function normCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/**
 * Chance the left team wins, 0–100 (whole numbers, clamped to 1–99 while anything is
 * left to play so it never claims certainty early). With nothing left, it's 100 / 0 / 50.
 */
export function winProbability(left: { projected: number; sd: number }, right: { projected: number; sd: number }): number {
  const diff = left.projected - right.projected;
  const sd = Math.sqrt(left.sd ** 2 + right.sd ** 2);
  if (sd === 0) return diff > 0 ? 100 : diff < 0 ? 0 : 50;
  const p = Math.round(normCdf(diff / sd) * 100);
  return Math.min(99, Math.max(1, p));
}
