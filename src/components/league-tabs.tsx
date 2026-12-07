import Link from "next/link";

/** Sub-navigation shown on every league page. */
export function LeagueTabs({
  leagueId,
  active,
  myTeamId,
  drafted,
}: {
  leagueId: string;
  active: "overview" | "matchups" | "players" | "team";
  myTeamId?: string | null;
  drafted: boolean;
}) {
  const tabs = [
    { key: "overview", href: `/leagues/${leagueId}`, label: "League" },
    ...(drafted
      ? [
          { key: "matchups", href: `/leagues/${leagueId}/matchups`, label: "Matchups" },
          ...(myTeamId ? [{ key: "team", href: `/leagues/${leagueId}/team/${myTeamId}`, label: "My team" }] : []),
          { key: "players", href: `/leagues/${leagueId}/players`, label: "Players" },
        ]
      : []),
  ];
  if (tabs.length < 2) return null;
  return (
    <div className="mb-5 flex gap-1 rounded-lg bg-zinc-100 p-1 text-sm font-medium">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          className={`flex-1 rounded-md px-2 py-1.5 text-center ${active === t.key ? "bg-white shadow-sm" : "text-zinc-600"}`}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}
