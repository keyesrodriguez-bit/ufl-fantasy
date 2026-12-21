// Parses a football box score copied from a stats site (ESPN's layout: "<Team> Passing",
// player names with "#jersey" lines, "TEAM", a tab-separated header row, then one
// numbers row per player in name order and a team-total row). Rows that carry the
// name inline ("Name<TAB>23/29<TAB>236…") also work. Pure functions: no React, no DB.

export type Section = {
  team: string;
  kind: string; // Passing, Rushing, Receiving, Fumbles, Defense, Interceptions, Kicking, …
  columns: string[];
  rows: { name: string; short?: string; cells: string[] }[]; // short: the name as printed (Fox: "J. McClendon")
  total?: string[];
};

const KINDS = ["Passing", "Rushing", "Receiving", "Fumbles", "Defense", "Defensive", "Interceptions", "Kick Returns", "Punt Returns", "Kicking", "Punting"];
const HEADER_RE = new RegExp(`^(.+?)\\s+(${KINDS.join("|")})\\s*$`, "i");
const NUMERIC_CELL = /^-?\d+(\.\d+)?$|^\d+\/\d+$|^-+$|^$/;

const isDataLine = (l: string) => l.includes("\t") && l.split("\t").some((c) => /\d/.test(c)) && l.split("\t").slice(1).every((c) => NUMERIC_CELL.test(c.trim()));
const isHeaderLine = (l: string) => l.includes("\t") && /[A-Za-z]/.test(l) && !isDataLine(l);

