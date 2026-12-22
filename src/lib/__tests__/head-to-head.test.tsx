import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HeadToHead } from "@/components/head-to-head";
import type { LineupRow } from "@/lib/scoreboard";

vi.mock("server-only", () => ({}));

const row = (id: number, status: LineupRow["status"], points = 0, kickoff: string | null = "2026-12-20T18:00:00Z") =>
  ({ slot: "QB", status, points, kickoff, player: { id, full_name: `P${id}`, position: "QB", ufl_team: { abbrev: "ORL" } } }) as unknown as LineupRow;
const text = (l: LineupRow, r: LineupRow, proj?: Record<number, { mean: number }>) =>
  renderToStaticMarkup(<HeadToHead left={[l]} right={[r]} proj={proj} />).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

describe("HeadToHead projections", () => {
  it("shows the projection until a box score is in", () => {
    const t = text(row(1, "awaiting"), row(2, "upcoming"), { 1: { mean: 14.26 }, 2: { mean: 9 } });
    expect(t).toContain("|14.3|Proj|");
    expect(t).toContain("|9.0|Proj|");
  });
  it("keeps the projection under the real score", () => {
    const t = text(row(1, "played", 21.5), row(2, "final", 3), { 1: { mean: 14.26 }, 2: { mean: 9 } });
    expect(t).toMatch(/\|21\.50\|Proj 14\.3\|/);
    expect(t).toMatch(/\|3\.00\|Proj 9\.0\|/);
  });
  it("shows no projection for a player with no game, or when none are loaded", () => {
    expect(text(row(1, "upcoming", 0, null), row(2, "awaiting"), { 1: { mean: 5 } })).not.toContain("Proj");
    expect(text(row(1, "final", 8), row(2, "final", 3))).not.toContain("Proj");
  });
});
