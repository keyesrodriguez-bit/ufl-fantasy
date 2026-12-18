// Fetches game-day weather (Open-Meteo, free, no key). Cached for hours; any failure → no
// weather for that game, so pages and projections never break because of it.

import { cacheLife } from "next/cache";
import { easternDate } from "@/lib/espn";
import { STADIUMS, sameCity } from "@/lib/stadiums";
import { DOME, forecastUrl, parseEspnVenues, parseForecast, pickGeocode, utcDate, type EspnVenue, type GameWeather } from "@/lib/weather";

export type WeatherGame = { id: number; kickoff_at: string; home: string; away: string; is_final: boolean };

const DAY = 86_400_000;
/** Open-Meteo forecasts reach 16 days; stay a bit inside that. */
const HORIZON = 15.5 * DAY;
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/ufl/scoreboard";

async function json(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function espnVenues(dates: string[]): Promise<EspnVenue[]> {
  const out: EspnVenue[] = [];
  for (const d of [...new Set(dates)].sort()) out.push(...parseEspnVenues(await json(`${ESPN}?dates=${d}`)));
  return out;
}

async function geocode(city: string) {
  return pickGeocode(await json(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name: city, count: "10", countryCode: "US", language: "en", format: "json" })}`));
}

/**
 * Weather for each game that isn't final and kicks off within the forecast range, keyed by
 * game id. Domes → "Dome" (no effect). Games we can't place or forecast are left out.
 */
export async function getGameWeather(games: WeatherGame[]): Promise<Record<number, GameWeather>> {
  "use cache";
  cacheLife("hours");
  const now = Date.now();
  const due = games.filter((g) => {
    const k = new Date(g.kickoff_at).getTime();
    return !g.is_final && k > now - 6 * 3_600_000 && k < now + HORIZON;
  });
  const out: Record<number, GameWeather> = {};
  if (!due.length) return out;

  const venues = await espnVenues(due.map((g) => easternDate(g.kickoff_at)));
  const coords = new Map<string, { lat: number; lon: number } | null>(); // geocoded cities
  const byPlace = new Map<string, { lat: number; lon: number; games: WeatherGame[] }>();
  for (const g of due) {
    const st = STADIUMS[g.home];
    const v = venues.find((x) => x.home === g.home && x.away === g.away);
    if (v?.indoor ?? st?.indoor) {
      out[g.id] = DOME;
      continue;
    }
    let place = st ? { lat: st.lat, lon: st.lon } : null;
    if (v?.city && (!st || !sameCity(v.city, st.city))) {
      if (!coords.has(v.city)) coords.set(v.city, await geocode(v.city));
      place = coords.get(v.city) ?? place;
    }
    if (!place) continue;
    const key = `${place.lat.toFixed(3)},${place.lon.toFixed(3)}`;
    const entry = byPlace.get(key) ?? { ...place, games: [] };
    entry.games.push(g);
    byPlace.set(key, entry);
  }

  for (const p of byPlace.values()) {
    const ks = p.games.map((g) => new Date(g.kickoff_at).getTime());
    const start = utcDate(new Date(Math.min(...ks)));
    const end = utcDate(new Date(Math.max(...ks) + 3 * 3_600_000));
    const res = await json(forecastUrl(p.lat, p.lon, start, end));
    for (const g of p.games) {
      const w = parseForecast(res, g.kickoff_at);
      if (w) out[g.id] = w;
    }
  }
  return out;
}