export function parseBoxScore(text: string): Section[] {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: Section[] = [];
  let cur: (Section & { names: string[]; data: string[][]; sawTeam: boolean }) | null = null;

  const flush = () => {
    if (!cur) return;
    const { names, data, sawTeam } = cur;
    const inline = data.filter((d) => d[0] !== "" && !NUMERIC_CELL.test(d[0].trim()));
    if (inline.length && inline.length === data.length) {
      // Name in the first cell of each row.
      for (const d of data) {
        if (/^(team|total)s?$/i.test(d[0].trim())) cur.total = d.slice(1);
        else cur.rows.push({ name: d[0].trim(), cells: d.slice(1) });
      }
      cur.columns = cur.columns[0] === "" || /name|player/i.test(cur.columns[0]) ? cur.columns.slice(1) : cur.columns;
    } else {
      names.forEach((n, i) => data[i] && cur!.rows.push({ name: n, cells: data[i] }));
      if (sawTeam && data.length > names.length) cur.total = data[names.length];
    }
    if (cur.columns.length || cur.rows.length) {
      out.push({ team: cur.team, kind: cur.kind, columns: cur.columns, rows: cur.rows, total: cur.total });
    }
    cur = null;
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    const t = line.trim();
    if (!t) continue;
    const h = !line.includes("\t") ? t.match(HEADER_RE) : null;
    if (h) {
      flush();
      const kind = h[2].toLowerCase() === "defensive" ? "Defense" : h[2].replace(/\b\w/g, (c) => c.toUpperCase());
      cur = { team: h[1].trim(), kind, columns: [], rows: [], names: [], data: [], sawTeam: false };
      continue;
    }
    if (!cur) continue;
    if (/^#\d+$/.test(t)) continue; // jersey number
    if (/^team$/i.test(t)) {
      cur.sawTeam = true;
      continue;
    }
    if (/^no .+/i.test(t) && !line.includes("\t")) continue; // "No Vegas Fumbles"
    if (isHeaderLine(line)) {
      cur.columns = line.split("\t").map((c) => c.trim().toUpperCase()); // last header row wins (Defense has two)
      continue;
    }
    if (isDataLine(line) || (line.includes("\t") && cur.columns.length)) {
      cur.data.push(line.split("\t").map((c) => c.trim()));
      continue;
    }
    if (!line.includes("\t") && !cur.sawTeam) cur.names.push(t.replace(/\s+#\d+$/, ""));
  }
  flush();
  return out;
}

/** Distinct team labels found, in order. */
export const teamsIn = (secs: Section[]) => [...new Set(secs.map((s) => s.team))];

const num = (v: string | undefined) => {
  if (!v || /^-+$/.test(v)) return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const frac = (v: string | undefined) => {
  const m = (v ?? "").match(/^(\d+)\/(\d+)$/);
  return m ? { made: Number(m[1]), att: Number(m[2]) } : { made: 0, att: 0 };
};
const cell = (s: Section, cells: string[] | undefined, col: string) => {
  const i = s.columns.indexOf(col);
  return i >= 0 && cells ? cells[i] : undefined;
};

export type StatLine = Partial<Record<string, number>>;
export type Extracted = {
  players: Record<string, StatLine>; // by box-score name
  dst: StatLine;
  notes: string[];
};

/**
 * Turns one team's sections into our stat fields. `opp` = the other team's sections
 * (their fumbles lost are this defense's fumble recoveries).
 */
export function extract(team: Section[], opp: Section[]): Extracted {
  const players: Record<string, StatLine> = {};
  const add = (name: string, k: string, v: number) => {
    if (!v) return;
    (players[name] ??= {})[k] = (players[name][k] ?? 0) + v;
  };
  const notes: string[] = [];
  const dst: StatLine = {};

  for (const s of team) {
    for (const r of s.rows) {
      const c = (col: string) => cell(s, r.cells, col);
      switch (s.kind) {
        case "Passing": {
          const ca = frac(c("C/ATT"));
          add(r.name, "pass_cmp", ca.made);
          add(r.name, "pass_att", ca.att);
          add(r.name, "pass_yds", num(c("YDS")));
          add(r.name, "pass_td", num(c("TD")));
          add(r.name, "pass_int", num(c("INT")));
          break;
        }
        case "Rushing":
          add(r.name, "rush_att", num(c("CAR")));
          add(r.name, "rush_yds", num(c("YDS")));
          add(r.name, "rush_td", num(c("TD")));
          break;
        case "Receiving":
          add(r.name, "rec", num(c("REC")));
          add(r.name, "targets", num(c("TGTS")));
          add(r.name, "rec_yds", num(c("YDS")));
          add(r.name, "rec_td", num(c("TD")));
          break;
        case "Fumbles":
          add(r.name, "fumbles_lost", num(c("LOST")));
          break;
        case "Kicking": {
          const xp = frac(c("XP"));
          const fg = frac(c("FG"));
          add(r.name, "pat_made", xp.made);
          add(r.name, "pat_missed", xp.att - xp.made);
          add(r.name, "fg_missed", fg.att - fg.made);
          if (fg.made === 1) {
            const long = num(c("LONG"));
            add(r.name, long >= 60 ? "fg_60_plus" : long >= 50 ? "fg_50_59" : long >= 40 ? "fg_40_49" : "fg_0_39", 1);
          } else if (fg.made > 1 && num(c("LONG")) > 0 && num(c("LONG")) < 40) {
            add(r.name, "fg_0_39", fg.made); // the longest was under 40, so they all were
          } else if (fg.made > 1) {
            const long = num(c("LONG"));
            notes.push(`${r.name} made ${fg.made} field goals (longest ${long}). Enter the distance buckets by hand; only misses and PATs were filled.`);
          }
          break;
        }
      }
    }
  }

  const def = team.find((s) => s.kind === "Defense");
  const ints = team.find((s) => s.kind === "Interceptions");
  const sum = (s: Section | undefined, col: string) =>
    s ? (s.total ? num(cell(s, s.total, col)) : s.rows.reduce((a, r) => a + num(cell(s, r.cells, col)), 0)) : 0;
  dst.sacks = sum(def, "SACKS");
  dst.def_int = sum(ints, "INT");
  // A pick-six can show only in the Interceptions table: take whichever table shows more.
  dst.def_td = Math.max(def && def.columns.includes("TD") ? sum(def, "TD") : 0, sum(ints, "TD"));
  dst.fumble_rec = sum(opp.find((s) => s.kind === "Fumbles"), "LOST");
  if (!def) notes.push("No Defense section found: sacks left at 0.");
  notes.push("Not in a box score: 2-pt / 3-pt conversions, safeties and blocked kicks. Add those by hand if any happened.");
  return { players, dst, notes };
}

const SUFFIX = /\b(jr|sr|ii|iii|iv|v)\b\.?/g;
export const normName = (s: string) =>
  s.toLowerCase().replace(/\(test\)/g, "").replace(SUFFIX, "").replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();

/** Match a box-score name to a sheet player: exact name, then first initial + last name. */
export function matchName(name: string, sheet: { id: number; full_name: string }[]): number | null {
  const n = normName(name);
  const exact = sheet.filter((p) => normName(p.full_name) === n);
  if (exact.length === 1) return exact[0].id;
  const parts = n.split(" ");
  const last = parts[parts.length - 1];
  const init = parts[0]?.[0];
  const loose = sheet.filter((p) => {
    const q = normName(p.full_name).split(" ");
    return q[q.length - 1] === last && q[0]?.[0] === init;
  });
  return loose.length === 1 ? loose[0].id : null;
}
