// Reads Fox Sports' play-by-play tab (<game link>?tab=playbyplay) for what its box score leaves out:
// PATs, field-goal distances, 2-pt / 3-pt conversions, safeties and blocked kicks. Pure: no fetch, no DB.
// Wording checked against all 40 games of the 2026 season (Dec 22, 2026). No game went to an overtime
// shootout, so that wording is unknown: overtime leaves a note for the admin instead of a guess.
import { parse } from "node-html-parser";
import { extract, normName, type Extracted, type Section } from "./boxscore";
import type { FoxBoxScore } from "./foxsports";

export type FoxPlay = { text: string; scored: boolean };
export type FoxPlays = { plays: FoxPlay[]; overtime: boolean };

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const classes = (c: string | undefined) => (c ?? "").split(/\s+/);

/** Every play, as it finally stood: wiped-out plays are dropped, overturned ones keep the new call. */
export function parseFoxPlays(html: string): FoxPlays {
  const root = parse(html);
  const plays: FoxPlay[] = [];
  let overtime = false;
  for (const d of root.querySelectorAll("div, h3")) {
    const c = classes(d.getAttribute("class"));
    if (c.includes("pbp-header-text") && /overtime|shootout|^\d*\s*OT\b/i.test(d.text)) overtime = true;
    if (!c.includes("pbp-desc")) continue;
    let text = squash(d.text);
    if (/\bNo Play\.?$/i.test(text)) continue; // penalty or review: the play didn't count
    const redo = text.match(/the play was overturned\.\s*(.+)$/i)?.[1];
    if (redo && /attempt|extra point|punts/i.test(redo)) text = redo;
    plays.push({ text, scored: c.includes("bold") });
  }
  return { plays, overtime };
}

export type SideExtract = Extracted & {
  /** PATs, distances, conversions, safeties and blocks were read, so they can replace what's saved. */
  plays: boolean;
  /** The play-by-play agrees with the box score's field goals (it can lag right after a game). */
  settled: boolean;
};

