// League activity feed: turns the raw `transactions` log into readable events.
// Pure (no DB) so it can be unit-tested.
//
// Adding a player with a drop is logged as two rows (drop with via:"waiver" or "free_agent",
// then waiver_add, same team, consecutive ids). They're shown as one "claim" event; `free` =
// a free agent added without a claim.

export type ActivityTx = {
  id: number;
  type: string; // draft / waiver_add / drop / trade / commish_edit
  fantasy_team_id: string | null;
  player_id: number | null;
  details: { week?: number | string; via?: string; team_a?: string; team_b?: string; gave?: number[]; got?: number[]; offer?: number } | null;
  created_at: string;
};

export type ActivityEvent =
  | { kind: "claim"; id: number; at: string; week: number | null; teamId: string; add: number; drop: number | null; free: boolean }
  | { kind: "drop"; id: number; at: string; week: number | null; teamId: string; drop: number }
  | { kind: "trade"; id: number; at: string; week: number | null; teamA: string; teamB: string; gave: number[]; got: number[]; viaOffer: boolean }
  | { kind: "draft"; id: number; at: string; week: null; picks: number };

const weekOf = (t: ActivityTx) => {
  const w = Number(t.details?.week);
  return Number.isFinite(w) && w > 0 ? w : null;
};

/** Newest first. Draft picks collapse into one "draft finished" event (at the last pick). */
export function buildFeed(txs: ActivityTx[]): ActivityEvent[] {
  const sorted = [...txs].sort((a, b) => a.id - b.id);
  const out: ActivityEvent[] = [];
  const used = new Set<number>();
  let draftPicks = 0;
  let lastDraft: ActivityTx | null = null;

  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    if (used.has(t.id)) continue;
    if (t.type === "draft") {
      draftPicks++;
      lastDraft = t;
      continue;
    }
    if (t.type === "drop" && (t.details?.via === "waiver" || t.details?.via === "free_agent") && t.fantasy_team_id && t.player_id) {
      const next = sorted[i + 1];
      if (next && next.type === "waiver_add" && next.fantasy_team_id === t.fantasy_team_id && next.player_id) {
        used.add(next.id);
        out.push({ kind: "claim", id: next.id, at: next.created_at, week: weekOf(next), teamId: t.fantasy_team_id, add: next.player_id, drop: t.player_id, free: next.details?.via === "free_agent" });
        continue;
      }
    }
    if (t.type === "waiver_add" && t.fantasy_team_id && t.player_id) {
      out.push({ kind: "claim", id: t.id, at: t.created_at, week: weekOf(t), teamId: t.fantasy_team_id, add: t.player_id, drop: null, free: t.details?.via === "free_agent" });
    } else if (t.type === "drop" && t.fantasy_team_id && t.player_id) {
      out.push({ kind: "drop", id: t.id, at: t.created_at, week: weekOf(t), teamId: t.fantasy_team_id, drop: t.player_id });
    } else if (t.type === "trade" && t.details?.team_a && t.details?.team_b) {
      out.push({
        kind: "trade",
        id: t.id,
        at: t.created_at,
        week: weekOf(t),
        teamA: t.details.team_a,
        teamB: t.details.team_b,
        gave: t.details.gave ?? [],
        got: t.details.got ?? [],
        viaOffer: t.details.offer !== undefined && t.details.offer !== null,
      });
    }
    // commish_edit (undo pick) isn't news.
  }
  if (lastDraft) out.push({ kind: "draft", id: lastDraft.id, at: lastDraft.created_at, week: null, picks: draftPicks });
  return out.sort((a, b) => b.id - a.id);
}

/** Player ids an event mentions (to load names in one query). */
export function feedPlayerIds(events: ActivityEvent[]): number[] {
  const ids = new Set<number>();
  for (const e of events) {
    if (e.kind === "claim") {
      ids.add(e.add);
      if (e.drop !== null) ids.add(e.drop);
    } else if (e.kind === "drop") ids.add(e.drop);
    else if (e.kind === "trade") for (const p of [...e.gave, ...e.got]) ids.add(p);
  }
  return [...ids];
}
