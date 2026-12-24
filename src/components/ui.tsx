import Link from "next/link";
import type { ReactNode } from "react";
import type { WeekPhase } from "@/lib/week-phase";

// Shared styling for the "Premium Broadcast" design system. Colors and fonts come from the
// tokens in globals.css, so pages never hard-code hex values.

const btnBase =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45";
export const btn = `${btnBase} bg-ink text-white hover:bg-ink-2`;
export const btnGhost = `${btnBase} border border-line bg-surface text-ink hover:border-muted/40 hover:bg-ground`;
export const btnDanger =
  "inline-flex min-h-9 items-center justify-center rounded-md border border-danger/25 bg-surface px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-45";
export const btnSmall = "min-h-9 px-3 py-1.5 text-xs";
export const input =
  "w-full rounded-md border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand-soft";
export const label = "mb-1 block text-sm font-medium text-ink";
/** Segmented / filter chip; pass `active`. */
export const chip = (active: boolean) =>
  `inline-flex min-h-9 shrink-0 items-center justify-center rounded-md px-3 text-xs font-semibold transition-colors ${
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
      <h1 className="font-display text-3xl font-extrabold uppercase leading-tight tracking-[0.02em] text-ink sm:text-4xl">{children}</h1>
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
  live: "bg-live text-white",
  final: "bg-ink text-white",
  brand: "bg-brand-soft text-brand",
  warn: "bg-warn-soft text-warn",
  muted: "bg-surface text-muted ring-1 ring-line",
  danger: "bg-danger-soft text-danger",
};

/** Broadcast-style status tag: square, condensed caps. */
export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 font-display text-[13px] font-bold uppercase tracking-[0.08em] ${TONE[tone]}`}>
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

/** Fantasy points: always 2 decimals so close games never look tied. */
export const fmt = (n: number, digits = 2) => n.toFixed(digits);

const chanceWord = (pct: number) => (pct > 50 ? "favorite" : pct < 50 ? "underdog" : "");
// Deep color at the outside edge, bright where the two sides meet.
const chanceFill = (pct: number) =>
  pct > 50 ? "from-fav-1 via-fav-2 to-fav-3" : pct < 50 ? "from-dog-1 via-dog-2 to-dog-3" : "from-even-1 to-even-2";

