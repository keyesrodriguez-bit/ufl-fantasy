// Pure parser for pasted UFL season schedules. Outputs Eastern *local* strings
// ("YYYY-MM-DDTHH:MM"); timezone conversion is done elsewhere.

export type SchedTeam = { id: number; name: string; abbrev: string };
export type ParsedGame = {
  line: number;
  week: number;
  awayId: number;
  homeId: number;
  kickoffLocal: string;
};
export type ScheduleParse = { games: ParsedGame[]; errors: string[]; warnings: string[] };

const MIN_WEEK = 1;
const MAX_WEEK = 10;

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

// ---------- team matching ----------

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((w) => (w === "saint" ? "st" : w))
    .join(" ");
}

function candidates(s: string, teams: SchedTeam[]): SchedTeam[] {
  const q = norm(s);
  if (!q) return [];
  const qc = q.replace(/ /g, "");
  return teams.filter((t) => {
    const words = norm(t.name).split(" ").filter(Boolean);
    const nick = words[words.length - 1] ?? "";
    const city = words.slice(0, -1).join(" ");
    const full = words.join(" ");
    const ab = norm(t.abbrev).replace(/ /g, "");
    return (ab !== "" && qc === ab) || qc === full.replace(/ /g, "") || q === nick || (city !== "" && q === city);
  });
}

export function matchTeam(s: string, teams: SchedTeam[]): SchedTeam | null {
  const hits = candidates(s, teams);
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

// ---------- date / time ----------

function daysIn(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function monthFromWord(w: string): number {
  if (w === "sept") return 9;
  if (w.length < 3) return 0;
  const i = MONTHS.findIndex((m) => m.startsWith(w));
  return i + 1;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** Returns "YYYY-MM-DDTHH:MM", or which part failed. */
function parseDateTime(raw: string, season: number): { value: string } | { error: "date" | "time" } {
  let s = raw.toLowerCase().replace(/\b(?:et|est|edt)\b/g, " ");

  // time
  let hour = -1;
  let minute = 0;
  let timeBad = false;
  const m12 = /(?<![\d:/-])(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\b\.?/.exec(s);
  if (m12) {
    const h = Number(m12[1]);
    minute = Number(m12[2] ?? "0");
    if (h < 1 || h > 12 || minute > 59) timeBad = true;
    else hour = (h % 12) + (m12[3] === "p" ? 12 : 0);
    s = s.replace(m12[0], " ");
  } else {
    const m24 = /(?<![\d:/-])(\d{1,2}):(\d{2})(?![\d:])/.exec(s);
    if (m24) {
      const h = Number(m24[1]);
      minute = Number(m24[2]);
      if (h > 23 || minute > 59) timeBad = true;
      else hour = h;
      s = s.replace(m24[0], " ");
    }
  }

  // date
  s = s
    .replace(/,/g, " ")
    .replace(/\bat\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?\s+/, "");

  let y = 0;
  let mo = 0;
  let d = 0;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) {
    y = Number(m[1]);
    mo = Number(m[2]);
    d = Number(m[3]);
  } else if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(s))) {
    mo = Number(m[1]);
    d = Number(m[2]);
    y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : season;
  } else if ((m = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s+(\d{4}))?$/.exec(s))) {
    mo = monthFromWord(m[1] ?? "");
    d = Number(m[2]);
    y = m[3] ? Number(m[3]) : season;
  }
  if (!y || mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo)) return { error: "date" };
  if (hour < 0 || timeBad) return { error: "time" };
  return { value: `${y}-${pad(mo)}-${pad(d)}T${pad(hour)}:${pad(minute)}` };
}

/** Date/time may span several comma-split fields; trailing extras (TV) are ignored. */
function parseKickoff(fields: string[], season: number): { value: string } | { error: string } {
  if (fields.length === 0) return { error: "missing date and time" };
  let sawTimeProblem = false;
  for (let k = 1; k <= fields.length; k++) {
    const r = parseDateTime(fields.slice(0, k).join(", "), season);
    if ("value" in r) return r;
    if (r.error === "time") sawTimeProblem = true;
  }
  return { error: sawTimeProblem ? "bad or missing time" : "bad or missing date" };
}

// ---------- schedule ----------

const HEADER = /^week\s+(\d+)\s*(?::.*|\s[-–—].*)?$/i;
const SEP = /@|\sat\s/i;
const VS = /\svs\.?\s/i;

