// Pick clock helpers, shared by the league page, the draft page and the draft room. Pure.

export const CLOCK_CHOICES = [
  { seconds: 0, label: "No clock" },
  { seconds: 60, label: "1 minute" },
  { seconds: 90, label: "90 seconds" },
  { seconds: 120, label: "2 minutes" },
  { seconds: 300, label: "5 minutes" },
  { seconds: 28800, label: "8 hours (slow draft)" },
];

/** Seconds left on the current pick by the server's clock, or null when no clock is running. */
export function secondsLeft(l: { draft_clock: number | null; draft_clock_from: string | null; draft_paused: boolean }, now = Date.now()): number | null {
  if (l.draft_clock === null || l.draft_clock_from === null || l.draft_paused) return null;
  return Math.max(0, Math.round(l.draft_clock - (now - new Date(l.draft_clock_from).getTime()) / 1000));
}

/** 75 → "1:15", 3700 → "1:01:40". */
export function clockText(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
