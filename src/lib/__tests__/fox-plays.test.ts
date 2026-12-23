import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractSide, parseFoxPlays, PLAYS_MISSING } from "../fox-plays";
import { importRows, teamPreview } from "../fox-import";
import { parseFoxBoxScore, type FoxBoxScore } from "../foxsports";

const box90 = parseFoxBoxScore(readFileSync("src/lib/__tests__/fixtures/fox-boxscore-90.html", "utf8"));
/** Fox's markup for plays; a leading * = shown in bold (points scored). */
const page = (...plays: string[]) =>
  parseFoxPlays(plays.map((p) => `<div class="pbp-row"><div class="pbp-desc fs-14 flex-col${p[0] === "*" ? " bold" : ""}"> ${p.replace(/^\*/, "")} </div></div>`).join(""));

// Game 90 (CLB 16, ORL 23): its real kicks and tries.
const real90 = [
  "*R.Coe 35 yard field goal attempt is good, Center-P.Bunch, Holder-B.Robbins.",
  "*R.Coe 37 yard field goal attempt is good, Center-P.Bunch, Holder-B.Robbins.",
  "TWO-POINT CONVERSION ATTEMPT. J.Plummer steps back to pass. Pass incomplete short right intended for J.Corbin. TWO-POINT ATTEMPT FAILS.",
  "*M.Lantz 55 yard field goal attempt is good, Center-A.Matheson, Holder-J.Browning.",
  "*M.Lantz extra point is good.",
  "*M.Lantz extra point is good.",
  "*R.Coe 33 yard field goal attempt is good, Center-P.Bunch, Holder-B.Robbins.",
  "*R.Coe extra point is good.",
];

describe("Fox play-by-play, a real game", () => {
  const p = page(...real90);
  it("fills PATs and distances, and the points add up to the final score", () => {
    const clb = extractSide(box90, "Aviators", p);
    const orl = extractSide(box90, "Storm", p);
    expect(clb.players["Ryan Coe"]).toEqual({ fg_0_39: 3, pat_made: 1 });
    expect(Object.values(orl.players).find((l) => l.fg_50_59)).toEqual({ fg_50_59: 1, pat_made: 2 });
    expect([clb.settled, orl.settled]).toEqual([true, true]);
    expect([clb.notes, orl.notes]).toEqual([[], []]);
  });
  it("without it, the box score is used as before and a note says what's missing", () => {
    const clb = extractSide(box90, "Aviators", null);
    expect(clb).toMatchObject({ plays: false, settled: false, notes: [PLAYS_MISSING] });
    expect(clb.players["Ryan Coe"]).toEqual({ fg_0_39: 3 });
  });
  it("a play-by-play that's behind the box score isn't settled", () => {
    const clb = extractSide(box90, "Aviators", page(...real90.slice(0, 3)));
    expect(clb.settled).toBe(false);
    expect(clb.players["Ryan Coe"].fg_0_39).toBe(3); // keeps the box score's
    expect(clb.notes.join()).toMatch(/3\/3 field goals, the play-by-play 2\/2/);
  });
});

// A made-up game for the odd plays. Wording is Fox's.
const row = (name: string, short: string, cells: string[]) => ({ name, short, cells });
const box = (fgA: string, scoreA = 0, scoreB = 0): FoxBoxScore => ({
  final: true,
  teams: [{ nickname: "A", slug: "city-a", score: scoreA }, { nickname: "B", slug: "town-b", score: scoreB }],
  sections: [
    { team: "A", kind: "Passing", columns: ["C/ATT", "YDS", "TD", "INT"], rows: [row("Quinn Ball", "Q. Ball", ["10/20", "100", "0", "0"])] },
    { team: "A", kind: "Rushing", columns: ["CAR", "YDS", "TD"], rows: [row("Ray Run", "R. Run", ["10", "50", "0"])] },
    { team: "A", kind: "Receiving", columns: ["REC", "YDS", "TD", "TGTS"], rows: [row("Wes O'Dell", "W. O'Dell", ["5", "60", "0", "7"])] },
    { team: "A", kind: "Kicking", columns: ["FG", "LONG"], rows: [row("Kip Boot", "K. Boot", [fgA, "0"])] },
    { team: "A", kind: "Punting", columns: ["NO"], rows: [row("Pat Punt", "P. Punt", ["3"])] },
    { team: "A", kind: "Defense", columns: ["SACKS", "INT", "TD"], rows: [] },
    { team: "B", kind: "Defense", columns: ["SACKS", "INT", "TD"], rows: [row("Dan Block", "D. Block", ["0", "0", "0"])] },
  ],
});
const A = (fg: string, ...plays: string[]) => extractSide(box(fg), "A", page(...plays));
const B = (fg: string, ...plays: string[]) => extractSide(box(fg), "B", page(...plays));

