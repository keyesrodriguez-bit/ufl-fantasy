import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { moveConflicts, movesSummary, totalMoves } from "@/lib/moves";
import { DropPicker, type PickerPlayer } from "@/app/leagues/[id]/team/[teamId]/drop-picker";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, refresh: () => {} }) }));
vi.mock("@/app/leagues/actions", () => ({ submitClaim: async () => null }));

describe("moveConflicts", () => {
  const name = (id: number) => `P${id}`;
  it("flags a player offered in a trade and dropped in a claim, on both moves", () => {
    const w = moveConflicts(
      [
        { key: "c1", label: "claim #1 (for P9)", out: [1] },
        { key: "o1", label: "your offer to Bravo", out: [1, 2] },
      ],
      name,
    );
    expect(w).toEqual({
      c1: ["P1 is also in your offer to Bravo. Only one can go through."],
      o1: ["P1 is also in claim #1 (for P9). Only one can go through."],
    });
  });
  it("lists every other move and ignores claims with no drop", () => {
    const w = moveConflicts(
      [
        { key: "a", label: "claim #1", out: [1] },
        { key: "b", label: "claim #2", out: [1] },
        { key: "c", label: "claim #3", out: [1] },
        { key: "d", label: "claim #4", out: [] },
      ],
      name,
    );
    expect(w.a).toEqual(["P1 is also in claim #2 and claim #3. Only one can go through."]);
    expect(w.d).toBeUndefined();
  });
});

describe("movesSummary", () => {
  it("counts and words each kind", () => {
    const c = { claims: 2, sent: 1, received: 1 };
    expect(totalMoves(c)).toBe(4);
    expect(movesSummary(c)).toBe("2 waiver claims · 1 offer sent · 1 offer to answer");
    expect(movesSummary({ claims: 0, sent: 0, received: 0 })).toMatch(/^No claims/);
  });
});

describe("DropPicker", () => {
  const mk = (id: number, position: string): PickerPlayer => ({ id, name: `${position}${id}`, position, meta: "ORL", ppg: 5, locked: false });
  const limits = { roster_size: 12, position_max: { QB: 1, RB: 4, WR: 5, TE: 3, K: 1, DST: 1 } };
  const starters = ["QB", "RB", "WR", "WR", "TE", "RB", "K", "DST"].map((p, i) => ({ slot: p, player: mk(i + 1, p) }));
  const bench = ["RB", "WR", "WR", "TE"].map((p, i) => mk(i + 9, p));
  const render = (add: PickerPlayer, b = bench, claimRuns: string | null = null) =>
    renderToStaticMarkup(<DropPicker leagueId="l" teamId="t" add={add} claimRuns={claimRuns} starters={starters} bench={b} limits={limits} />);
  const dropButtons = (html: string) => [...html.matchAll(/<button[^>]*aria-label="Drop [^>]*>/g)].map((m) => m[0]);

  it("shows the whole team, and only the QB can go for a QB", () => {
    const html = render(mk(99, "QB"));
    const buttons = dropButtons(html);
    expect(buttons).toHaveLength(12);
    expect(buttons.filter((b) => !b.includes("disabled=\"\""))).toEqual([expect.stringContaining("Drop QB1")]);
    expect(html).toContain("Leaves 2 QB (limit 1)");
    expect(html).not.toContain("Add without dropping anyone");
  });
  it("lets anyone go when only the roster size is full", () => {
    expect(dropButtons(render(mk(99, "TE"))).some((b) => b.includes("disabled=\"\""))).toBe(false);
  });
  it("offers a free add when there's room", () => {
    expect(render(mk(99, "TE"), bench.slice(0, 3))).toContain("Add without dropping anyone");
  });
  it("a player who already played can go out in a claim, not in an instant add", () => {
    const b = bench.map((p) => ({ ...p, locked: true }));
    const off = (html: string) => dropButtons(html).filter((x) => x.includes("disabled=\"\"")).length;
    const now = render(mk(99, "TE"), b);
    expect(off(now)).toBe(4);
    expect(now).toContain("Already played");
    expect(now).toContain("He joins your team right away.");
    const claim = render(mk(99, "TE"), b, "Wed 9 AM ET");
    expect(off(claim)).toBe(0);
    expect(claim).toContain("Your claim runs Wed 9 AM ET.");
  });
});
