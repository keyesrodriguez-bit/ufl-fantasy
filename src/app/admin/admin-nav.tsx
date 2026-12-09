import Link from "next/link";

const TABS = [
  { href: "/admin", label: "Players & teams", short: "Players" },
  { href: "/admin/games", label: "UFL games", short: "Games" },
  { href: "/admin/stats", label: "Stats & finalize", short: "Stats" },
  { href: "/admin/users", label: "Users & backup", short: "Users" },
];

export function AdminNav({ active }: { active: string }) {
  return (
    <div className="mb-5 flex gap-1 rounded-md bg-ground p-1 text-sm font-medium">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={`flex-1 rounded-md px-3 py-1.5 text-center ${active === t.href ? "bg-surface shadow-sm" : "text-muted"}`}
        >
          <span className="hidden sm:inline">{t.label}</span>
          <span className="sm:hidden">{t.short}</span>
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
            className={`rounded-md px-3 py-1.5 text-sm font-semibold ${s === season ? "bg-ink text-white" : "bg-surface text-ink ring-1 ring-line"}`}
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
            className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-semibold ${w === week ? "bg-brand text-white" : "bg-surface text-ink ring-1 ring-line"}`}
          >
            Wk {w}
          </Link>
        ))}
      </div>
    </div>
  );
}
