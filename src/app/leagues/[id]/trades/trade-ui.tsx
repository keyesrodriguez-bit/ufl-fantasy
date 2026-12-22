"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PosBadge, btn, btnGhost, chip, input } from "@/components/ui";
import { cancelTrade, proposeTrade, respondTrade, setTradeBlock, vetoTrade } from "../../actions";

export type TPlayer = { id: number; name: string; position: string; abbrev: string; ppg: number | null; rank: string | null; onBlock: boolean };
export type TTeam = { id: string; name: string; players: TPlayer[] };

const ORDER: Record<string, number> = { QB: 0, RB: 1, WR: 2, TE: 3, K: 4, DST: 5 };
const sortPlayers = (ps: TPlayer[]) => [...ps].sort((a, b) => ORDER[a.position] - ORDER[b.position] || (b.ppg ?? -1) - (a.ppg ?? -1));
const meta = (p: TPlayer) => [p.abbrev, p.rank, p.ppg !== null ? `${p.ppg.toFixed(1)}/g` : null].filter(Boolean).join(" · ");

function Msg({ msg }: { msg: { error?: string; ok?: string } | null }) {
  if (!msg) return null;
  return msg.error ? (
    <p role="alert" className="text-sm font-medium text-danger">
      {msg.error}
    </p>
  ) : (
    <p className="text-sm font-medium text-brand">{msg.ok}</p>
  );
}

/** Accept / Reject / Withdraw / Veto buttons on an offer. */
export function OfferActions({ leagueId, offerId, mode }: { leagueId: string; offerId: number; mode: "incoming" | "outgoing" | "commish" }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  const run = (fn: () => Promise<{ error?: string; ok?: string } | null>, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setMsg(null);
    start(async () => {
      const res = await fn();
      setMsg(res);
      router.refresh();
    });
  };
  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap gap-2">
        {mode === "incoming" && (
          <>
            <button className={btn} disabled={pending} onClick={() => run(() => respondTrade(leagueId, offerId, true), "Accept this trade? It happens right away.")}>
              {pending ? "Working…" : "Accept"}
            </button>
            <button className={btnGhost} disabled={pending} onClick={() => run(() => respondTrade(leagueId, offerId, false))}>
              Reject
            </button>
          </>
        )}
        {mode === "outgoing" && (
          <button className={btnGhost} disabled={pending} onClick={() => run(() => cancelTrade(leagueId, offerId))}>
            Withdraw offer
          </button>
        )}
        {mode === "commish" && (
          <button className={btnGhost} disabled={pending} onClick={() => run(() => vetoTrade(leagueId, offerId), "Veto this offer? Neither team can accept it after that.")}>
            Veto (commissioner)
          </button>
        )}
      </div>
      <Msg msg={msg} />
    </div>
  );
}

