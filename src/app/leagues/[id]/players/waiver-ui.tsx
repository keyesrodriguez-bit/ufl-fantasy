"use client";

import Link from "next/link";
import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Player, Position } from "@/lib/league";
import { dropChoices, type RosterLimits } from "@/lib/roster";
import { Card, H2, PosBadge, btn, btnGhost, chip, input } from "@/components/ui";
import { cancelClaim, moveClaim, submitClaim } from "../../actions";

export type Claim = {
  id: number;
  add_player_id: number;
  drop_player_id: number | null;
  team_rank: number;
  status: "pending" | "won" | "lost" | "invalid" | "cancelled";
  note: string | null;
  week: number;
};

const POSITIONS: (Position | "ALL")[] = ["ALL", "QB", "RB", "WR", "TE", "K", "DST"];

export function FreeAgents({
  leagueId,
  teamId,
  freeAgents,
  myRoster,
  season,
  ranks = {},
  limits,
  initialQuery = "",
}: {
  leagueId: string;
  teamId: string;
  freeAgents: Player[];
  myRoster: Player[];
  /** League roster size + position limits (claims must stay legal). */
  limits: RosterLimits;
  /** Season points by player id (league scoring). */
  season: Record<number, { games: number; total: number; avg: number }>;
  /** Position rank by PPG, e.g. "WR3". */
  ranks?: Record<number, { label: string }>;
  /** Pre-filled search (from a player card's "Put in a waiver claim"). */
  initialQuery?: string;
}) {
  const [pos, setPos] = useState<Position | "ALL">("ALL");
  const [q, setQ] = useState(initialQuery);
  const anyStats = Object.keys(season).length > 0;
  const [sort, setSort] = useState<"pts" | "name">("pts");
  const [picked, setPicked] = useState<Player | null>(null);
  const [state, action, pending] = useActionState(submitClaim, null);

  const total = (p: Player) => season[p.id]?.total ?? 0;
  const list = freeAgents
    .filter((p) => (pos === "ALL" || p.position === pos) && (q === "" || p.full_name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (anyStats && sort === "pts" ? total(b) - total(a) : 0) || a.full_name.localeCompare(b.full_name));
  const line = (p: Player) =>
    season[p.id] ? `${season[p.id].total.toFixed(1)} pts · ${season[p.id].avg.toFixed(1)}/g` : "No stats yet";
  const choices = picked ? dropChoices(myRoster, picked, limits) : null;
  const noLegalDrop = !!choices && !choices.noDropOk && choices.allowed.length === 0;

  return (
    <Card>
      <H2>Free agents</H2>

      {picked && choices && (
        <form key={picked.id} action={action} className="mb-4 space-y-3 rounded-md border border-brand/50 bg-brand-soft p-3">
          <input type="hidden" name="league_id" value={leagueId} />
          <input type="hidden" name="team_id" value={teamId} />
          <input type="hidden" name="add_player_id" value={picked.id} />
          <div className="flex items-center gap-2 text-sm">
            <span className="font-semibold">Claim:</span>
            <PosBadge pos={picked.position} />
            <span className="font-medium">{picked.full_name}</span>
            <span className="text-xs text-muted">{line(picked)}</span>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-ink" htmlFor="drop_player_id">
              Drop {choices.noDropOk ? "(optional)" : "(required)"}
            </label>
            {choices.reason && <p className="mb-1.5 text-xs text-muted">{choices.reason}</p>}
            {noLegalDrop ? (
              <p className="text-sm font-medium text-danger">There&apos;s no one you could drop to make room for him.</p>
            ) : (
              <select
                id="drop_player_id"
                name="drop_player_id"
                className={input}
                required={!choices.noDropOk}
                defaultValue={!choices.noDropOk && choices.allowed.length === 1 ? String(choices.allowed[0].id) : ""}
              >
                {(choices.noDropOk || choices.allowed.length > 1) && (
                  <option value="">{choices.noDropOk ? "Nobody" : "Choose a player to drop"}</option>
                )}
                {myRoster
                  .filter((p) => choices.allowed.some((a) => a.id === p.id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} ({p.position}){season[p.id] ? ` · ${season[p.id].total.toFixed(1)} pts` : ""}
                    </option>
                  ))}
              </select>
            )}
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={pending || noLegalDrop} className={btn}>
              {pending ? "Submitting…" : "Submit claim"}
            </button>
            <button type="button" onClick={() => setPicked(null)} className={btnGhost}>
              Cancel
            </button>
          </div>
          {state?.error && <p className="text-sm font-medium text-danger">{state.error}</p>}
          {state?.ok && <p className="text-sm text-brand">{state.ok}</p>}
        </form>
      )}

      <div className="mb-2 flex flex-wrap gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search players" className={`${input} max-w-[200px]`} />
        {anyStats && (
          <div className="flex gap-1" role="group" aria-label="Sort">
            <button onClick={() => setSort("pts")} className={chip(sort === "pts")} aria-pressed={sort === "pts"}>
              Most pts
            </button>
            <button onClick={() => setSort("name")} className={chip(sort === "name")} aria-pressed={sort === "name"}>
              A–Z
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-1">
          {POSITIONS.map((p) => (
            <button
              key={p}
              onClick={() => setPos(p)}
              className={chip(pos === p)}
            >
              {p}
            </button>
          ))}
        </div>
      </div>
      <ul className="max-h-[55vh] divide-y divide-line-soft overflow-y-auto">
        {list.map((p) => (
          <li key={p.id} className="flex items-center gap-3 py-2">
            <PosBadge pos={p.position} />
            <div className="min-w-0 flex-1">
              <Link href={`/leagues/${leagueId}/players/${p.id}`} className="block truncate text-sm font-medium hover:underline">
                {p.full_name}
              </Link>
              <div className="text-xs text-muted">
                {p.ufl_team?.abbrev ?? "FA"}
                {ranks[p.id] && <span className="font-semibold text-ink"> · {ranks[p.id].label}</span>}
              </div>
            </div>
            {anyStats && (
              <div className="shrink-0 text-right">
                <div className="numeral text-lg leading-none">{season[p.id] ? season[p.id].total.toFixed(1) : "–"}</div>
                <div className="text-[11px] text-muted">{season[p.id] ? `${season[p.id].avg.toFixed(1)}/g` : "no stats"}</div>
              </div>
            )}
            <button
              onClick={() => {
                setPicked(p);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className={`${btnGhost} px-3 py-1.5 text-xs`}
            >
              Claim
            </button>
          </li>
        ))}
        {list.length === 0 && <li className="py-4 text-sm text-muted">No free agents match.</li>}
      </ul>
    </Card>
  );
}

const STATUS_STYLE: Record<string, string> = {
  won: "text-brand",
  lost: "text-muted",
  invalid: "text-danger",
  cancelled: "text-muted",
};

export function MyClaims({
  leagueId,
  pending,
  recent,
  names,
}: {
  leagueId: string;
  pending: Claim[];
  recent: Claim[];
  names: Record<number, string>;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const run = (fn: () => Promise<{ error?: string } | null>) =>
    start(async () => {
      setErr(null);
      const r = await fn();
      if (r?.error) setErr(r.error);
      router.refresh();
    });

  if (pending.length === 0 && recent.length === 0) return null;
  return (
    <Card className="mb-5">
      <H2>Your claims</H2>
      {pending.length > 0 && (
        <ol className="mb-3 space-y-2">
          {pending.map((c, i) => (
            <li key={c.id} className="flex items-center gap-2 rounded-md border border-line p-2 text-sm">
              <span className="w-5 text-center font-bold text-muted">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate">
                  <span className="font-semibold text-brand">+</span> {names[c.add_player_id]}
                </div>
                {c.drop_player_id && (
                  <div className="truncate text-xs text-muted">
                    <span className="font-semibold text-danger">−</span> {names[c.drop_player_id]}
                  </div>
                )}
                {c.note && <div className="text-xs text-warn">{c.note}</div>}
              </div>
              <button disabled={busy || i === 0} onClick={() => run(() => moveClaim(leagueId, c.id, -1))} className="px-1.5 text-muted disabled:opacity-30" aria-label="Move up">
                ▲
              </button>
              <button disabled={busy || i === pending.length - 1} onClick={() => run(() => moveClaim(leagueId, c.id, 1))} className="px-1.5 text-muted disabled:opacity-30" aria-label="Move down">
                ▼
              </button>
              <button disabled={busy} onClick={() => run(() => cancelClaim(leagueId, c.id))} className="text-xs font-semibold text-danger">
                Cancel
              </button>
            </li>
          ))}
        </ol>
      )}
      {pending.length > 1 && <p className="mb-3 text-xs text-muted">Your #1 claim is tried first each round.</p>}
      {recent.length > 0 && (
        <>
          <div className="mb-1 text-xs font-semibold uppercase text-muted">Recent results</div>
          <ul className="space-y-1 text-sm">
            {recent.map((c) => (
              <li key={c.id}>
                <span className={`font-semibold capitalize ${STATUS_STYLE[c.status] ?? ""}`}>{c.status}</span>: {names[c.add_player_id]}
                {c.note && c.status !== "won" && <span className="text-xs text-muted"> · {c.note}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {err && <p className="mt-2 text-sm text-danger">{err}</p>}
    </Card>
  );
}
