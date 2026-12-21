"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/components/action-form";
import { Card, H2, PosBadge, btn, btnGhost, input, label } from "@/components/ui";
import type { GameLineRow } from "@/lib/draft-ranks";
import { lastSeasonWeek, previewRoster, saveRanking, saveRoster, suggestRanking, updatePlayer, type RosterPreview } from "./actions";

type TeamLite = { id: number; season: number; name: string; abbrev: string };
type PlayerLite = { id: number; season: number; name: string; position: string; teamId: number | null; released: boolean };

/** Admin → Players: paste rosters, edit one player, set the draft ranking. One season at a time. */
export function RosterTools({ seasons, teams, players }: { seasons: number[]; teams: TeamLite[]; players: PlayerLite[] }) {
  const [season, setSeason] = useState(seasons[seasons.length - 1] ?? 2027);
  const pool = players.filter((p) => p.season === season);
  const seasonTeams = teams.filter((t) => t.season === season);
  return (
    <>
      {seasons.length > 1 && (
        <div className="mb-4 w-40">
          <label className={label} htmlFor="tools-season">
            Season to edit
          </label>
          <select id="tools-season" value={season} onChange={(e) => setSeason(Number(e.target.value))} className={input}>
            {seasons.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      )}
      <RosterPaste key={`paste-${season}`} season={season} />
      <EditPlayer key={`edit-${season}`} teams={seasonTeams} players={pool} />
      <DraftRanking key={`rank-${season}`} season={season} />
    </>
  );
}

function Message({ msg }: { msg: ActionResult }) {
  if (msg?.error) return <p role="alert" className="text-sm font-medium text-danger">{msg.error}</p>;
  if (msg?.ok) return <p className="text-sm font-medium text-brand">{msg.ok}</p>;
  return null;
}

function Names({ title, items, tone = "" }: { title: string; items: string[]; tone?: string }) {
  if (!items.length) return null;
  return (
    <details open={items.length <= 12} className="text-sm">
      <summary className={`cursor-pointer font-semibold ${tone}`}>
        {title} ({items.length})
      </summary>
      <ul className="mt-1 max-h-60 list-disc overflow-y-auto pl-5 text-xs">
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </details>
  );
}

function RosterPaste({ season }: { season: number }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [data, setData] = useState<RosterPreview | null>(null);
  const [release, setRelease] = useState(false);
  const [msg, setMsg] = useState<ActionResult>(null);
  const [pending, start] = useTransition();
  const changes = data ? data.add.length + data.update.length + (release ? data.release.length : 0) : 0;
  return (
    <Card className="mb-5">
      <H2>Paste {season} rosters</H2>
      <div className="grid gap-3">
        <p className="text-sm text-muted">
          One player per line: <code className="rounded bg-ground px-1">Full Name, POS, TEAM</code>. POS is QB, RB, WR, TE or K (DSTs are
          automatic). Paste again whenever rosters change: players already saved are updated, never doubled. Check shows every change first.
        </p>
        <textarea
          aria-label={`${season} rosters`}
          rows={8}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setData(null);
            setMsg(null);
          }}
          className={`${input} font-mono`}
          placeholder={"Jane Doe, QB, ORL\nJohn Smith, WR, STL"}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={btnGhost}
            disabled={pending || !text.trim()}
            onClick={() =>
              start(async () => {
                setMsg(null);
                setRelease(false);
                setData(await previewRoster(season, text));
              })
            }
          >
            {pending && !data ? "Checking…" : "Check"}
          </button>
          <button
            type="button"
            className={btn}
            disabled={pending || !data || !!data.error || data.problems.length > 0 || changes === 0}
            onClick={() =>
              start(async () => {
                const r = await saveRoster(season, text, release);
                setMsg(r);
                setData(null);
                if (r?.ok) {
                  setText("");
                  router.refresh();
                }
              })
            }
          >
            {changes ? `Apply ${changes} change${changes === 1 ? "" : "s"}` : "Apply"}
          </button>
        </div>
        <Message msg={data?.error ? { error: data.error } : msg} />
        {data && !data.error && (
          <div className="grid gap-2">
            <Names title="Fix these first" items={data.problems} tone="text-danger" />
            <Names title="New players" items={data.add} />
            <Names title="Moved or brought back" items={data.update} />
            {data.release.length > 0 && (
              <div className="rounded-md border border-warn/40 bg-warn-soft p-3">
                <label className="flex items-start gap-2 text-sm font-semibold">
                  <input type="checkbox" checked={release} onChange={(e) => setRelease(e.target.checked)} className="mt-0.5 size-4" />
                  Also mark {data.release.length} player{data.release.length === 1 ? "" : "s"} released
                </label>
                <p className="my-1 text-xs text-muted">
                  They&apos;re saved on a team you pasted but aren&apos;t in your list. Only tick this if you pasted those teams&apos; full rosters.
                </p>
                <Names title="Not in your list" items={data.release} />
              </div>
            )}
            <p className="text-xs text-muted">{data.same} already saved, no change.</p>
          </div>
        )}
      </div>
    </Card>
  );
}

