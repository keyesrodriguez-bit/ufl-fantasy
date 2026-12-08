"use client";

import { useMemo, useState } from "react";
import { extract, matchName, normName, parseBoxScore, teamsIn, type Section, type StatLine } from "@/lib/boxscore";
import { FIELDS_BY_POS, STAT_LABEL, type StatField } from "@/lib/stats";
import { PosBadge, btn, btnGhost, chip } from "@/components/ui";

// Fields a box score never has: left alone when filling.
const KEEP: StatField[] = ["conv_2pt", "conv_3pt", "safeties", "blocked_kicks", "points_allowed"];

type SheetPlayer = { id: number; full_name: string; position: string };

/**
 * Paste a box score → preview what was read and who it matched → fill this team's
 * stat sheet. Nothing is saved until the admin clicks "Save stats" on the sheet.
 */
export function BoxScoreImport({ sheet, teamName, abbrev }: { sheet: SheetPlayer[]; teamName: string; abbrev: string }) {
  const [text, setText] = useState("");
  const [secs, setSecs] = useState<Section[] | null>(null);
  const [side, setSide] = useState<string | null>(null);
  const [map, setMap] = useState<Record<string, number | "">>({});
  const [msg, setMsg] = useState<string | null>(null);

  const teams = secs ? teamsIn(secs) : [];
  const dstPlayer = sheet.find((p) => p.position === "DST");

  const result = useMemo(() => {
    if (!secs || !side) return null;
    const mine = secs.filter((s) => s.team === side);
    const opp = secs.filter((s) => s.team !== side);
    return extract(mine, opp);
  }, [secs, side]);

  function read() {
    setMsg(null);
    const parsed = parseBoxScore(text);
    if (parsed.length === 0) {
      setSecs(null);
      setMsg("Couldn't find any box-score sections. Copy the whole box score (it should include lines like \"Columbus Passing\").");
      return;
    }
    setSecs(parsed);
    // Pick the side that matches this UFL team ("St. Louis" in "St. Louis Battlehawks", or the abbreviation).
    const ts = teamsIn(parsed);
    const words = normName(teamName).split(" ");
    const guess =
      ts.find((t) => normName(teamName).includes(normName(t)) || normName(t).includes(normName(teamName))) ??
      ts.find((t) => normName(t).split(" ").some((w) => w.length > 2 && words.includes(w))) ??
      ts.find((t) => t.toUpperCase() === abbrev.toUpperCase()) ??
      null;
    choose(guess, parsed);
  }

  function choose(t: string | null, all = secs) {
    setSide(t);
    setMsg(null);
    if (!t || !all) return;
    const mine = all.filter((s) => s.team === t);
    // Only names with fantasy-scoring stats (tacklers only count toward the team defense).
    const lines = extract(mine, all.filter((s) => s.team !== t)).players;
    const names = Object.keys(lines).filter((n) => Object.values(lines[n]).some((v) => v));
    setMap(Object.fromEntries(names.map((n) => [n, matchName(n, sheet) ?? ""])));
  }

  function fill() {
    if (!result) return;
    const form = document.querySelector<HTMLInputElement>("input[name=player_ids]")?.closest("form");
    if (!form) return setMsg("Couldn't find the stat sheet on this page.");
    const set = (pid: number, line: StatLine, pos: string) => {
      for (const f of FIELDS_BY_POS[pos] ?? []) {
        if (KEEP.includes(f)) continue;
        const el = form.querySelector<HTMLInputElement>(`input[name="${pid}.${f}"]`);
        if (el) el.value = line[f] ? String(line[f]) : "";
      }
    };
    // Several box-score rows can point at one player (e.g. a name typo you mapped by hand): add them up.
    const merged: Record<number, StatLine> = {};
    for (const [name, pid] of Object.entries(map)) {
      if (pid === "") continue;
      const line = result.players[name] ?? {};
      const m = (merged[pid] ??= {});
      for (const [k, v] of Object.entries(line)) m[k] = (m[k] ?? 0) + (v ?? 0);
    }
    for (const [pid, line] of Object.entries(merged)) {
      const p = sheet.find((x) => x.id === Number(pid));
      if (p) set(p.id, line, p.position);
    }
    if (dstPlayer) set(dstPlayer.id, result.dst, "DST");
    const n = Object.keys(merged).length;
    setMsg(`Filled ${n} player${n === 1 ? "" : "s"}${dstPlayer ? " and the defense" : ""}. Review the sheet below, then click Save stats.`);
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const describe = (line: StatLine | undefined) =>
    Object.entries(line ?? {})
      .filter(([, v]) => v)
      .map(([k, v]) => `${v} ${STAT_LABEL[k as StatField] ?? k}`)
      .join(", ") || "nothing that scores";

  const unmatched = Object.values(map).filter((v) => v === "").length;

  return (
    <details className="group mb-5 rounded-card border border-line bg-surface shadow-card" open={!!secs}>
      <summary className="no-marker flex min-h-12 cursor-pointer items-center justify-between px-4 sm:px-5">
        <span className="font-display text-[15px] font-bold uppercase tracking-[0.08em] text-muted">Paste a box score</span>
        <span className="text-xs text-muted group-open:hidden">Fill {abbrev}&apos;s sheet from a copied box score</span>
      </summary>
      <div className="space-y-3 px-4 pb-4 sm:px-5 sm:pb-5">
        <p className="text-sm text-muted">
          On the game&apos;s box score page (ESPN works), select the whole box score, copy, and paste it here. Both teams
          are fine: pick {abbrev} below. Nothing saves until you click <span className="font-semibold text-ink">Save stats</span>.
        </p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={6}
          aria-label="Box score text"
          placeholder={"Columbus Passing\nJordan Ta'amu\n#7\nTEAM\nC/ATT\tYDS\tAVG\tTD\tINT\n…"}
          className="w-full rounded-md border border-line bg-surface p-3 font-mono text-xs"
        />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={read} disabled={!text.trim()} className={btn}>
            Read box score
          </button>
          {secs && (
            <button type="button" onClick={() => { setText(""); setSecs(null); setSide(null); setMap({}); setMsg(null); }} className={btnGhost}>
              Clear
            </button>
          )}
        </div>

        {teams.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 text-sm">
            <span className="mr-1 text-muted">Team in this box score:</span>
            {teams.map((t) => (
              <button key={t} type="button" onClick={() => choose(t)} className={chip(t === side)} aria-pressed={t === side}>
                {t}
              </button>
            ))}
          </div>
        )}

        {result && side && (
          <>
            <div className="overflow-hidden rounded-md border border-line">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-ground text-left text-xs text-muted">
                    <th scope="col" className="px-3 py-1.5 font-medium">In box score</th>
                    <th scope="col" className="px-3 py-1.5 font-medium">Your player</th>
                    <th scope="col" className="hidden px-3 py-1.5 font-medium sm:table-cell">What it fills</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.keys(map).map((name) => (
                    <tr key={name} className={`border-t border-line-soft ${map[name] === "" ? "bg-warn-soft" : ""}`}>
                      <td className="px-3 py-1.5">
                        <div className="font-medium">{name}</div>
                        <div className="text-xs text-muted sm:hidden">{describe(result.players[name])}</div>
                      </td>
                      <td className="px-3 py-1.5">
                        <select
                          value={map[name]}
                          onChange={(e) => setMap({ ...map, [name]: e.target.value === "" ? "" : Number(e.target.value) })}
                          aria-label={`Match ${name}`}
                          className="w-full max-w-[14rem] rounded-md border border-line bg-surface px-2 py-1.5 text-sm"
                        >
                          <option value="">Skip (not on this sheet)</option>
                          {sheet
                            .filter((p) => p.position !== "DST")
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.full_name} ({p.position})
                              </option>
                            ))}
                        </select>
                      </td>
                      <td className="hidden px-3 py-1.5 text-xs text-muted sm:table-cell">{describe(result.players[name])}</td>
                    </tr>
                  ))}
                  {dstPlayer && (
                    <tr className="border-t border-line-soft">
                      <td className="px-3 py-1.5 font-medium">Team defense</td>
                      <td className="px-3 py-1.5">
                        <span className="inline-flex items-center gap-2">
                          <PosBadge pos="DST" /> {dstPlayer.full_name}
                        </span>
                      </td>
                      <td className="hidden px-3 py-1.5 text-xs text-muted sm:table-cell">
                        {describe(result.dst)} (points allowed stays from the game score)
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {unmatched > 0 && (
              <p className="text-sm text-warn">
                {unmatched} name{unmatched === 1 ? "" : "s"} didn&apos;t match anyone on this sheet. Pick the player, or leave
                as Skip if he isn&apos;t in the player pool.
              </p>
            )}
            <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
              {result.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            <button type="button" onClick={fill} className={btn}>
              Fill {abbrev}&apos;s sheet
            </button>
          </>
        )}
        {msg && (
          <p role="status" className="text-sm font-medium text-ink">
            {msg}
          </p>
        )}
      </div>
    </details>
  );
}
