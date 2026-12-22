"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PosBadge } from "@/components/ui";
import { cancelClaim, moveClaim } from "../../actions";
import type { Claim } from "./claim-results";

export type ClaimPlayer = { name: string; position: string; meta: string };

/** A team's open claims in the order they'll be tried: reorder or cancel. */
export function PendingClaims({
  leagueId,
  claims,
  players,
  runs,
  warnings,
}: {
  leagueId: string;
  claims: Claim[];
  players: Record<number, ClaimPlayer>;
  /** When each claim runs ("Wed 9 AM ET"), by claim id. */
  runs: Record<number, string>;
  warnings: Record<number, string[]>;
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

  const line = (label: string, tone: string, pid: number | null) => {
    const p = pid === null ? null : players[pid];
    return (
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <span className={`w-9 shrink-0 text-xs font-semibold ${tone}`}>{label}</span>
        {pid === null ? (
          <span className="text-muted">Nobody</span>
        ) : (
          <>
            {p && <PosBadge pos={p.position} />}
            <Link href={`/leagues/${leagueId}/players/${pid}`} className="truncate font-semibold hover:underline">
              {p?.name ?? "Unknown player"}
            </Link>
            {p && <span className="shrink-0 text-xs text-muted">{p.meta}</span>}
          </>
        )}
      </div>
    );
  };
  const arrow = "inline-flex size-10 items-center justify-center rounded-md border border-line text-muted hover:bg-ground disabled:opacity-30";

  return (
    <>
      <ol className="space-y-3">
        {claims.map((c, i) => {
          const who = players[c.add_player_id]?.name ?? "this player";
          return (
            <li key={c.id} className="rounded-card border border-line-soft p-3">
              <div className="flex items-start gap-3">
                <span className="numeral w-6 shrink-0 text-center text-2xl leading-none text-muted" aria-label={`Priority ${i + 1}`}>
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1 space-y-1.5">
                  {line("Add", "text-ink", c.add_player_id)}
                  {line("Drop", "text-danger", c.drop_player_id)}
                  {runs[c.id] && <p className="text-xs text-muted">Runs {runs[c.id]}</p>}
                </div>
              </div>
              {[...(c.note ? [c.note] : []), ...(warnings[c.id] ?? [])].map((w) => (
                <p key={w} className="mt-2 rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">
                  {w}
                </p>
              ))}
              <div className="mt-3 flex items-center gap-2">
                {claims.length > 1 && (
                  <>
                    <button disabled={busy || i === 0} onClick={() => run(() => moveClaim(leagueId, c.id, -1))} className={arrow} aria-label={`Move the claim for ${who} up`}>
                      ▲
                    </button>
                    <button disabled={busy || i === claims.length - 1} onClick={() => run(() => moveClaim(leagueId, c.id, 1))} className={arrow} aria-label={`Move the claim for ${who} down`}>
                      ▼
                    </button>
                  </>
                )}
                <button
                  disabled={busy}
                  onClick={() => run(() => cancelClaim(leagueId, c.id))}
                  className="ml-auto min-h-10 rounded-md px-3 text-sm font-semibold text-danger hover:bg-danger-soft disabled:opacity-40"
                  aria-label={`Cancel the claim for ${who}`}
                >
                  Cancel claim
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {err && (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          {err}
        </p>
      )}
    </>
  );
}
