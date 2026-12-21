"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Player, Position } from "@/lib/league";
import { PosBadge, btn, btnGhost, chip, input } from "@/components/ui";
import { CLOCK_CHOICES, clockText } from "@/lib/draft-clock";
import { draftTick, makePick, setAutopick, setDraftClock, setDraftPaused, setDraftQueue, undoLastPick } from "../../actions";

export type Pick = { overall_pick: number; round: number; fantasy_team_id: string; player_id: number | null };
type TeamLite = { id: string; name: string; draft_slot: number; autopick: boolean };
export type DraftPlayer = Player & { draft_rank: number | null };

const POSITIONS: (Position | "ALL")[] = ["ALL", "QB", "RB", "WR", "TE", "K", "DST"];
const POLL_MS = 4000;

export function DraftRoom({
  leagueId,
  status,
  teams,
  picks,
  players,
  myTeamIds,
  ownTeamId,
  isCommish,
  positionMax,
  savedQueue,
  clock,
  paused,
  secondsLeft,
}: {
  leagueId: string;
  status: "in_progress" | "done";
  teams: TeamLite[];
  picks: Pick[];
  /** Best-ranked first. Includes released players, so old picks keep their names. */
  players: DraftPlayer[];
  myTeamIds: string[];
  ownTeamId: string | null;
  isCommish: boolean;
  positionMax: Partial<Record<Position, number>>;
  /** Your team's queue as saved, in order. */
  savedQueue: number[];
  /** Seconds per pick, null = no clock. */
  clock: number | null;
  paused: boolean;
  /** Time left on this pick when the page data was made. */
  secondsLeft: number | null;
}) {
  const router = useRouter();
  const [pos, setPos] = useState<Position | "ALL">("ALL");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [tab, setTab] = useState<"players" | "queue" | "board" | "rosters">("players");
  // The queue is edited here and saved in the background, one save at a time (the latest list wins).
  const [queue, setQueue] = useState(savedQueue);
  const saving = useRef<{ busy: boolean; next: number[] | null }>({ busy: false, next: null });

  // Live updates: every few seconds, let the server make an automatic pick if one is due, then
  // re-fetch the page data. A slow round trip skips a beat instead of piling up.
  const autoInUse = clock !== null || teams.some((t) => t.autopick);
  useEffect(() => {
    if (status !== "in_progress") return;
    let busy = false;
    const t = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        if (autoInUse && !paused) await draftTick(leagueId);
      } catch {
        // offline for a moment: the next beat tries again
      } finally {
        busy = false;
      }
      router.refresh();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [status, router, leagueId, autoInUse, paused]);

  const saveQueue = useCallback(
    async (next: number[]) => {
      setQueue(next);
      if (!ownTeamId) return;
      saving.current.next = next;
      if (saving.current.busy) return;
      saving.current.busy = true;
      try {
        while (saving.current.next) {
          const list = saving.current.next;
          saving.current.next = null;
          const res = await setDraftQueue(ownTeamId, list);
          if (res?.error) setError(res.error);
        }
      } catch {
        setError("Your queue didn't save. Check your connection and change it again.");
      } finally {
        saving.current.busy = false;
      }
    },
    [ownTeamId],
  );

  const playerById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const taken = useMemo(() => new Set(picks.filter((p) => p.player_id).map((p) => p.player_id!)), [picks]);
  const current = picks.find((p) => p.player_id === null) ?? null;
  const onClock = current ? teamById.get(current.fantasy_team_id) : null;
  const canPick = !!current && (myTeamIds.includes(current.fantasy_team_id) || isCommish);
  // "Your" turn = your own team. Commissioner picking for an unclaimed team is shown separately.
  const myTurn = !!current && current.fantasy_team_id === ownTeamId;

  // Roster of the team on the clock (or your own team when it's not your turn).
  const focusTeamId = canPick && current ? current.fantasy_team_id : (ownTeamId ?? myTeamIds[0] ?? teams[0]?.id);
  const rosterOf = (teamId: string) =>
    picks
      .filter((p) => p.fantasy_team_id === teamId && p.player_id)
      .map((p) => playerById.get(p.player_id!))
      .filter(Boolean) as Player[];
  const focusRoster = focusTeamId ? rosterOf(focusTeamId) : [];
  const focusCount = (pos: Position) => focusRoster.filter((p) => p.position === pos).length;
  const atMax = (pos: Position) => positionMax[pos] !== undefined && focusCount(pos) >= positionMax[pos]!;

  const available = players.filter(
    (p) =>
      !taken.has(p.id) &&
      p.status !== "released" &&
      (pos === "ALL" || p.position === pos) &&
      (query === "" || p.full_name.toLowerCase().includes(query.toLowerCase())),
  );

  // Your next pick number (for "picks until you're up").
  const myNext = picks.find((p) => p.player_id === null && myTeamIds.includes(p.fantasy_team_id));
  const picksAway = current && myNext ? myNext.overall_pick - current.overall_pick : null;
  const onDeck = !myTurn && picksAway === 1;

  // Upcoming picks for the draft-order strip (current pick first).
  const upcoming = picks.filter((p) => p.player_id === null).slice(0, 10);

  const queued = queue.filter((id) => !taken.has(id) && playerById.has(id));
  const toggleQueue = (id: number) => saveQueue(queued.includes(id) ? queued.filter((x) => x !== id) : [...queued, id]);
  const moveQueued = (i: number, dir: -1 | 1) => {
    const next = [...queued];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    saveQueue(next);
  };
  const ownTeam = teams.find((t) => t.id === ownTeamId);

  function run(fn: () => Promise<{ error?: string } | null>) {
    setError(null);
    startTransition(async () => {
      const res = await fn();
      if (res?.error) setError(res.error);
      router.refresh();
    });
  }

  function draft(player: Player) {
    if (!current) return;
    const pick = current.overall_pick;
    setError(null);
    startTransition(async () => {
      const res = await makePick(leagueId, player.id, pick);
      if (res?.error) setError(res.error);
      router.refresh();
    });
  }

  function undo() {
    if (!window.confirm("Undo the most recent pick?")) return;
    setError(null);
    startTransition(async () => {
      const res = await undoLastPick(leagueId);
      if (res?.error) setError(res.error);
      router.refresh();
    });
  }

  const recent = picks.filter((p) => p.player_id).slice(-6).reverse();
  const rounds = Math.max(...picks.map((p) => p.round), 0);
  const order = [...teams].sort((a, b) => a.draft_slot - b.draft_slot);

  return (
    <div>
      {/* Status banner */}
      <div
        className={`mb-4 rounded-card p-4 ${
          status === "done" || !current
            ? "border border-line bg-surface"
            : `bg-ink text-white ${myTurn ? "ring-4 ring-win/60" : onDeck ? "ring-4 ring-[#ffcf7a]/60" : ""}`
        }`}
        aria-live="polite"
      >
        {status === "done" || !current ? (
          <div className="font-semibold">Draft complete. Lineups were auto-filled, and you can change them on your team page.</div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 font-display text-[13px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                <span className="size-[7px] rounded-full bg-live motion-safe:animate-pulse" aria-hidden="true" />
                Round {current.round} · Pick {current.overall_pick} of {picks.length}
              </div>
              <div className="font-display text-2xl font-extrabold tracking-[0.01em]">
                {myTurn ? `You're on the clock: ${onClock?.name}` : `On the clock: ${onClock?.name}`}
              </div>
              {onDeck && (
                <div className="text-sm font-semibold text-[#ffcf7a]">You&apos;re on deck. You pick next, so get your pick ready.</div>
              )}
              {!myTurn && !onDeck && picksAway !== null && picksAway > 0 && (
                <div className="text-sm text-ink-muted">
                  You&apos;re up in {picksAway} pick{picksAway === 1 ? "" : "s"}.
                </div>
              )}
              {isCommish && !myTurn && canPick && (
                <div className="text-sm text-ink-muted">As commissioner, you can make this pick for them.</div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {paused ? (
                <span className="font-display text-xl font-extrabold tracking-[0.04em] text-[#ffcf7a]">PAUSED</span>
              ) : (
                secondsLeft !== null && <Countdown key={`${current.overall_pick}:${secondsLeft}`} from={secondsLeft} />
              )}
              {isCommish && (
                <button onClick={undo} disabled={pending || picks.every((p) => !p.player_id)} className={btnGhost}>
                  Undo last pick
                </button>
              )}
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm font-medium text-danger">
            {error}
          </p>
        )}
      </div>

      {/* Autopick for your team; clock and pause for the commissioner */}
      {status === "in_progress" && (ownTeam || isCommish) && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          {ownTeam && (
            <button
              onClick={() => run(() => setAutopick(leagueId, ownTeam.id, !ownTeam.autopick))}
              disabled={pending}
              aria-pressed={ownTeam.autopick}
              className={chip(ownTeam.autopick)}
            >
              Autopick for me: {ownTeam.autopick ? "On" : "Off"}
            </button>
          )}
          {isCommish && (
            <>
              <label className="flex items-center gap-1.5 text-xs font-semibold">
                Clock
                <select
                  value={clock ?? 0}
                  disabled={pending}
                  onChange={(e) => {
                    const v = Number(e.target.value) || null;
                    run(() => setDraftClock(leagueId, v));
                  }}
                  className="min-h-9 rounded-md border border-line bg-surface px-2 text-xs"
                >
                  {CLOCK_CHOICES.map((c) => (
                    <option key={c.seconds} value={c.seconds}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              {(autoInUse || paused) && (
                <button onClick={() => run(() => setDraftPaused(leagueId, !paused))} disabled={pending} className={chip(paused)}>
                  {paused ? "Resume draft" : "Pause draft"}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Draft order: upcoming picks, current first */}
      {status === "in_progress" && upcoming.length > 0 && (
        <div className="mb-4">
          <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3">
            <div className="whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-muted">Draft order</div>
            <div className="hidden text-xs text-muted sm:block">
              Round {current?.round} goes{" "}
              {picks
                .filter((p) => p.round === current?.round)
                .map((p) => teamById.get(p.fantasy_team_id)?.name)
                .join(" → ")}
            </div>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {upcoming.map((p, i) => {
              const mine = p.fantasy_team_id === ownTeamId;
              const label = i === 0 ? "On the clock" : i === 1 ? "On deck" : `Rd ${p.round}`;
              return (
                <div
                  key={p.overall_pick}
                  className={`shrink-0 rounded-md border px-3 py-1.5 text-xs ${
                    i === 0
                      ? "border-brand/50 bg-brand-soft"
                      : i === 1
                        ? "border-warn/40 bg-warn-soft"
                        : "border-line bg-surface"
                  } ${mine ? "ring-2 ring-ink" : ""}`}
                >
                  <div className="text-[10px] font-semibold uppercase text-muted">
                    #{p.overall_pick} · {label}
                  </div>
                  <div className={`font-medium ${mine ? "text-ink" : "text-ink"}`}>
                    {teamById.get(p.fantasy_team_id)?.name}
                    {mine && " (you)"}
                    {teamById.get(p.fantasy_team_id)?.autopick && <span className="ml-1 text-[10px] font-semibold text-muted uppercase">Auto</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Recent picks ticker */}
      {recent.length > 0 && (
        <div className="mb-4 flex gap-2 overflow-x-auto pb-1 text-xs">
          {recent.map((p) => {
            const pl = playerById.get(p.player_id!);
            return (
              <div key={p.overall_pick} className="shrink-0 rounded-md border border-line bg-surface px-2.5 py-1.5">
                <span className="text-muted">#{p.overall_pick}</span>{" "}
                <span className="font-medium">{pl?.full_name}</span>{" "}
                <span className="text-muted">→ {teamById.get(p.fantasy_team_id)?.name}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Tabs (mobile-friendly) */}
      <div className="mb-3 flex gap-1 rounded-md bg-ground p-1 text-sm font-medium">
        {(ownTeamId && status === "in_progress" ? (["players", "queue", "board", "rosters"] as const) : (["players", "board", "rosters"] as const)).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`flex-1 rounded-md px-2 py-1.5 capitalize sm:px-3 ${tab === t ? "bg-surface shadow-sm" : "text-muted"}`}
          >
            {t === "players" ? "Available" : t === "queue" ? `Queue (${queued.length})` : t === "board" ? "Board" : "Rosters"}
          </button>
        ))}
      </div>

      {tab === "players" && (
        <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
          <div className="rounded-card border border-line bg-surface">
            <div className="flex flex-wrap gap-2 border-b border-line-soft p-3">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search players"
                className={`${input} max-w-[200px]`}
              />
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
            <ul className="max-h-[60vh] divide-y divide-line-soft overflow-y-auto">
              {available.map((p) => {
                const blocked = canPick && atMax(p.position);
                return (
                  <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                    <PosBadge pos={p.position} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{p.full_name}</div>
                      <div className="text-xs text-muted">
                        {p.ufl_team?.abbrev ?? "FA"}
                        {p.draft_rank !== null && ` · Rank ${p.draft_rank}`}
                      </div>
                    </div>
                    {ownTeamId && status === "in_progress" && (
                      <button
                        onClick={() => toggleQueue(p.id)}
                        aria-pressed={queued.includes(p.id)}
                        aria-label={queued.includes(p.id) ? `Remove ${p.full_name} from your queue` : `Add ${p.full_name} to your queue`}
                        className={`inline-flex size-9 shrink-0 items-center justify-center rounded-md text-lg leading-none ${queued.includes(p.id) ? "text-brand" : "text-muted hover:bg-ground"}`}
                      >
                        {queued.includes(p.id) ? "★" : "☆"}
                      </button>
                    )}
                    {canPick && status === "in_progress" && (
                      <button
                        onClick={() => draft(p)}
                        disabled={pending || blocked}
                        title={blocked ? `Already at the max of ${positionMax[p.position]} ${p.position}` : undefined}
                        className={`${btn} px-3 py-1.5 text-xs`}
                      >
                        {blocked ? `Max ${p.position}` : "Draft"}
                      </button>
                    )}
                  </li>
                );
              })}
              {available.length === 0 && <li className="p-4 text-sm text-muted">No players match.</li>}
            </ul>
          </div>

          {focusTeamId && (
            <RosterCard
              title={canPick && !myTurn ? `${teamById.get(focusTeamId)?.name} (picking for)` : teamById.get(focusTeamId)?.name ?? ""}
              roster={focusRoster}
              positionMax={positionMax}
            />
          )}
        </div>
      )}

      {tab === "queue" && (
        <div className="rounded-card border border-line bg-surface">
          <p className="border-b border-line-soft p-3 text-sm text-muted">
            Only you can see this. If your time runs out or autopick is on, you get the first player here who fits your roster, then the
            best-ranked player.
          </p>
          <ol className="divide-y divide-line-soft">
            {queued.map((id, i) => {
              const p = playerById.get(id)!;
              return (
                <li key={id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <span className="numeral w-5 text-center text-muted">{i + 1}</span>
                  <PosBadge pos={p.position} />
                  <span className="min-w-0 flex-1 truncate font-medium">{p.full_name}</span>
                  {myTurn && (
                    <button onClick={() => draft(p)} disabled={pending || atMax(p.position)} className={`${btn} px-3 py-1.5 text-xs`}>
                      {atMax(p.position) ? `Max ${p.position}` : "Draft"}
                    </button>
                  )}
                  <button onClick={() => moveQueued(i, -1)} disabled={i === 0} aria-label={`Move ${p.full_name} up`} className="size-9 text-muted disabled:opacity-30">
                    ▲
                  </button>
                  <button onClick={() => moveQueued(i, 1)} disabled={i === queued.length - 1} aria-label={`Move ${p.full_name} down`} className="size-9 text-muted disabled:opacity-30">
                    ▼
                  </button>
                  <button onClick={() => toggleQueue(id)} aria-label={`Remove ${p.full_name}`} className="size-9 text-danger">
                    ✕
                  </button>
                </li>
              );
            })}
          </ol>
          {queued.length === 0 && <p className="p-4 text-sm text-muted">Nobody yet. Tap ☆ next to a player under Available.</p>}
        </div>
      )}

      {tab === "board" && (
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full min-w-[640px] text-xs">
            <thead>
              <tr className="bg-ground">
                <th className="w-10 p-2 text-left text-muted">Rd</th>
                {order.map((t) => (
                  <th key={t.id} className="p-2 text-left font-semibold">
                    {t.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: rounds }, (_, i) => i + 1).map((r) => (
                <tr key={r} className="border-t border-line-soft">
                  <td className="p-2 text-muted">{r}</td>
                  {order.map((t) => {
                    const pk = picks.find((p) => p.round === r && p.fantasy_team_id === t.id);
                    const pl = pk?.player_id ? playerById.get(pk.player_id) : null;
                    const isCurrent = current && pk?.overall_pick === current.overall_pick;
                    return (
                      <td key={t.id} className={`p-2 align-top ${isCurrent ? "bg-brand-soft ring-1 ring-brand/50 ring-inset" : ""}`}>
                        {pl ? (
                          <div className="flex items-center gap-1.5">
                            <PosBadge pos={pl.position} />
                            <span className="truncate">{pl.full_name}</span>
                          </div>
                        ) : (
                          <span className="text-muted">{isCurrent ? "on the clock" : `#${pk?.overall_pick}`}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "rosters" && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {order.map((t) => (
            <div key={t.id}>
              <RosterCard title={t.name} roster={rosterOf(t.id)} positionMax={positionMax} />
              {isCommish && status === "in_progress" && t.id !== ownTeamId && (
                <button
                  onClick={() => run(() => setAutopick(leagueId, t.id, !t.autopick))}
                  disabled={pending}
                  aria-pressed={t.autopick}
                  className={`mt-1.5 ${chip(t.autopick)}`}
                >
                  Autopick: {t.autopick ? "On" : "Off"}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Counts down from the server's number. Remounted (by key) whenever fresh data arrives. */
function Countdown({ from }: { from: number }) {
  const [left, setLeft] = useState(from);
  useEffect(() => {
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <span role="timer" aria-live="off" className={`numeral text-3xl font-extrabold ${left <= 10 ? "text-win" : "text-white"}`}>
      {left === 0 ? "Autopicking…" : clockText(left)}
    </span>
  );
}

const NEEDS: { pos: Position; label: string; min: number }[] = [
  { pos: "QB", label: "QB", min: 1 },
  { pos: "RB", label: "RB", min: 1 },
  { pos: "WR", label: "WR", min: 2 },
  { pos: "TE", label: "TE", min: 1 },
  { pos: "K", label: "K", min: 1 },
  { pos: "DST", label: "DST", min: 1 },
];

function RosterCard({
  title,
  roster,
  positionMax,
}: {
  title: string;
  roster: Player[];
  positionMax: Partial<Record<Position, number>>;
}) {
  const count = (p: Position) => roster.filter((r) => r.position === p).length;
  const missing = NEEDS.filter((n) => count(n.pos) < n.min).map((n) => `${n.min - count(n.pos)} ${n.label}`);
  return (
    <div className="rounded-card border border-line bg-surface p-3">
      <div className="mb-2 flex items-baseline justify-between">
        <div className="truncate font-semibold">{title}</div>
        <div className="text-xs text-muted">{roster.length}/12</div>
      </div>
      {missing.length > 0 && <div className="mb-1 text-xs text-warn">Still needs: {missing.join(", ")}</div>}
      <div className="mb-2 text-[11px] text-muted">
        {(["QB", "RB", "WR", "TE", "K", "DST"] as Position[])
          .map((p) => `${p} ${count(p)}/${positionMax[p] ?? "–"}`)
          .join(" · ")}
      </div>
      <ul className="space-y-1">
        {roster.map((p) => (
          <li key={p.id} className="flex items-center gap-2 text-sm">
            <PosBadge pos={p.position} />
            <span className="truncate">{p.full_name}</span>
          </li>
        ))}
        {roster.length === 0 && <li className="text-xs text-muted">No picks yet.</li>}
      </ul>
    </div>
  );
}
