"use client";

import { useEffect, useRef, useState } from "react";
import { btnGhost, btnSmall } from "@/components/ui";

/**
 * "Share recap" for a finalized week. On phones this opens the share sheet with the PNG
 * (Messages, Instagram story, group chats); elsewhere it downloads the image.
 * The image is fetched ahead of time: iPhones only allow sharing right after a tap.
 */
export function ShareRecapButton({ leagueId, week, leagueName }: { leagueId: string; week: number; leagueName: string }) {
  const href = `/leagues/${leagueId}/recap/${week}`;
  const fileName = `${leagueName.replace(/[^A-Za-z0-9 ]+/g, "").trim().replace(/\s+/g, "-") || "ufl-fantasy"}-week-${week}-recap.png`;
  const blob = useRef<Promise<Blob> | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");

  const load = () =>
    (blob.current ??= fetch(href).then((r) => {
      if (!r.ok) throw new Error(`Recap failed (${r.status})`);
      return r.blob();
    }));

  useEffect(() => {
    blob.current = null; // new week: fetch that week's card
    const t = setTimeout(() => load().catch(() => {}), 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [href]);

  async function share() {
    setState("busy");
    try {
      const file = new File([await load()], fileName, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: `${leagueName} · Week ${week} recap` });
        } catch (e) {
          if ((e as DOMException).name === "AbortError") return; // closed the share sheet
          window.open(href, "_blank"); // share not allowed: show the image to long-press save
        }
      } else {
        const url = URL.createObjectURL(file);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
      setState("idle");
    } catch {
      blob.current = null;
      setState("error");
    } finally {
      setState((s) => (s === "busy" ? "idle" : s));
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={share} disabled={state === "busy"} className={`${btnGhost} ${btnSmall}`}>
        <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M10 13V3m0 0L6.5 6.5M10 3l3.5 3.5M4 11v5a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {state === "busy" ? "Making image…" : `Share week ${week} recap`}
      </button>
      <a href={href} target="_blank" rel="noopener" className="text-xs font-semibold text-brand hover:underline">
        View
      </a>
      {state === "error" && (
        <span role="alert" className="text-xs text-danger">
          Couldn&apos;t make the image. Try again.
        </span>
      )}
    </div>
  );
}
