// Renders the recap card for real (next/og), so a layout the image renderer rejects
// fails here instead of as a 500 in production.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ImageResponse } from "next/og";
import { CARD, RecapCard } from "@/app/leagues/[id]/recap/[week]/card";
import { buildRecap, type RecapMatchup } from "@/lib/recap";

const fonts = ([500, 600, 700, 800] as const).map((weight) => ({
  name: "Barlow Condensed",
  weight,
  style: "normal" as const,
  data: readFileSync(`assets/fonts/barlow-condensed-latin-${weight}-normal.woff`),
}));
const names = ["Waffle House Football Team", "Gator Chompers", "Storm Chasers", "Brahmas Brigade", "Renegade Rookies", "Defenders of the Realm", "Stallions", "Showboats"];
const teams = names.map((name, i) => ({ id: `t${i}`, name, draft_slot: i + 1 }));
const lines = Object.fromEntries(teams.map((t, i) => [t.id, { actual: 70 + i, optimal: 80, left: 10 - i, rating: Math.round(((70 + i) / 80) * 1000) / 10 }]));
const ms: RecapMatchup[] = [];
for (let w = 1; w <= 8; w++)
  for (let i = 0; i < 4; i++)
    ms.push({ week: w, home_team_id: `t${(i + w) % 8}`, away_team_id: `t${(7 - i + w) % 8}`, home_points: 60 + ((i * 17 + w * 13) % 50), away_points: 55 + ((i * 29 + w * 7) % 55), is_playoff: false });

async function png(recap: ReturnType<typeof buildRecap>) {
  const res = new ImageResponse(<RecapCard recap={recap} />, { ...CARD, fonts });
  const buf = Buffer.from(await res.arrayBuffer());
  expect(buf.subarray(1, 4).toString()).toBe("PNG");
  expect(buf.readUInt32BE(16)).toBe(CARD.width);
  expect(buf.readUInt32BE(20)).toBe(CARD.height);
  return buf;
}
const base = { league: "Friends League", season: 2027, regularWeeks: 8, matchups: ms, finalWeeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], lines };

describe("recap card image", () => {
  it("8-team regular-season week", async () => {
    await png(buildRecap({ ...base, teams, week: 3, playerOfWeek: { teamId: "t2", name: "ORL QB1 (test)", points: 34.56 } }));
  });
  it("6-team semifinal and championship, ties and long names", async () => {
    const six = teams.slice(0, 6);
    const po = [
      ...ms,
      { week: 9, home_team_id: "t0", away_team_id: "t3", home_points: 70, away_points: 70, is_playoff: true },
      { week: 9, home_team_id: "t1", away_team_id: "t2", home_points: 90, away_points: 60, is_playoff: true },
      { week: 10, home_team_id: "t1", away_team_id: "t0", home_points: 81.98, away_points: 78.36, is_playoff: true },
    ];
    await png(buildRecap({ ...base, teams: six, matchups: po, week: 9, playerOfWeek: null }));
    await png(buildRecap({ ...base, teams: six, matchups: po, week: 10, lines: {}, playerOfWeek: null }));
  });
});