function EditPlayer({ teams, players }: { teams: TeamLite[]; players: PlayerLite[] }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<ActionResult>(null);
  const [pending, start] = useTransition();
  const hits = q.trim().length < 2 ? [] : players.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 10);
  const save = (p: PlayerLite, teamId: number, released: boolean) =>
    start(async () => {
      const r = await updatePlayer(p.id, teamId, released);
      setMsg(r?.ok ? { ok: `${p.name}: saved.` } : r);
      router.refresh();
    });
  return (
    <Card className="mb-5">
      <H2>Edit one player</H2>
      <p className="mb-3 text-sm text-muted">
        Move a player to another UFL team, or mark him released. A released player can&apos;t be drafted or claimed; a fantasy team that has him
        keeps him until they drop him.
      </p>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-label="Search players" className={`${input} max-w-xs`} />
      <ul className="mt-2 divide-y divide-line-soft">
        {hits.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
            <PosBadge pos={p.position} />
            <span className={`min-w-0 flex-1 truncate font-semibold ${p.released ? "text-muted line-through" : ""}`}>{p.name}</span>
            <select
              aria-label={`${p.name}'s team`}
              value={p.teamId ?? ""}
              disabled={pending}
              onChange={(e) => save(p, Number(e.target.value), false)}
              className="rounded-md border border-line bg-surface px-2 py-2 text-sm"
            >
              {p.teamId === null && <option value="">No team</option>}
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.abbrev}
                </option>
              ))}
            </select>
            <button type="button" disabled={pending || p.teamId === null} onClick={() => save(p, p.teamId!, !p.released)} className={`${btnGhost} min-h-9 px-3 py-1.5 text-xs`}>
              {p.released ? "Bring back" : "Release"}
            </button>
          </li>
        ))}
      </ul>
      {q.trim().length >= 2 && hits.length === 0 && <p className="mt-2 text-sm text-muted">No players match.</p>}
      <div className="mt-2">
        <Message msg={msg} />
      </div>
    </Card>
  );
}

function DraftRanking({ season }: { season: number }) {
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [msg, setMsg] = useState<ActionResult>(null);
  const [pending, start] = useTransition();

  const build = () =>
    start(async () => {
      setMsg(null);
      const rows: GameLineRow[] = [];
      const failed: string[] = [];
      for (let w = 1; w <= 10; w++) {
        setNote(`Reading ${season - 1} week ${w} of 10… This takes about 2 minutes.`);
        if (w > 1) await new Promise((r) => setTimeout(r, 2000));
        const r = await lastSeasonWeek(season - 1, w);
        rows.push(...r.rows);
        if (r.error || !r.rows.length) failed.push(String(w));
      }
      const s = await suggestRanking(season, rows);
      if (s.error) {
        setNote(null);
        setMsg({ error: s.error });
        return;
      }
      if (s.text) setText(s.text);
      setNote(
        `${s.ranked} players ranked from ${season - 1} stats; ${s.unranked} had none and stay unranked at the bottom.${
          failed.length ? ` Box scores were missing for week${failed.length > 1 ? "s" : ""} ${failed.join(", ")}.` : ""
        } Move lines around, then save.`,
      );
    });

  return (
    <Card>
      <H2>{season} draft ranking</H2>
      <div className="grid gap-3">
        <p className="text-sm text-muted">
          Sets the order of the draft room&apos;s player list, and who autopick takes when a team has no queue. Best player first, one per line.
          Do this after rosters are in.
        </p>
        <div>
          <button type="button" onClick={build} disabled={pending} className={btnGhost}>
            Build from {season - 1} stats
          </button>
        </div>
        {note && <p className="text-sm text-muted" aria-live="polite">{note}</p>}
        <textarea
          aria-label={`${season} draft ranking`}
          rows={12}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className={`${input} font-mono text-xs`}
          placeholder={"John Smith, RB, STL\nJane Doe, QB, ORL"}
        />
        <div>
          <button type="button" onClick={() => start(async () => setMsg(await saveRanking(season, text)))} disabled={pending || !text.trim()} className={btn}>
            Save ranking
          </button>
        </div>
        <Message msg={msg} />
      </div>
    </Card>
  );
}