const FG_KEYS = ["fg_0_39", "fg_40_49", "fg_50_59", "fg_60_plus", "fg_missed"];
const bucket = (yds: number) => (yds >= 60 ? "fg_60_plus" : yds >= 50 ? "fg_50_59" : yds >= 40 ? "fg_40_49" : "fg_0_39");
/** "J.Ta'amu" and "J. Ta'amu" → "j taamu". */
const key = (printed: string) => normName(printed.replace(/^([A-Za-z'’-]+)\.\s*/, "$1 "));

export const PLAYS_MISSING =
  "Fox's play-by-play didn't load: add PATs, field-goal distances, 2-pt / 3-pt conversions, safeties and blocked kicks by hand.";

/** One team's stats: box score plus play-by-play (null = it didn't load; box score only). */
export function extractSide(box: FoxBoxScore, side: string, pbp: FoxPlays | null): SideExtract {
  const mine = box.sections.filter((s) => s.team === side);
  const opp = box.sections.filter((s) => s.team !== side);
  const ex = extract(mine, opp);
  const notes = ex.notes.filter((n) => !/^Not in a box score/.test(n));
  if (!pbp?.plays.length) return { ...ex, notes: [...notes, PLAYS_MISSING], plays: false, settled: false };

  const myRows = byKey(mine);
  const oppRows = byKey(opp);
  /** Box-score name of a player printed in a play, if he's on this side. */
  const whose = (printed: string, kind?: string): "mine" | "opp" | null => {
    const k = key(printed);
    const m = myRows.get(k);
    const o = oppRows.get(k);
    if (m && o && kind) return m.kinds.has(kind) === o.kinds.has(kind) ? null : m.kinds.has(kind) ? "mine" : "opp";
    return m && o ? null : m ? "mine" : o ? "opp" : null;
  };
  // A kicker with no field goals isn't in Fox's box score. Place him by the kickoffs ("T.Brown kicks 62
  // yards from LOU 30") next to players we know, or, failing that, as the one the other team doesn't use.
  // Printed names repeat ("J.Smith" on both teams), so a team's abbreviation goes by majority vote.
  const votes = new Map<string, number>(); // > 0 = my side
  const vote = (abbr: string, s: "mine" | "opp" | null) => s && votes.set(abbr, (votes.get(abbr) ?? 0) + (s === "mine" ? 1 : -1));
  const kicksFor = new Map<string, string>();
  const placeKickers = new Set<string>();
  for (const { text } of pbp.plays) {
    for (const m of text.matchAll(/\b([A-Z]{2,4})-([A-Z][\w'’-]*\.[A-Z][\w'’-]*)/g)) vote(m[1], whose(m[2]));
    const ko = text.match(/^(\S+(?: (?:Jr|Sr|II|III|IV)\.?)?) kicks .*?\bfrom ([A-Z]{2,4}) \d+/);
    if (ko) {
      kicksFor.set(key(ko[1]), ko[2]);
      vote(ko[2], whose(ko[1]));
    }
    const pk = text.match(/^(\S+(?: (?:Jr|Sr|II|III|IV)\.?)?) (?:extra point|(?:\d+ )?yards? (?:\S+-point )?field goal)/i);
    if (pk) placeKickers.add(key(pk[1]));
  }
  const abbrSide = new Map<string, "mine" | "opp">();
  for (const [abbr, n] of votes) if (n) abbrSide.set(abbr, n > 0 ? "mine" : "opp");
  if (abbrSide.size === 1) {
    const [[abbr, s]] = abbrSide;
    for (const a of kicksFor.values()) if (a !== abbr) abbrSide.set(a, s === "mine" ? "opp" : "mine");
  }
  const kickerSide = (printed: string): "mine" | "opp" | null => {
    const direct = (x: string) => whose(x, "Kicking") ?? abbrSide.get(kicksFor.get(key(x)) ?? "") ?? null;
    const s = direct(printed);
    if (s || placeKickers.size !== 2) return s;
    const other = direct([...placeKickers].find((k) => k !== key(printed)) ?? "");
    return other ? (other === "mine" ? "opp" : "mine") : null;
  };
  const extra: string[] = [];
  const add = (printed: string, stat: string) => {
    const name = myRows.get(key(printed))?.name ?? printed.replace(/^([A-Za-z'’-]+)\.\s*/, "$1. ");
    const line = (ex.players[name] ??= {});
    line[stat] = (line[stat] ?? 0) + 1;
  };

  const kicks: { kicker: string; stat: string }[] = [];
  let safeties = 0;
  let blocked = 0;
  let other = 0; // points from plays with no fantasy stat of their own
  let returnTds = 0; // kickoffs, punts and blocked kicks run back
  let conv = 0; // conversion points, whoever gets the credit
  const unsure = (text: string) => extra.push(`Couldn't tell who this play belongs to, add it by hand: "${text.slice(0, 160)}"`);

  for (const { text, scored } of pbp.plays) {
    const fg = text.match(/^(\S+(?: (?:Jr|Sr|II|III|IV)\.?)?) (?:(\d+) )?yards? (?:\S+-point )?field goal attempt is (good|no good|blocked)/i);
    const pat = text.match(/^(\S+(?: (?:Jr|Sr|II|III|IV)\.?)?) extra point is (good|no good|blocked)/i);
    const punt = text.match(/^(\S+(?: (?:Jr|Sr|II|III|IV)\.?)?) punts\b/i);
    const kick = fg ?? pat ?? punt;
    if (kick) {
      const team = punt ? whose(kick[1], "Punting") : kickerSide(kick[1]);
      const isBlocked = /is blocked|blocked the kick/i.test(text);
      const matters = !punt || isBlocked;
      if (matters && !team) unsure(text);
      if (team === "mine" && fg) {
        if (/^good$/i.test(fg[3])) {
          if (fg[2]) kicks.push({ kicker: kick[1], stat: bucket(Number(fg[2])) });
          else unsure(text);
        } else kicks.push({ kicker: kick[1], stat: "fg_missed" });
      }
      if (team === "mine" && pat) kicks.push({ kicker: kick[1], stat: /^good$/i.test(pat[2]) ? "pat_made" : "pat_missed" });
      if (team === "opp" && isBlocked) blocked++;
      // The defense recovered a blocked PAT for a point: no fantasy stat for it.
      if (team === "opp" && pat && isBlocked && scored) other += 1;
    }

    // Runbacks. A touchdown on a play that starts with a kick belongs to the receiving team.
    if (/\bTOUCHDOWN\b/.test(text) && !pat) {
      const kicker = kick?.[1] ?? text.match(/^(\S+(?: (?:Jr|Sr|II|III|IV)\.?)?) kicks \d/)?.[1];
      if (kicker && (punt ? whose(kicker, "Punting") : kickerSide(kicker)) === "opp") returnTds++;
    }

    const tr = text.match(/(TWO|THREE)-POINT CONVERSION ATTEMPT\. (.+)$/);
    if (tr) {
      const pts = tr[1] === "TWO" ? 2 : 3;
      const stat = pts === 2 ? "conv_2pt" : "conv_3pt";
      const actor = tr[2].match(/^(\S+(?: (?:Jr|Sr|II|III|IV)\.?)?) (?:steps back|rushed|scrambles|rushes|pass)/)?.[1];
      const team = actor ? (whose(actor, "Passing") ?? whose(actor, "Rushing")) : null;
      if (/ATTEMPT SUCCEEDS/.test(text)) {
        if (!actor || !team) unsure(text);
        else if (team === "mine") {
          conv += pts;
          const to = tr[2].match(/Catch made by (.+?) for\b/)?.[1];
          if (to) {
            add(actor, stat);
            add(to, stat);
          } else if (/^\S+(?: \S+\.?)? (?:rushed|scrambles|rushes)/.test(tr[2])) add(actor, stat);
          else extra.push(`A ${pts}-pt try counted without a catch or run (penalty): nobody was credited.`);
        }
      } else if (/DEFENSIVE CONVERSION RECOVERY SUCCEEDS/i.test(text) && team === "opp") other += 2;
      continue;
    }

    if (/\bSAFETY\b/.test(text)) {
      const who = text.match(/^(\S+)/)?.[1] ?? "";
      const team = whose(who);
      if (!team) unsure(text);
      else if (team === "opp") safeties++;
    }
  }

  // Kickers: the play-by-play replaces the box score's kicking numbers once both agree on field goals.
  const kicking = mine.find((s) => s.kind === "Kicking");
  const iFg = kicking?.columns.indexOf("FG") ?? -1;
  let settled = true;
  const kickers = new Set([...(kicking?.rows.map((r) => key(r.short ?? r.name)) ?? []), ...kicks.map((k) => key(k.kicker))]);
  for (const k of kickers) {
    const row = kicking?.rows.find((r) => key(r.short ?? r.name) === k);
    const [made, att] = (row && iFg >= 0 ? row.cells[iFg] : "0/0").split("/").map((x) => Number(x) || 0);
    const his = kicks.filter((x) => key(x.kicker) === k);
    const n = (s: string) => his.filter((x) => x.stat === s).length;
    const missed = n("fg_missed");
    const good = his.filter((x) => FG_KEYS.includes(x.stat)).length - missed;
    const name = myRows.get(k)?.name ?? his[0]?.kicker ?? row!.name;
    if (good === made && missed === att - made) {
      if (ex.players[name]) for (const f of [...FG_KEYS, "pat_made", "pat_missed"]) delete ex.players[name][f];
      for (const x of his) add(x.kicker, x.stat);
      drop(notes, name, /field goals/);
    } else {
      settled = false;
      for (const x of his) if (x.stat.startsWith("pat_")) add(x.kicker, x.stat);
      extra.push(`${name}: the box score has ${made}/${att} field goals, the play-by-play ${good}/${good + missed}. Check his distances.`);
    }
  }
  ex.dst.safeties = safeties;
  ex.dst.blocked_kicks = blocked;

  // Do the plays add up to the final score? A gap means something above is missing.
  const score = box.teams.find((t) => t.nickname === side)?.score ?? null;
  const all = (f: string) => Object.values(ex.players).reduce((s, l) => s + (l[f] ?? 0), 0);
  const points = () =>
    6 * (all("rush_td") + all("rec_td") + (ex.dst.def_td ?? 0)) + all("pat_made") + conv + other + 2 * safeties +
    3 * (all("fg_0_39") + all("fg_40_49") + all("fg_50_59")) + 4 * all("fg_60_plus");
  // The box score's defensive touchdowns leave out runbacks: add them when that makes the score add up.
  if (returnTds && score !== null && points() + 6 * returnTds === score) ex.dst.def_td = (ex.dst.def_td ?? 0) + returnTds;
  const total = points();
  if (pbp.overtime) extra.push("This game went to overtime: add any shootout conversions as 2-pt conversions by hand.");
  else if (settled && score !== null && total !== score)
    extra.push(`These stats add up to ${total} points, but the final score says ${score}. Look for a missed score, such as a teammate's fumble recovered for a touchdown.`);
  return { players: ex.players, dst: ex.dst, notes: [...notes, ...extra], plays: true, settled };
}

function byKey(sections: Section[]) {
  const out = new Map<string, { name: string; kinds: Set<string> }>();
  for (const s of sections)
    for (const r of s.rows) {
      const k = key(r.short ?? r.name);
      const e = out.get(k) ?? { name: r.name, kinds: new Set<string>() };
      e.kinds.add(s.kind);
      out.set(k, e);
    }
  return out;
}

function drop(notes: string[], name: string, re: RegExp) {
  for (let i = notes.length - 1; i >= 0; i--) if (notes[i].startsWith(name) && re.test(notes[i])) notes.splice(i, 1);
}