describe("Fox play-by-play, odd cases", () => {
  it("credits passer and catcher, or the runner", () => {
    const x = A("0/0",
      "*TWO-POINT CONVERSION ATTEMPT. Q.Ball steps back to pass. Catch made by W.O'Dell for yards. TWO-POINT ATTEMPT SUCCEEDS.",
      "*THREE-POINT CONVERSION ATTEMPT. Q.Ball steps back to pass. Catch made by W.O'Dell for yards. THREE-POINT ATTEMPT SUCCEEDS. PENALTY on B-D.Block, Defensive Holding, 5 yards, declined.",
      "*TWO-POINT CONVERSION ATTEMPT. R.Run rushed right end to B End Zone for yards. TWO-POINT ATTEMPT SUCCEEDS.",
      "TWO-POINT CONVERSION ATTEMPT. R.Run rushed up the middle to B 2 for yards. TWO-POINT ATTEMPT FAILS.");
    expect(x.players["Quinn Ball"]).toMatchObject({ conv_2pt: 1, conv_3pt: 1 });
    expect(x.players["Wes O'Dell"]).toMatchObject({ conv_2pt: 1, conv_3pt: 1 });
    expect(x.players["Ray Run"].conv_2pt).toBe(1);
  });
  it("skips plays wiped out by a penalty, and uses the new call after a replay", () => {
    const x = A("1/1",
      "K.Boot 24 yard field goal attempt is good, Center-X.Y, Holder-Z.W. The Replay Official reviewed the potential foul and the play was overturned. K.Boot yard field goal attempt is good. PENALTY on A-A, Illegal Formation, 5 yards, accepted. No Play.",
      "*K.Boot 29 yard field goal attempt is good, Center-X.Y, Holder-Z.W.",
      "K.Boot extra point is good. PENALTY on A-X.Y, Offensive Holding, 10 yards, accepted. No Play.",
      "*K.Boot extra point is good. PENALTY on B-D.Block, Defensive Offside, 5 yards, declined.",
      "*TWO-POINT CONVERSION ATTEMPT. Q.Ball steps back to pass. Catch made by W.O'Dell for yards. TWO-POINT ATTEMPT FAILS. The Replay Official reviewed the runner was in bounds and the play was overturned. TWO-POINT CONVERSION ATTEMPT. Q.Ball steps back to pass. Catch made by W.O'Dell for yards. TWO-POINT ATTEMPT SUCCEEDS.");
    expect(x.players["Kip Boot"]).toEqual({ fg_0_39: 1, pat_made: 1 });
    expect(x.players["Quinn Ball"].conv_2pt).toBe(1);
  });
  it("puts four-point and long field goals in the right bucket", () => {
    const x = A("3/4",
      "*K.Boot 60 yard four-point field goal attempt is good, Center-X.Y.",
      "*K.Boot 59 yard field goal attempt is good.",
      "*K.Boot 40 yard field goal attempt is good.",
      "K.Boot 45 yard field goal attempt is no good.");
    expect(x.players["Kip Boot"]).toEqual({ fg_60_plus: 1, fg_50_59: 1, fg_40_49: 1, fg_missed: 1 });
  });
  it("blocked kicks and safeties go to the other defense", () => {
    const plays = [
      "K.Boot 50 yard field goal attempt is blocked, Center-X.Y, Holder-Z.W. D.Block blocked the kick.",
      "K.Boot extra point is blocked.",
      "*P.Punt punts 0 yards to A 6, Center-X.Y. D.Block blocked the kick. Out of bounds. SAFETY.",
      "*Q.Ball steps back to pass. Sacked at A End Zone for -11 yards (D.Block). SAFETY.",
    ];
    expect(B("0/1", ...plays).dst).toMatchObject({ blocked_kicks: 3, safeties: 2 });
    expect(A("0/1", ...plays).dst).toMatchObject({ blocked_kicks: 0, safeties: 0 });
    expect(A("0/1", ...plays).players["Kip Boot"]).toEqual({ fg_missed: 1, pat_missed: 1 });
  });
  it("places a kicker the box score leaves out by his kickoffs", () => {
    const plays = [
      "K.Boot kicks 60 yards from CTA 30 to the TWN 5. D.Block returns the kickoff.",
      "N.New kicks 61 yards from TWN 30 to the CTA 4. R.Run returns the kickoff.",
      "*N.New extra point is good.",
    ];
    expect(B("0/0", ...plays).players["N. New"]).toEqual({ pat_made: 1 });
    expect(A("0/0", ...plays).players["N. New"]).toBeUndefined();
    // One shared printed name doesn't flip a team: R.Run tackles for B once, but the rest say otherwise.
    const twin = ["Fumble RECOVERED by TWN-R.Run at CTA 9.", "Fumble RECOVERED by TWN-D.Block at CTA 9.", "PENALTY on TWN-D.Block, Holding, 10 yards, accepted."];
    expect(B("0/0", ...twin, "N.New kicks 61 yards from TWN 30 to the CTA 4.", "*N.New extra point is good.").players["N. New"]).toEqual({ pat_made: 1 });
    // No kickoffs of his own: he's the one the other team doesn't use.
    expect(B("0/0", "*K.Boot extra point is good.", "*N.New extra point is good.").players["N. New"]).toEqual({ pat_made: 1 });
  });
  it("gives the DST a kick runback only when the final score needs it", () => {
    const plays = ["*K.Boot kicks 62 yards from CTA 30 to the TWN 8. D.Block returns the kickoff. TOUCHDOWN."];
    const b = (score: number) => extractSide(box("0/0", 0, score), "B", page(...plays));
    expect(b(6).dst.def_td).toBe(1);
    expect(b(6).notes).toEqual([]);
    expect(b(0).dst.def_td).toBe(0);
    expect(extractSide(box("0/0", 0, 6), "A", page(...plays)).dst.def_td).toBe(0);
  });
  it("says so instead of guessing: a try won on a penalty, an unknown player, a score that doesn't add up", () => {
    const pen = A("0/0", "*TWO-POINT CONVERSION ATTEMPT. Q.Ball steps back to pass. Pass incomplete short left intended for W.O'Dell. TWO-POINT ATTEMPT SUCCEEDS. PENALTY on B-D.Block, Defensive Holding, 5 yards, accepted.");
    expect(pen.players["Quinn Ball"].conv_2pt).toBeUndefined();
    expect(pen.notes.join()).toMatch(/nobody was credited/);
    expect(A("0/0", "N.Body extra point is good.").notes.join()).toMatch(/Couldn't tell/);
    expect(extractSide(box("0/0", 6), "A", page("K.Boot extra point is no good.")).notes.join()).toMatch(/add up to 0 points, but the final score says 6/);
  });
});

describe("import rows with the play-by-play", () => {
  const team = { id: 1, name: "City A", abbrev: "A" };
  const sheet = [{ id: 5, full_name: "Quinn Ball", position: "QB" }, { id: 9, full_name: "A DST", position: "DST" }];
  const rows = (pbp: ReturnType<typeof page> | null) => {
    const t = teamPreview(box("0/0"), team, sheet, pbp)!;
    const picks = [{ playerId: 5, line: t.lines.find((l) => l.playerId === 5)!.line, plays: t.plays }, { playerId: 9, line: t.dst.line, plays: t.plays }];
    return Object.values(importRows(2026, 1, picks, new Map([[5, "QB"], [9, "DST"]]), new Map([[9, 0]]))).flat();
  };
  it("replaces hand-typed conversions, safeties and blocks only when it was read", () => {
    const withIt = rows(page("*TWO-POINT CONVERSION ATTEMPT. Q.Ball rushed up the middle to B End Zone for yards. TWO-POINT ATTEMPT SUCCEEDS."));
    expect(withIt.find((r) => r.player_id === 5)).toMatchObject({ conv_2pt: 1, conv_3pt: 0 });
    expect(withIt.find((r) => r.player_id === 9)).toMatchObject({ safeties: 0, blocked_kicks: 0, points_allowed: 0 });
    for (const r of rows(null)) for (const f of ["conv_2pt", "conv_3pt", "safeties", "blocked_kicks"]) expect(r).not.toHaveProperty(f);
  });
});
