// Works out the current week and which real UFL teams have already kicked off.
export type Game = { week: number; home_team_id: number; away_team_id: number; kickoff_at: string };

export function weekContext(games: Game[], totalWeeks: number, requestedWeek: unknown) {
  const now = Date.now();
  const upcoming = games.filter((g) => new Date(g.kickoff_at).getTime() > now).map((g) => g.week);
  const currentWeek = upcoming.length
    ? Math.min(...upcoming)
    : games.length
      ? Math.max(...games.map((g) => g.week))
      : 1;

  const req = Number(requestedWeek);
  const week = Number.isInteger(req) && req >= 1 && req <= totalWeeks ? req : currentWeek;

  const lockedUflTeams = new Set<number>();
  for (const g of games) {
    if (g.week === week && new Date(g.kickoff_at).getTime() <= now) {
      lockedUflTeams.add(g.home_team_id);
      lockedUflTeams.add(g.away_team_id);
    }
  }
  return { currentWeek, week, lockedUflTeams };
}
