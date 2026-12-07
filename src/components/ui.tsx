import Link from "next/link";
import type { ReactNode } from "react";

// Small shared styling helpers so every page looks consistent.
export const btn =
  "inline-flex items-center justify-center rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50";
export const btnGhost =
  "inline-flex items-center justify-center rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50";
export const btnDanger =
  "inline-flex items-center justify-center rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50";
export const input =
  "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100";
export const label = "mb-1 block text-sm font-medium text-zinc-700";

export function Page({ children }: { children: ReactNode }) {
  return <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">{children}</main>;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-zinc-200 bg-white p-5 shadow-sm ${className}`}>
      {children}
    </section>
  );
}

export function H1({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">{children}</h1>
      {sub && <p className="mt-1 text-sm text-zinc-600">{sub}</p>}
    </div>
  );
}

export function H2({ children }: { children: ReactNode }) {
  return <h2 className="mb-3 text-lg font-semibold text-zinc-900">{children}</h2>;
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="mb-4 inline-block text-sm font-medium text-emerald-700 hover:underline">
      ← {children}
    </Link>
  );
}

export function Loading() {
  return <div className="py-10 text-center text-sm text-zinc-500">Loading…</div>;
}

const POS_COLORS: Record<string, string> = {
  QB: "bg-rose-100 text-rose-800",
  RB: "bg-sky-100 text-sky-800",
  WR: "bg-emerald-100 text-emerald-800",
  TE: "bg-amber-100 text-amber-800",
  K: "bg-violet-100 text-violet-800",
  DST: "bg-zinc-200 text-zinc-800",
};

export function PosBadge({ pos }: { pos: string }) {
  return (
    <span
      className={`inline-block w-10 rounded px-1.5 py-0.5 text-center text-xs font-bold ${POS_COLORS[pos] ?? "bg-zinc-100"}`}
    >
      {pos}
    </span>
  );
}
