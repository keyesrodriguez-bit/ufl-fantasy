// Home stadium of each UFL team, for game-day weather. Weather only needs city-level
// precision (forecast grid cells are a few km), so a stadium swap inside the same city
// changes nothing. If ESPN reports a game in a different city (a team moved), the weather
// code geocodes that city instead, and ESPN's indoor flag overrides `indoor` here.

export type Stadium = { name: string; city: string; state: string; lat: number; lon: number; indoor: boolean };

// 2027: Birmingham -> Rhode Island Breakers (RI), Houston -> Colorado Stampede (COL). BHAM/HOU stay for 2026 data.
export const STADIUMS: Record<string, Stadium> = {
  BHAM: { name: "Protective Stadium", city: "Birmingham", state: "AL", lat: 33.5263, lon: -86.8143, indoor: false },
  COL: { name: "Weidner Field", city: "Colorado Springs", state: "CO", lat: 38.8297, lon: -104.826, indoor: false },
  CLB: { name: "Historic Crew Stadium", city: "Columbus", state: "OH", lat: 40.0095, lon: -82.9911, indoor: false },
  DAL: { name: "Toyota Stadium", city: "Frisco", state: "TX", lat: 33.1544, lon: -96.8353, indoor: false },
  DC: { name: "Audi Field", city: "Washington", state: "DC", lat: 38.8686, lon: -77.0128, indoor: false },
  HOU: { name: "Shell Energy Stadium", city: "Houston", state: "TX", lat: 29.7522, lon: -95.3524, indoor: false },
  LOU: { name: "Lynn Family Stadium", city: "Louisville", state: "KY", lat: 38.2614, lon: -85.7339, indoor: false },
  ORL: { name: "Inter&Co Stadium", city: "Orlando", state: "FL", lat: 28.5411, lon: -81.3893, indoor: false },
  RI: { name: "Centreville Bank Stadium", city: "Pawtucket", state: "RI", lat: 41.8787, lon: -71.3826, indoor: false },
  STL: { name: "The Dome at America's Center", city: "St. Louis", state: "MO", lat: 38.6328, lon: -90.1885, indoor: true },
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "").replace(/^saint/, "st");

/** True when two city names are the same place ("St. Louis" = "Saint Louis"). */
export function sameCity(a: string, b: string) {
  return norm(a) === norm(b);
}
