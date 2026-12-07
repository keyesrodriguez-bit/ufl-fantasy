import Link from "next/link";
import type { ReactNode } from "react";

// Shared styling for the "Scoreboard" design system. Colors and fonts come from the
// tokens in globals.css, so pages never hard-code hex values.

const btnBase =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45";
export const btn = `${btnBase} bg-brand text-white hover:bg-brand-strong`;
export const btnGhost = `${btnBase} border border-line bg-surface text-ink hover:border-muted/40 hover:bg-ground`;
export const btnDanger =
  "inline-flex min-h-9 items-center justify-center rounded-lg border border-danger/25 bg-surface px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-45";
export const btnSmall = "min-h-9 px-3 py-1.5 text-xs";
export const input =
  "w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand-soft";
export const label = "mb-1 block text-sm font-medium text-ink";
/** Segmented / filter chip; pass `active`. */
export const chip = (active: boolean) =>
  `inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg px-3 text-xs font-semibold transition-colors ${
    active ? "bg-ink text-white" : "border border-line bg-surface text-ink hover:bg-ground"
  }`;

export function Page({ children }: { children: ReactNode }) {
  // Extra bottom padding on phones leaves room for the bottom tab bar.
  return <main className="mx-auto w-full max-w-3xl px-4 pt-6 pb-28 sm:px-6 sm:pt-8 sm:pb-12">{children}</main>;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-card border border-line bg-surface p-4 shadow-card sm:p-5 ${className}`}>
      {children}
    </section>
  );
}

export function H1({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-5">
      <h1 className="font-display text-3xl font-extrabold leading-tight tracking-[0.01em] text-ink sm:text-4xl">{children}</h1>
      {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
    </div>
  );
}

/** Section heading inside a card: condensed caps label. */
export function H2({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h2 className="font-display text-[15px] font-bold uppercase tracking-[0.08em] text-muted">{children}</h2>
      {aside}
    </div>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="mb-3 inline-flex min-h-9 items-center gap-1 text-sm font-medium text-brand hover:underline">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
        <path d="M15 18l-6-6 6-6" />
      </svg>
      {children}
    </Link>
  );
}

export function Loading() {
  return <div className="py-10 text-center text-sm text-muted">Loading…</div>;
}

const POS_STYLE: Record<string, string> = {
  QB: "bg-pos-qb-bg text-pos-qb",
  RB: "bg-pos-rb-bg text-pos-rb",
  WR: "bg-pos-wr-bg text-pos-wr",
  TE: "bg-pos-te-bg text-pos-te",
  K: "bg-pos-k-bg text-pos-k",
  DST: "bg-pos-dst-bg text-pos-dst",
};

export function PosBadge({ pos, label }: { pos: string; label?: string }) {
  return (
    <span
      className={`inline-flex h-6 w-10 shrink-0 items-center justify-center rounded-md text-[11px] font-bold ${POS_STYLE[pos] ?? "bg-pos-dst-bg text-pos-dst"}`}
    >
      {label ?? pos}
    </span>
  );
}

type Tone = "live" | "final" | "brand" | "warn" | "muted" | "danger";
const TONE: Record<Tone, string> = {
  live: "bg-[#fff1e8] text-live-ink",
  final: "bg-line text-ink",
  brand: "bg-brand-soft text-brand",
  warn: "bg-warn-soft text-warn",
  muted: "bg-ground text-muted ring-1 ring-line",
  danger: "bg-danger-soft text-danger",
};

/** Small status label. "live" adds the pulsing dot. */
export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${TONE[tone]}`}>
      {tone === "live" && <span className="size-1.5 rounded-full bg-live motion-safe:animate-pulse" aria-hidden="true" />}
      {children}
    </span>
  );
}

