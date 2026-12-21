import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { extract, matchName } from "@/lib/boxscore";
import { findFoxGame, foxSideFor, nameFromPlayerHref, parseFoxBoxScore, parseFoxScores, teamSlug } from "@/lib/foxsports";
import { importRows, teamPreview } from "@/lib/fox-import";

// Real Fox Sports pages (2026 season), trimmed by scripts/fox-fixtures.mjs.
const fx = (f: string) => readFileSync(`src/lib/__tests__/fixtures/${f}`, "utf8");
const side = (id: number, nick: string) => {
  const b = parseFoxBoxScore(fx(`fox-boxscore-${id}.html`));
  const mine = b.sections.filter((s) => s.team === nick);
  return extract(mine, b.sections.filter((s) => s.team !== nick));
};

describe("parseFoxBoxScore", () => {
  const b = parseFoxBoxScore(fx("fox-boxscore-90.html"));

  test("header: final, both teams, scores", () => {
    expect(b.final).toBe(true);
    expect(b.teams).toEqual([
      { nickname: "Aviators", slug: "columbus-aviators", score: 16 },
      { nickname: "Storm", slug: "orlando-storm", score: 23 },
    ]);
  });

  test("sections use the column names extract() reads", () => {
    const pass = b.sections.find((s) => s.team === "Aviators" && s.kind === "Passing")!;
    expect(pass.columns.slice(0, 3)).toEqual(["C/ATT", "PCT", "YDS"]);
    expect(pass.rows[0]).toMatchObject({ name: "Jalan Mcclendon", short: "J. McClendon" });
    expect(pass.total?.[0]).toBe("21/32");
    expect(b.sections.find((s) => s.kind === "Rushing")!.columns[0]).toBe("CAR");
    expect(b.sections.find((s) => s.kind === "Receiving")!.columns).toContain("TGTS");
    expect(b.sections.find((s) => s.kind === "Defense")!.columns).toContain("SACKS");
    expect(b.sections.filter((s) => s.kind === "Interceptions")).toHaveLength(2);
  });

  test("player lines (checked against the page)", () => {
    const clb = side(90, "Aviators");
    expect(clb.players["Jalan Mcclendon"]).toEqual({ pass_cmp: 21, pass_att: 32, pass_yds: 212, rush_att: 4, rush_yds: 30 });
    expect(clb.players["Tay Martin"]).toEqual({ rec: 7, targets: 8, rec_yds: 86 });
    expect(clb.dst).toEqual({ sacks: 4, def_int: 0, def_td: 0, fumble_rec: 0 });
    // Three made FGs: buckets are left to the admin (box score has only the longest).
    // Longest was 37, so all three were 0–39: no hand entry needed.
    expect(clb.players["Ryan Coe"].fg_0_39).toBe(3);
    expect(clb.notes.some((n) => /field goals/.test(n))).toBe(false);

    const orl = side(90, "Storm");
    expect(orl.players["Jack Plummer"]).toMatchObject({ pass_cmp: 17, pass_att: 22, pass_yds: 240, pass_td: 1 });
    expect(orl.players["Jashaun Corbin"]).toMatchObject({ rush_att: 15, rush_yds: 66, rush_td: 2 });
    expect(orl.players["Elijhah Badger"]).toEqual({ rec: 4, targets: 4, rec_yds: 127 });
    expect(orl.dst.fumble_rec).toBe(1); // Columbus lost one fumble
  });

  test("interceptions come from Fox's Defensive table", () => {
    const dc = side(103, "Defenders");
    expect(dc.dst.def_int).toBe(2);
    expect(dc.players["Xazavian Valladay"]).toMatchObject({ rush_td: 2 });
    const bhm = side(103, "Stallions");
    expect(bhm.players["Dorian Thompson Robinson"]).toMatchObject({ pass_int: 2, pass_td: 2 });
  });

  test.each([97, 103, 124])("game %i parses both teams", (id) => {
    const g = parseFoxBoxScore(fx(`fox-boxscore-${id}.html`));
    expect(g.final).toBe(true);
    expect(g.teams).toHaveLength(2);
    expect(g.teams.every((t) => t.score !== null)).toBe(true);
    for (const t of g.teams) {
      const kinds = g.sections.filter((s) => s.team === t.nickname).map((s) => s.kind);
      expect(kinds).toEqual(expect.arrayContaining(["Passing", "Rushing", "Receiving", "Defense", "Fumbles", "Kicking", "Interceptions"]));
    }
  });

  test("empty or unrelated HTML gives no sections, not an error", () => {
    expect(parseFoxBoxScore("<html><body>UFL News</body></html>")).toEqual({ final: false, teams: [], sections: [] });
  });
});