function PickList({ title, players, picked, toggle }: { title: string; players: TPlayer[]; picked: Set<number>; toggle: (id: number) => void }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-semibold">{title}</legend>
      <ul className="max-h-80 space-y-1 overflow-y-auto">
        {sortPlayers(players).map((p) => {
          const on = picked.has(p.id);
          return (
            <li key={p.id}>
              <label className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border px-2.5 py-1.5 ${on ? "border-brand/50 bg-brand-soft" : "border-line bg-surface hover:bg-ground"}`}>
                <input type="checkbox" checked={on} onChange={() => toggle(p.id)} className="size-4 accent-[var(--color-brand)]" />
                <PosBadge pos={p.position} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{p.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {meta(p)}
                    {p.onBlock && <span className="font-semibold text-brand"> · On the block</span>}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
        {players.length === 0 && <li className="text-sm text-muted">No players.</li>}
      </ul>
    </fieldset>
  );
}

/** Build and send an offer: pick a partner, tick players on both sides, add a note. */
export function TradeBuilder({ leagueId, myTeams, otherTeams, initialFrom, initialTo, initialGet = [] }: {
  leagueId: string;
  myTeams: TTeam[];
  otherTeams: TTeam[];
  initialFrom?: string;
  initialTo?: string;
  initialGet?: number[];
}) {
  const router = useRouter();
  const [from, setFrom] = useState(initialFrom ?? myTeams[0]?.id ?? "");
  const partners = otherTeams.filter((t) => t.id !== from);
  const [to, setTo] = useState(initialTo && initialTo !== from ? initialTo : (partners[0]?.id ?? ""));
  const [give, setGive] = useState<Set<number>>(new Set());
  const [get, setGet] = useState<Set<number>>(new Set(initialGet));
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  const [pending, start] = useTransition();
  const mine = myTeams.find((t) => t.id === from);
  const theirs = partners.find((t) => t.id === to);
  const flip = (set: Set<number>, id: number) => {
    const n = new Set(set);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  };
  const send = () => {
    setMsg(null);
    start(async () => {
      const res = await proposeTrade(leagueId, from, to, [...give], [...get], note);
      if (res?.error) {
        setMsg(res);
        router.refresh();
        return;
      }
      setGive(new Set());
      setGet(new Set());
      setNote("");
      router.push(`/leagues/${leagueId}/moves?team=${from}&sent=trade`);
    });
  };
  if (!mine) return <p className="text-sm text-muted">You don&apos;t have a team in this league.</p>;
  return (
    <div className="space-y-4">
      {myTeams.length > 1 && (
        <div className="flex flex-wrap items-center gap-1 text-sm">
          <span className="mr-1 text-muted">Trade as:</span>
          {myTeams.map((t) => (
            <button
              key={t.id}
              className={chip(t.id === from)}
              onClick={() => {
                setFrom(t.id);
                setGive(new Set());
                if (t.id === to) setTo(otherTeams.find((x) => x.id !== t.id)?.id ?? "");
              }}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}
      <div>
        <label htmlFor="trade-with" className="mb-1 block text-sm font-medium">
          Trade with
        </label>
        <select
          id="trade-with"
          value={to}
          onChange={(e) => {
            setTo(e.target.value);
            setGet(new Set());
          }}
          className={`${input} max-w-xs`}
        >
          {partners.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <PickList title={`You send (${give.size})`} players={mine.players} picked={give} toggle={(id) => setGive((s) => flip(s, id))} />
        {theirs && <PickList title={`You get (${get.size})`} players={theirs.players} picked={get} toggle={(id) => setGet((s) => flip(s, id))} />}
      </div>
      <div>
        <label htmlFor="trade-note" className="mb-1 block text-sm font-medium">
          Note <span className="font-normal text-muted">(optional)</span>
        </label>
        <input id="trade-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={280} placeholder="Why it works for both of you" className={input} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className={btn} disabled={pending || give.size + get.size === 0 || !theirs} onClick={send}>
          {pending ? "Sending…" : "Send offer"}
        </button>
        <span className="text-xs text-muted">Roster limits are checked now and again when they accept.</span>
      </div>
      <Msg msg={msg} />
    </div>
  );
}

/** Flag your own players as available. */
export function BlockToggles({ leagueId, team }: { leagueId: string; team: TTeam }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const toggle = (p: TPlayer) => {
    setErr(null);
    start(async () => {
      const res = await setTradeBlock(leagueId, team.id, p.id, !p.onBlock);
      if (res?.error) setErr(res.error);
      router.refresh();
    });
  };
  return (
    <div>
      <ul className="flex flex-wrap gap-1.5">
        {sortPlayers(team.players).map((p) => (
          <li key={p.id}>
            <button
              onClick={() => toggle(p)}
              disabled={pending}
              aria-pressed={p.onBlock}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold ${p.onBlock ? "border-brand bg-brand text-white" : "border-line bg-surface text-ink hover:bg-ground"}`}
            >
              <span className="opacity-70">{p.position}</span>
              {p.name}
            </button>
          </li>
        ))}
      </ul>
      {err && <p role="alert" className="mt-2 text-sm font-medium text-danger">{err}</p>}
      <p className="mt-2 text-xs text-muted">Tap a player to put him on (or take him off) the block. Traded players come off automatically.</p>
    </div>
  );
}

export function ProposeLink({ leagueId, to, get, children }: { leagueId: string; to: string; get?: number; children: React.ReactNode }) {
  return (
    <Link href={`/leagues/${leagueId}/trades?to=${to}${get ? `&get=${get}` : ""}#propose`} className="text-xs font-semibold text-brand hover:underline">
      {children}
    </Link>
  );
}