export function parseSchedule(text: string, season: number, teams: SchedTeam[]): ScheduleParse {
  const games: ParsedGame[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  let currentWeek: number | null = null;

  const weekTeams = new Map<number, Map<number, number>>(); // week -> teamId -> line
  const gameKeys = new Map<string, number>();

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const n = i + 1;
    const line = (lines[i] ?? "").trim();
    if (!line || line.startsWith("#")) continue;
    const fail = (reason: string): void => {
      errors.push(`Line ${n}: ${reason}: "${line}"`);
    };

    const h = HEADER.exec(line);
    if (h) {
      const w = Number(h[1]);
      if (w < MIN_WEEK || w > MAX_WEEK) fail(`week out of range (must be ${MIN_WEEK}-${MAX_WEEK})`);
      currentWeek = w;
      continue;
    }

    const fields = (line.includes("\t") ? line.split("\t") : line.split(","))
      .map((f) => f.trim())
      .filter(Boolean);
    const mi = fields.findIndex((f) => SEP.test(f) || VS.test(f));
    if (mi < 0) {
      fail("no matchup found (expected AWAY @ HOME)");
      continue;
    }
    const matchup = fields[mi] ?? "";
    if (!SEP.test(matchup) && VS.test(matchup)) {
      fail('"vs" is ambiguous about home/away; use "@" or "at" with the away team first');
      continue;
    }

    // week
    const pre = fields.slice(0, mi);
    let week: number;
    if (pre.length === 0) {
      if (currentWeek === null) {
        fail("missing week (no Week header before this line)");
        continue;
      }
      week = currentWeek;
    } else if (pre.length === 1) {
      const wm = /^(?:week\s*)?(\d+)$/i.exec(pre[0] ?? "");
      if (!wm) {
        fail(`bad week "${pre[0] ?? ""}"`);
        continue;
      }
      week = Number(wm[1]);
    } else {
      fail("unexpected fields before matchup");
      continue;
    }
    if (week < MIN_WEEK || week > MAX_WEEK) {
      fail(`week out of range (must be ${MIN_WEEK}-${MAX_WEEK})`);
      continue;
    }

    // teams
    const parts = matchup.split(/\s*@\s*|\s+at\s+/i).map((p) => p.trim());
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      fail("bad matchup (expected AWAY @ HOME)");
      continue;
    }
    const resolved: SchedTeam[] = [];
    let teamFailed = false;
    for (const name of parts) {
      const hits = candidates(name, teams);
      const t = hits.length === 1 ? hits[0] : undefined;
      if (!t) {
        fail(`${hits.length > 1 ? "ambiguous" : "unknown"} team "${name}"`);
        teamFailed = true;
        break;
      }
      resolved.push(t);
    }
    if (teamFailed) continue;
    const away = resolved[0];
    const home = resolved[1];
    if (!away || !home) continue;
    if (away.id === home.id) {
      fail(`same team on both sides (${away.name})`);
      continue;
    }

    // date/time
    const k = parseKickoff(fields.slice(mi + 1), season);
    if ("error" in k) {
      fail(k.error);
      continue;
    }

    // cross-game checks
    const key = `${week}:${away.id}:${home.id}`;
    const dup = gameKeys.get(key);
    if (dup !== undefined) {
      fail(`duplicate game (same as line ${dup})`);
      continue;
    }
    const seen = weekTeams.get(week) ?? new Map<number, number>();
    const clash = [away, home].find((t) => seen.has(t.id));
    if (clash) {
      fail(`${clash.name} already plays in Week ${week} (line ${seen.get(clash.id)})`);
      continue;
    }
    seen.set(away.id, n);
    seen.set(home.id, n);
    weekTeams.set(week, seen);
    gameKeys.set(key, n);

    games.push({ line: n, week, awayId: away.id, homeId: home.id, kickoffLocal: k.value });
  }

  const expected = teams.length / 2;
  const counts = new Map<number, number>();
  for (const g of games) counts.set(g.week, (counts.get(g.week) ?? 0) + 1);
  for (const [week, count] of [...counts.entries()].sort((a, b) => a[0] - b[0])) {
    if (count !== expected) {
      warnings.push(`Week ${week} has ${count} game${count === 1 ? "" : "s"} (expected ${expected})`);
    }
  }

  return { games, errors, warnings };
}
