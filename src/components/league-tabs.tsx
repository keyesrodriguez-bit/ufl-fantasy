import Link from "next/link";

type TabKey = "home" | "overview" | "matchups" | "players" | "team" | "draft";

const ICONS: Record<TabKey, string> = {
  home: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  matchups: "M6 4v16M18 4v16M6 12h12",
  team: "M8 3l-4 3 2 4 2-1v12h8V9l2 1 2-4-4-3h-2a2 2 0 0 1-4 0z",
  players: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5",
  overview: "M8 4h8v5a4 4 0 0 1-8 0zM5 5h3M16 5h3M12 13v4M8 20h8",
  draft: "M4 5h16M4 12h16M4 19h10",
};

/**
 * League navigation. Phones: a fixed bottom tab bar (thumb reach). Wider screens:
 * a segmented row at the top of the page. Same links either way.
 */
export function LeagueTabs({
  leagueId,
  active,
  myTeamId,
  drafted,
  drafting = false,
}: {
  leagueId: string;
  active: TabKey;
  myTeamId?: string | null;
  drafted: boolean;
  drafting?: boolean;
}) {
  const tabs: { key: TabKey; href: string; label: string }[] = [
    { key: "home", href: "/", label: "Home" },
    ...(drafted
      ? [
          { key: "matchups" as const, href: `/leagues/${leagueId}/matchups`, label: "Matchup" },
          ...(myTeamId ? [{ key: "team" as const, href: `/leagues/${leagueId}/team/${myTeamId}`, label: "My team" }] : []),
          { key: "players" as const, href: `/leagues/${leagueId}/players`, label: "Players" },
        ]
      : drafting
        ? [{ key: "draft" as const, href: `/leagues/${leagueId}/draft`, label: "Draft" }]
        : []),
    { key: "overview", href: `/leagues/${leagueId}`, label: "League" },
  ];

  return (
    <>
      {/* Wider screens: segmented control (Home lives in the header wordmark). */}
      <nav aria-label="League" className="mb-5 hidden gap-1 rounded-card bg-ink p-1 font-display text-[15px] font-bold uppercase tracking-[0.08em] sm:flex">
        {tabs
          .filter((t) => t.key !== "home")
          .map((t) => (
            <Link
              key={t.key}
              href={t.href}
              aria-current={active === t.key ? "page" : undefined}
              className={`flex-1 border-b-[3px] px-3 py-2 text-center transition-colors ${
                active === t.key ? "border-win bg-ink-2 text-white" : "border-transparent text-ink-dim hover:text-white"
              }`}
            >
              {t.label}
            </Link>
          ))}
      </nav>

      {/* Phones: bottom tab bar. */}
      <nav
        aria-label="League"
        className="fixed inset-x-0 bottom-0 z-40 bg-ink pb-[env(safe-area-inset-bottom)] sm:hidden"
      >
        <div className="mx-auto grid max-w-md" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
          {tabs.map((t) => {
            const on = active === t.key;
            return (
              <Link
                key={t.key}
                href={t.href}
                aria-current={on ? "page" : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 border-t-[3px] font-display text-[12px] font-bold uppercase tracking-[0.08em] ${
                  on ? "border-win text-white" : "border-transparent text-ink-dim"
                }`}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={ICONS[t.key]} />
                </svg>
                {t.label}
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
