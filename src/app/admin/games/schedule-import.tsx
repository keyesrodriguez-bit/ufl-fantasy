"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { btn, btnGhost, input, label } from "@/components/ui";
import { previewSchedule, saveSchedule, type SchedulePreview } from "../stats-actions";

const EXAMPLE = `Week 1
Colorado Stampede @ Louisville Kings, Fri Mar 26, 8:00 PM
RI @ DC, 3/27, 12pm
# or one per line with the week first:
2, Orlando Storm at St. Louis Battlehawks, 2027-04-03 15:00`;

/** Paste a whole season's schedule (Eastern times), check it, then add every new game at once. */
export function ScheduleImport({ season, teams }: { season: number; teams: string[] }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [data, setData] = useState<SchedulePreview | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [pending, start] = useTransition();

  const check = () =>
    start(async () => {
      setMsg(null);
      setData(await previewSchedule(season, text));
    });
  const save = () =>
    start(async () => {
      const r = await saveSchedule(season, text);
      setMsg(r);
      if (r?.ok) {
        setData(null);
        setText("");
        router.refresh();
      }
    });

  const canSave = !!data && !data.error && data.errors.length === 0 && data.newCount > 0;

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">
        One game per line, away team first (<b>@</b> or <b>at</b>), kickoff in Eastern time. A <b>Week N</b> line sets the week for the
        lines below it, or start a line with the week number. Teams by name, nickname, city or code ({teams.join(", ")}). Extra columns like
        the TV network are ignored. Games already saved are skipped.
      </p>
      <div>
        <label className={label} htmlFor="schedule-paste">
          {season} schedule
        </label>
        <textarea
          id="schedule-paste"
          rows={10}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setData(null);
          }}
          placeholder={EXAMPLE}
          className={`${input} font-mono text-xs`}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnGhost} disabled={pending || !text.trim()} onClick={check}>
          {pending && !data ? "Checking…" : "Check"}
        </button>
        <button type="button" className={btn} disabled={pending || !canSave} onClick={save}>
          {data && data.newCount > 0 ? `Add ${data.newCount} game${data.newCount === 1 ? "" : "s"}` : "Add games"}
        </button>
      </div>

      {msg?.ok && <p className="text-sm font-medium text-brand">{msg.ok}</p>}
      {msg?.error && <p className="text-sm font-medium text-danger">{msg.error}</p>}
      {data?.error && <p className="text-sm font-medium text-danger">{data.error}</p>}

      {data && !data.error && (
        <div className="grid gap-3 text-sm">
          {data.errors.length > 0 && (
            <div>
              <p className="font-semibold text-danger">
                {data.errors.length} line{data.errors.length === 1 ? "" : "s"} to fix (nothing is saved until these are fixed):
              </p>
              <ul className="mt-1 list-disc pl-5 text-danger">
                {data.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          )}
          {data.warnings.length > 0 && (
            <div>
              <p className="font-semibold text-warn">Check these (they don&apos;t block saving):</p>
              <ul className="mt-1 list-disc pl-5 text-warn">
                {data.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
          {data.rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted">
                  <tr>
                    <th className="py-1 pr-3">Line</th>
                    <th className="py-1 pr-3">Wk</th>
                    <th className="py-1 pr-3">Game</th>
                    <th className="py-1 pr-3">Kickoff (ET)</th>
                    <th className="py-1">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.line} className="border-t border-line">
                      <td className="py-1 pr-3 text-muted">{r.line}</td>
                      <td className="py-1 pr-3">{r.week}</td>
                      <td className="py-1 pr-3 font-medium">
                        {r.away} @ {r.home}
                      </td>
                      <td className="py-1 pr-3">{r.kickoff}</td>
                      <td className="py-1">{r.exists ? <span className="text-muted">Already saved</span> : "New"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
