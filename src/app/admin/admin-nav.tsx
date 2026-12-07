import Link from "next/link";

const TABS = [
  { href: "/admin", label: "Players & teams" },
  { href: "/admin/games", label: "UFL games" },
  { href: "/admin/stats", label: "Stats & finalize" },
];

export function AdminNav({ active }: { active: string }) {
  return (
    <div className="mb-5 flex gap-1 rounded-lg bg-zinc-100 p-1 text-sm font-medium">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={`flex-1 rounded-md px-3 py-1.5 text-center ${active === t.href ? "bg-white shadow-sm" : "text-zinc-600"}`}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}

/** Season + week pickers shared by the admin pages (plain links, no JS). */
export function SeasonWeekPicker({
  base,
  season,
  week,
  seasons,
  extra = "",
}: {
  base: string;
  season: number;
  week: number;
  seasons: number[];
  extra?: string;
}) {
  return (
    <div className="mb-4 space-y-2">
      <div className="flex flex-wrap gap-1">
        {seasons.map((s) => (
          <Link
            key={s}
            href={`${base}?season=${s}&week=${week}${extra}`}
            className={`rounded-md px-3 py-1.5 text-sm font-semibold ${s === season ? "bg-zinc-900 text-white" : "bg-white text-zinc-700 ring-1 ring-zinc-200"}`}
          >
            {s}
          </Link>
        ))}
      </div>
      <div className="flex gap-1 overflow-x-auto pb-1">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((w) => (
          <Link
            key={w}
            href={`${base}?season=${season}&week=${w}${extra}`}
            className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-semibold ${w === week ? "bg-emerald-600 text-white" : "bg-white text-zinc-700 ring-1 ring-zinc-200"}`}
          >
            Wk {w}
          </Link>
        ))}
      </div>
    </div>
  );
}
