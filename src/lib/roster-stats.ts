// Small, pure helpers for the numbers beside each player on the Team page.

export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
}

/** 1st = the toughest matchup. The top and bottom quarter of the league get a color. */
export function matchupTone(rank: number, teams: number): "tough" | "easy" | null {
  const quarter = Math.max(1, Math.floor(teams / 4));
  if (teams < 4) return null;
  return rank <= quarter ? "tough" : rank > teams - quarter ? "easy" : null;
}

/** Wind below this doesn't change a projection, so it isn't worth the space in a roster row. */
const NOTABLE_WIND_MPH = 12;

/** "33° · 7 mph wind · 45% rain" → "33° · 45% rain" (calm wind and gusts dropped). */
export function shortConditions(label: string | null): string | null {
  if (!label) return null;
  const parts = label.split(" · ").filter((p) => {
    const wind = /^(\d+) mph wind(?: \(gusts \d+\))?$/.exec(p);
    return !wind || Number(wind[1]) >= NOTABLE_WIND_MPH;
  });
  return parts.join(" · ").replace(/ \(gusts \d+\)/, "") || null;
}

/** "Sun 4 PM", "Fri 8:30 PM" (Eastern). */
export function kickoffLabel(iso: string): string {
  const d = new Date(iso);
  const opts = { timeZone: "America/New_York" } as const;
  const day = d.toLocaleString("en-US", { ...opts, weekday: "short" });
  const time = d.toLocaleString("en-US", { ...opts, hour: "numeric", minute: "2-digit" });
  return `${day} ${time.replace(":00", "")}`;
}
