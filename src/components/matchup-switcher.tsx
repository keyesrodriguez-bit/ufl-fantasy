"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, type ReactNode } from "react";

export type MatchupChip = { id: string; label: string; mine: boolean };

/**
 * Steps through every matchup of the week: arrows, one chip per game, and swipe left/right
 * on the focused game (phones). Each game has its own URL (?week=&m=), so the back button works.
 */
export function MatchupSwitcher({
  chips,
  activeId,
  hrefFor,
  children,
}: {
  chips: MatchupChip[];
  activeId: string;
  hrefFor: Record<string, string>;
  children: ReactNode;
}) {
  const router = useRouter();
  const start = useRef<{ x: number; y: number } | null>(null);
  const i = Math.max(0, chips.findIndex((c) => c.id === activeId));
  const prev = chips[(i - 1 + chips.length) % chips.length];
  const next = chips[(i + 1) % chips.length];
  const go = (c: MatchupChip) => router.push(hrefFor[c.id], { scroll: false });
  const many = chips.length > 1;
  const arrow = "inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-ink hover:bg-ground";

  return (
    <div>
      {many && (
        <div className="mb-3">
          <div className="flex items-center justify-between gap-2">
            <Link href={hrefFor[prev.id]} scroll={false} aria-label="Previous matchup" className={arrow}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </Link>
            <div className="text-center">
              <div className="font-display text-sm font-bold uppercase tracking-[0.08em]">
                Matchup {i + 1} of {chips.length}
              </div>
              <div className="text-[11px] text-muted">Swipe or tap the arrows to see every game</div>
            </div>
            <Link href={hrefFor[next.id]} scroll={false} aria-label="Next matchup" className={arrow}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                <path d="M9 18l6-6-6-6" />
              </svg>
            </Link>
          </div>
          <nav aria-label="All matchups this week" className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto pb-1">
            {chips.map((c) => (
              <Link
                key={c.id}
                href={hrefFor[c.id]}
                scroll={false}
                aria-current={c.id === activeId ? "page" : undefined}
                className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                  c.id === activeId ? "border-ink bg-ink text-white" : "border-line bg-surface text-muted hover:text-ink"
                }`}
              >
                {c.mine ? "★ " : ""}
                {c.label}
              </Link>
            ))}
          </nav>
        </div>
      )}
      <div
        onTouchStart={(e) => {
          const t = e.touches[0];
          start.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchEnd={(e) => {
          const s = start.current;
          start.current = null;
          if (!s || !many) return;
          const t = e.changedTouches[0];
          const dx = t.clientX - s.x;
          const dy = t.clientY - s.y;
          // A clear sideways swipe only, so normal scrolling never switches games.
          if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) go(dx < 0 ? next : prev);
        }}
      >
        {children}
      </div>
    </div>
  );
}
