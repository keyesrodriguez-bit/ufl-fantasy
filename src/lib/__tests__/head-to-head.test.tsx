import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HeadToHead } from "@/components/head-to-head";
import { WinBar } from "@/components/ui";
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

describe("HeadToHead opponents and totals", () => {
  const html = (l: LineupRow, r: LineupRow, totals?: Parameters<typeof HeadToHead>[0]["totals"]) =>
    renderToStaticMarkup(<HeadToHead left={[l]} right={[r]} totals={totals} />).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
  it("shows the opponent before, during and after the game", () => {
    const t = html({ ...row(1, "upcoming"), opp: "@ LOU" }, { ...row(2, "final", 3), opp: "vs CLB" });
    expect(t).toContain("|ORL @ LOU| · |Sun 1 PM|");
    expect(t).toContain("|ORL vs CLB| · |Final|");
    expect(html({ ...row(1, "played", 5), opp: "@ LOU" }, row(2, "none", 0, null))).toMatch(/\|ORL @ LOU\| · \|Played\|.*\|ORL\|/);
    expect(html({ ...row(1, "awaiting"), slot: "FLEX", opp: "@ LOU" }, row(2, "none", 0, null))).toContain("|ORL @ LOU| · |QB · Awaiting|");
  });
  it("shows starter totals, and projections only while the week is open", () => {
    const open = html(row(1, "upcoming"), row(2, "upcoming"), { left: { points: 0, proj: 57.88 }, right: { points: 0, proj: 44.95 } });
    expect(open).toContain("|0.00|Starter total|0.00|57.88|Starter proj|44.95|");
    const final = html(row(1, "final"), row(2, "final"), { left: { points: 62.14 }, right: { points: 121.22 } });
    expect(final).toContain("|62.14|Starter total|121.22|");
    expect(final).not.toContain("Starter proj");
  });
});

describe("WinBar", () => {
  const bar = (pct: number) => renderToStaticMarkup(<WinBar left="A" right="B" pct={pct} />);
  it("splits at the win chance and labels each side", () => {
    const h = bar(74);
    expect(h).toContain("74% favorite");
    expect(h).toContain("26% underdog");
    expect(h).toMatch(/from-fav-1[^>]*width:74%/);
    expect(h).toMatch(/from-dog-1[^>]*width:26%/);
    expect(bar(15)).toMatch(/from-dog-1[^>]*width:15%/);
  });
  it("calls 50/50 neither, and drops a 0% side", () => {
    expect(bar(50)).not.toMatch(/favorite|underdog|from-fav|from-dog/);
    expect(bar(100)).not.toContain("from-dog");
  });
});
