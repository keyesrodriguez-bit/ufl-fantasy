// Content for the league rules page, built from the league's own settings + scoring JSON,
// so the page always matches what the database actually scores. Pure; unit-tested.

export type Scoring = Record<string, number | { max: number; pts: number }[]>;
export type ScoreRow = { stat: string; pts: string };

const sign = (n: number) => (n > 0 ? `+${trim(n)}` : trim(n));
const trim = (n: number) => String(Math.round(n * 1000) / 1000);

/** "1 per 25 yds" for 0.04, "1 per 10 yds" for 0.1; falls back to "+0.04 per yd". */
function perYards(v: number) {
  if (v > 0 && Number.isInteger(Math.round((1 / v) * 1000) / 1000)) return `1 per ${Math.round(1 / v)} yds`;
  return `${sign(v)} per yd`;
}

const n = (s: Scoring, k: string) => (typeof s[k] === "number" ? (s[k] as number) : null);

function rows(s: Scoring, spec: [string, string, ((v: number) => string)?][]): ScoreRow[] {
  const out: ScoreRow[] = [];
  for (const [key, stat, fmt] of spec) {
    const v = n(s, key);
    if (v === null || v === 0) continue;
    out.push({ stat, pts: fmt ? fmt(v) : sign(v) });
  }
  return out;
}

export function scoringTables(s: Scoring): { offense: ScoreRow[]; kicker: ScoreRow[]; dst: ScoreRow[] } {
  const offense = rows(s, [
    ["pass_yds", "Passing yards", perYards],
    ["pass_td", "Passing TD"],
    ["pass_int", "Interception thrown"],
    ["rush_yds", "Rushing yards", perYards],
    ["rec_yds", "Receiving yards", perYards],
    ["rush_td", "Rushing TD"],
    ["rec_td", "Receiving TD"],
    ["rec", "Reception"],
    ["fumbles_lost", "Fumble lost"],
    ["conv_2pt", "2-pt conversion (pass, run or catch; includes OT shootout tries)"],
    ["conv_3pt", "3-pt conversion (pass, run or catch)"],
  ]);
  const kicker = rows(s, [
    ["pat_made", "PAT made"],
    ["pat_missed", "PAT missed"],
    ["fg_0_39", "FG 0–39 yds"],
    ["fg_40_49", "FG 40–49 yds"],
    ["fg_50_59", "FG 50–59 yds"],
    ["fg_60_plus", "FG 60+ yds"],
    ["fg_missed", "FG missed"],
  ]);
  const dst = rows(s, [
    ["sacks", "Sack"],
    ["def_int", "Interception"],
    ["fumble_rec", "Fumble recovery"],
    ["def_td", "Defensive or return TD"],
    ["safeties", "Safety"],
    ["blocked_kicks", "Blocked kick"],
  ]);
  const tiers = Array.isArray(s.points_allowed) ? [...s.points_allowed].sort((a, b) => a.max - b.max) : [];
  let lo = 0;
  for (const t of tiers) {
    const label = t.max >= 999 ? `${lo}+` : lo === t.max ? `${t.max}` : `${lo}–${t.max}`;
    dst.push({ stat: `Points allowed ${label}`, pts: sign(t.pts) });
    lo = t.max + 1;
  }
  return { offense, kicker, dst };
}

/** Playoff format for a league of `teams` teams, in plain words. */
export function playoffFormat(teams: number, regularWeeks: number, weeks: number) {
  const first = regularWeeks + 1;
  if (teams >= 6) {
    return {
      who: "Top 4",
      how: [
        `Week ${first}: semifinals, 1 vs 4 and 2 vs 3. The higher seed hosts and wins a tie.`,
        `Week ${weeks}: the championship. The better remaining seed hosts and wins a tie.`,
      ],
    };
  }
  return {
    who: "Top 2",
    how: [`Weeks ${first}–${weeks}: a two-week championship. Points from both weeks are added up; a tie goes to the 1 seed.`],
  };
}