describe("game links", () => {
  const links = parseFoxScores(fx("fox-scores-reg-wk1.html"));

  test("week 1 scores page lists 4 games", () => {
    expect(links.map((l) => l.id).sort()).toEqual([87, 88, 89, 90]);
    expect(links.every((l) => l.week === 1 && l.path.startsWith("/ufl/week-1-") && !l.path.includes("?"))).toBe(true);
  });

  test("findFoxGame matches by both team names, either order", () => {
    expect(findFoxGame(links, "St. Louis Battlehawks", "DC Defenders")?.id).toBe(88);
    expect(findFoxGame(links, "DC Defenders", "St. Louis Battlehawks")?.id).toBe(88);
    expect(findFoxGame(links, "Orlando Storm", "Columbus Aviators")?.path).toBe(
      "/ufl/week-1-columbus-aviators-vs-orlando-storm-mar-29-2026-game-boxscore-90",
    );
    expect(findFoxGame(links, "Orlando Storm", "Dallas Renegades")).toBeNull();
  });

  test("team slugs and sides", () => {
    expect(teamSlug("St. Louis Battlehawks")).toBe("st-louis-battlehawks");
    const b = parseFoxBoxScore(fx("fox-boxscore-124.html"));
    expect(foxSideFor(b, "Birmingham Stallions")).toBe("Stallions");
    expect(foxSideFor(b, "Houston Gamblers")).toBe("Gamblers");
    expect(foxSideFor(b, "Orlando Storm")).toBeNull();
  });
});

describe("names", () => {
  test("full name from the player link", () => {
    expect(nameFromPlayerHref("/ufl/jalan-mcclendon-player")).toBe("Jalan Mcclendon");
    expect(nameFromPlayerHref("/ufl/columbus-aviators-team")).toBeNull();
  });

  test("link names match our sheet (apostrophes, suffixes)", () => {
    const sheet = [
      { id: 1, full_name: "Jordan Ta'amu" },
      { id: 2, full_name: "Tony Fields II" },
      { id: 3, full_name: "Dorian Thompson-Robinson" },
    ];
    expect(matchName("Jordan Taamu", sheet)).toBe(1);
    expect(matchName("Tony Fields Ii", sheet)).toBe(2);
    // Hyphenated last names don't survive the link; the printed name ("D. Thompson-Robinson") does.
    expect(matchName("Dorian Thompson Robinson", sheet)).toBeNull();
    expect(matchName("D. Thompson-Robinson", sheet)).toBe(3);
  });
});

describe("week import rows", () => {
  const box = parseFoxBoxScore(fx("fox-boxscore-90.html"));
  const sheet = [
    { id: 10, full_name: "Jalan McClendon", position: "QB" },
    { id: 11, full_name: "Tay Martin (test)", position: "WR" },
    { id: 12, full_name: "Columbus Aviators D/ST", position: "DST" },
  ];

  test("teamPreview matches names and carries points allowed", () => {
    const tp = teamPreview(box, { id: 2, name: "Columbus Aviators", abbrev: "CLB" }, sheet)!;
    expect(tp.oppScore).toBe(23);
    expect(tp.lines.find((l) => l.short === "J. McClendon")?.playerId).toBe(10);
    expect(tp.lines.find((l) => l.short === "T. Martin")?.playerId).toBe(11);
    expect(tp.lines.find((l) => l.short === "Z. White")?.playerId).toBeNull();
    expect(tp.dst).toEqual({ playerId: 12, line: { sacks: 4, def_int: 0, def_td: 0, fumble_rec: 0 } });
    expect(tp.notes.some((n) => /Not in a box score/.test(n))).toBe(false);
    expect(teamPreview(box, { id: 3, name: "Dallas Renegades", abbrev: "DAL" }, sheet)).toBeNull();
  });

  test("importRows: zeros for absent fields, keeps hand-entered ones, sums duplicates, DST points allowed", () => {
    const pos = new Map([[10, "QB"], [12, "DST"]]);
    const g = importRows(
      2026,
      1,
      [
        { playerId: 10, line: { pass_yds: 200, pass_td: 1 } },
        { playerId: 10, line: { rush_yds: 12 } },
        { playerId: 12, line: { sacks: 2.5, def_int: 1 } },
        { playerId: 99, line: { rec: 1 } }, // unknown player: ignored
      ],
      pos,
      new Map([[12, 23]]),
    );
    expect(Object.keys(g).sort()).toEqual(["DST:pa", "QB"]);
    const qb = g.QB[0];
    expect(qb).toMatchObject({ player_id: 10, season: 2026, week: 1, pass_yds: 200, pass_td: 1, rush_yds: 12, pass_int: 0 });
    expect("conv_2pt" in qb).toBe(false);
    expect(g["DST:pa"][0]).toMatchObject({ sacks: 2.5, def_int: 1, fumble_rec: 0, points_allowed: 23 });
    expect("safeties" in g["DST:pa"][0]).toBe(false);
  });
});