/** Win chance: the split sits at the left team's %. Green = favorite, red = underdog, gold = 50/50. */
export function WinBar({ left, right, pct }: { left: string; right: string; pct: number }) {
  const other = 100 - pct;
  const side = (p: number) => (
    <span className={p >= 50 ? "text-white" : "text-ink-muted"}>
      {p}% {chanceWord(p)}
    </span>
  );
  return (
    <div className="px-3.5 pb-3">
      <div className="sr-only">{`Win chance: ${left} ${pct}%, ${right} ${other}%`}</div>
      <div aria-hidden="true">
        <div className="mb-1.5 flex justify-between gap-2 font-display text-[13px] font-bold uppercase tracking-[0.06em]">
          {side(pct)}
          <span className="text-ink-muted">Win chance</span>
          {side(other)}
        </div>
        <div className="flex h-3.5 overflow-hidden rounded-full">
          {pct > 0 && <div className={`bg-linear-to-r ${chanceFill(pct)}`} style={{ width: `${pct}%` }} />}
          {other > 0 && (
            <div className={`bg-linear-to-l ${chanceFill(other)} ${pct > 0 ? "border-l-2 border-ink" : ""}`} style={{ width: `${other}%` }} />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The navy "score bug": two score tiles under a LIVE/FINAL tag, like a TV score package.
 * Left side is always the viewer's team when they're in the matchup.
 */
export function ScoreBug({
  status,
  label,
  left,
  right,
  stats,
  compact = false,
  winPct,
}: {
  status: WeekPhase;
  label?: ReactNode;
  left: { name: string; sub?: string; points: number; highlight?: boolean; proj?: number };
  right: { name: string; sub?: string; points: number; highlight?: boolean; proj?: number };
  stats?: { label: string; value: ReactNode; accent?: boolean }[];
  compact?: boolean;
  /** Left team's chance to win (0–100); draws the win bar. */
  winPct?: number;
}) {
  const leftLeads = left.points > right.points;
  const rightLeads = right.points > left.points;
  const size = compact ? "text-4xl" : "text-[52px]";
  const tag =
    status === "live" ? (
      <span className="rounded-sm bg-live px-2 py-0.5 text-white">Live</span>
    ) : status === "final" ? (
      <span className="rounded-sm bg-white px-2 py-0.5 text-ink">Final</span>
    ) : status === "awaiting" ? (
      <span className="rounded-sm bg-[#ffcf7a] px-2 py-0.5 text-ink">Awaiting stats</span>
    ) : status === "unofficial" ? (
      <span className="rounded-sm bg-white px-2 py-0.5 text-ink">Unofficial</span>
    ) : (
      <span className="rounded-sm bg-ink-2 px-2 py-0.5 text-ink-muted">Upcoming</span>
    );
  const tile = (side: typeof left, leads: boolean, trails: boolean, alignRight: boolean) => (
    <div className={`min-w-0 border-t-4 bg-ink-2 px-3.5 py-3 ${side.highlight ? "border-win" : "border-[#5b6b85]"} ${alignRight ? "text-right" : ""}`}>
      {side.sub && <div className="truncate text-xs text-ink-muted">{side.sub}</div>}
      <div className="truncate text-[15px] font-bold">{side.name}</div>
      <div className={`numeral ${size} leading-none font-extrabold ${trails ? "text-[#c9d3e3]" : "text-white"}`}>
        {fmt(side.points)}
      </div>
      {side.proj !== undefined && (
        <div className={`numeral mt-1.5 leading-none ${compact ? "text-base" : "text-xl"}`}>
          <span className="text-ink-muted">Proj</span> <span className="text-white">{fmt(side.proj)}</span>
        </div>
      )}
      {leads && <span className="sr-only">leading</span>}
    </div>
  );
  return (
    <div className="overflow-hidden rounded-card bg-ink text-white">
      <div className="flex items-center gap-2 px-3.5 pt-3 font-display text-[13px] font-bold uppercase tracking-[0.08em]">
        {tag}
        {label && <span className="truncate text-ink-muted">{label}</span>}
      </div>
      <div className="grid grid-cols-2 gap-[2px] px-3.5 pt-3 pb-3.5">
        {tile(left, leftLeads, rightLeads, false)}
        {tile(right, rightLeads, leftLeads, true)}
      </div>
      {winPct !== undefined && <WinBar left={left.name} right={right.name} pct={winPct} />}
      {stats && stats.length > 0 && (
        <dl className="grid border-t border-ink-line" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
          {stats.map((s, i) => (
            <div key={s.label} className={`px-3.5 py-2 ${i > 0 ? "border-l border-ink-line" : ""}`}>
              <dt className="font-display text-xs font-semibold uppercase tracking-[0.08em] text-ink-muted">{s.label}</dt>
              <dd className={`numeral text-lg ${s.accent ? "text-win" : "text-white"}`}>{s.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** Real UFL results / kickoffs for the week, as a broadcast ticker strip. */
export function UflTicker({ games }: { games: { id: number; text: string; tag: string; final: boolean; weather?: string | null }[] }) {
  if (games.length === 0) return null;
  return (
    <div className="mb-4 overflow-x-auto rounded-card border border-line bg-surface" aria-label="UFL scores this week">
      <ul className="flex w-max gap-5 px-3.5 py-2 text-xs font-semibold whitespace-nowrap">
        {games.map((g) => (
          <li key={g.id} className="flex items-center gap-1.5">
            <span className={`font-display text-[13px] font-bold uppercase tracking-[0.06em] ${g.final ? "text-brand" : "text-muted"}`}>{g.tag}</span>
            <span className="text-ink">{g.text}</span>
            {g.weather && <span className="font-medium text-muted">· {g.weather}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Previous / next week stepper with a compact jump row underneath on wider screens. */
export function WeekStepper({ week, weeks, hrefFor, current }: { week: number; weeks: number; hrefFor: (w: number) => string; current?: number }) {
  const arrow = "inline-flex size-10 items-center justify-center rounded-md border border-line bg-surface text-ink hover:bg-ground";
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
          <div className="font-display text-2xl font-extrabold tracking-[0.06em]">WEEK {week}</div>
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
