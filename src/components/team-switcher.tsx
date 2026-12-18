"use client";

import { useRouter } from "next/navigation";
import { input } from "@/components/ui";

/** Dropdown on the Team page: jump to any team's roster in the league (same week). */
export function TeamSwitcher({
  leagueId,
  teamId,
  week,
  teams,
  myTeamId,
}: {
  leagueId: string;
  teamId: string;
  week: number;
  teams: { id: string; name: string; owner: string }[];
  myTeamId?: string;
}) {
  const router = useRouter();
  // Your team first, then the rest A–Z.
  const sorted = [...teams].sort(
    (a, b) => Number(b.id === myTeamId) - Number(a.id === myTeamId) || a.name.localeCompare(b.name),
  );
  return (
    <div className="mb-4 flex items-center gap-2">
      <label htmlFor="team-switcher" className="shrink-0 text-sm font-medium text-muted">
        Roster
      </label>
      <select
        id="team-switcher"
        value={teamId}
        onChange={(e) => router.push(`/leagues/${leagueId}/team/${e.target.value}?week=${week}`)}
        className={`${input} min-w-0 flex-1 sm:max-w-sm`}
      >
        {sorted.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
            {t.id === myTeamId ? " (you)" : ` · ${t.owner}`}
          </option>
        ))}
      </select>
    </div>
  );
}