export function LockIcon({ className = "" }: { className?: string }) {
  return (
    <svg className={className} width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

export const fmt = (n: number, digits = 1) => n.toFixed(digits);

/**
 * The dark "score bug": the one broadcast moment in the UI. Left side is always the
 * viewer's team when they're in the matchup.
 */
export function ScoreBug({
  status,
  label,
  left,
  right,
  stats,
  compact = false,
}: {
  status: "live" | "final" | "upcoming";
  label?: ReactNode;
  left: { name: string; sub?: string; points: number; highlight?: boolean };
  right: { name: string; sub?: string; points: number; highlight?: boolean };
  stats?: { label: string; value: ReactNode; accent?: boolean }[];
  compact?: boolean;
}) {
  const leftLeads = left.points > right.points;
  const rightLeads = right.points > left.points;
  const size = compact ? "text-4xl" : "text-[54px]";
  return (
    <div className="overflow-hidden rounded-card bg-ink text-white">
      <div className="flex items-center justify-between px-4 pt-3 text-xs">
        <span className="flex items-center gap-1.5 font-semibold">
          {status === "live" && (
            <>
              <span className="size-[7px] rounded-full bg-live motion-safe:animate-pulse" aria-hidden="true" />
              <span className="text-[#ffb089]">Live · provisional</span>
            </>
          )}
          {status === "final" && <span className="text-white">Final</span>}
          {status === "upcoming" && <span className="text-ink-muted">Not started</span>}
        </span>
        {label && <span className="text-ink-muted">{label}</span>}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_1px_minmax(0,1fr)] gap-4 px-4 pt-2 pb-3">
        <div className="min-w-0">
          {left.sub && <div className="text-xs text-ink-muted">{left.sub}</div>}
          <div className="truncate text-[15px] font-semibold">{left.name}</div>
          <div className={`numeral ${size} leading-none font-extrabold ${rightLeads ? "text-[#c8ccd3]" : "text-white"}`}>
            {fmt(left.points)}
          </div>
          {left.highlight && <div className="mt-1.5 h-[3px] w-14 rounded-full bg-win" aria-hidden="true" />}
        </div>
        <div className="bg-ink-line" aria-hidden="true" />
        <div className="min-w-0 text-right">
          {right.sub && <div className="text-xs text-ink-muted">{right.sub}</div>}
          <div className="truncate text-[15px] font-semibold">{right.name}</div>
          <div className={`numeral ${size} leading-none font-extrabold ${leftLeads ? "text-[#c8ccd3]" : "text-white"}`}>
            {fmt(right.points)}
          </div>
          {right.highlight && <div className="mt-1.5 ml-auto h-[3px] w-14 rounded-full bg-win" aria-hidden="true" />}
        </div>
      </div>
      {stats && stats.length > 0 && (
        <dl className="grid border-t border-ink-line" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
          {stats.map((s, i) => (
            <div key={s.label} className={`px-4 py-2 ${i > 0 ? "border-l border-ink-line" : ""}`}>
              <dt className="text-[11px] text-ink-muted">{s.label}</dt>
              <dd className={`numeral text-base ${s.accent ? "text-win" : "text-white"}`}>{s.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** Previous / next week stepper with a compact jump row underneath on wider screens. */
export function WeekStepper({ week, weeks, hrefFor, current }: { week: number; weeks: number; hrefFor: (w: number) => string; current?: number }) {
  const arrow = "inline-flex size-10 items-center justify-center rounded-lg border border-line bg-surface text-ink hover:bg-ground";
  const off = "pointer-events-none opacity-35";
  return (
    <div className="mb-4">
      <div className="flex items-center justify-between gap-2">
        <Link href={hrefFor(Math.max(1, week - 1))} aria-label="Previous week" aria-disabled={week <= 1} className={`${arrow} ${week <= 1 ? off : ""}`}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </Link>
        <div className="text-center">
          <div className="font-display text-xl font-bold tracking-[0.06em]">WEEK {week}</div>
          {current !== undefined && (
            <div className="text-[11px] text-muted">
              {week === current ? "Current week" : (
                <Link href={hrefFor(current)} className="font-medium text-brand hover:underline">
                  Jump to week {current}
                </Link>
              )}
            </div>
          )}
        </div>
        <Link href={hrefFor(Math.min(weeks, week + 1))} aria-label="Next week" aria-disabled={week >= weeks} className={`${arrow} ${week >= weeks ? off : ""}`}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </Link>
      </div>
      <nav aria-label="All weeks" className="mt-2 hidden justify-center gap-1 sm:flex">
        {Array.from({ length: weeks }, (_, i) => i + 1).map((w) => (
          <Link
            key={w}
            href={hrefFor(w)}
            aria-current={w === week ? "page" : undefined}
            className={`numeral flex size-8 items-center justify-center rounded-md text-sm ${
              w === week ? "bg-ink text-white" : "text-muted hover:bg-surface"
            }`}
          >
            {w}
          </Link>
        ))}
      </nav>
    </div>
  );
}
