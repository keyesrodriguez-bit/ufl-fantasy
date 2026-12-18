// Game-day weather → projection multipliers. Pure (tested); fetching is in weather-server.ts.
// Source: Open-Meteo (free, no key). Forecasts reach 16 days out; outside that, or for domes,
// or if anything goes wrong, the effect is "none" so projections never break.
//
// Effects (cautious; to be checked by the backtest once 2027 weeks exist). PFF: 10+ mph wind
// costs ~4% of passing yards per attempt, kickers get hit hardest; rain is a small effect.
//   wind 12–17 mph: pass −4%, K −8%, RB +1%, DST +2%
//   wind 18–24 mph: pass −8%, K −15%, RB +2%, DST +4%   (snow uses at least this row)
//   wind 25+ mph:   pass −12%, K −22%, RB +3%, DST +6%
//   heavy rain / thunderstorms: pass −3%, K −4%, DST +2%
// Temperature is ignored (small effect). "Pass" = QB, WR, TE. Wind = average over the game window.

import type { Pos } from "@/lib/model";

export type GameWeather = {
  indoor: boolean;
  /** Game window = kickoff hour + the next 2 hours (UTC). Null fields when indoor. */
  tempF: number | null;
  windMph: number | null;
  gustMph: number | null;
  /** Wettest hour in the window, mm. */
  precipMm: number | null;
  /** Highest chance of rain in the window, % (forecasts only). */
  rainChance: number | null;
  snowCm: number | null;
  storm: boolean;
};

export type Factor = Record<Pos, number>;
const NONE: Factor = { QB: 1, RB: 1, WR: 1, TE: 1, K: 1, DST: 1 };

const WIND_ROWS: { min: number; pass: number; k: number; rb: number; dst: number }[] = [
  { min: 25, pass: 0.88, k: 0.78, rb: 1.03, dst: 1.06 },
  { min: 18, pass: 0.92, k: 0.85, rb: 1.02, dst: 1.04 },
  { min: 12, pass: 0.96, k: 0.92, rb: 1.01, dst: 1.02 },
];
const RAIN = { pass: 0.97, k: 0.96, rb: 1, dst: 1.02 };
const HEAVY_RAIN_MM = 2.5; // mm in one hour
const SNOW_CM = 0.5; // cm over the window
const STORM_CODES = new Set([95, 96, 99]);

export const DOME: GameWeather = { indoor: true, tempF: null, windMph: null, gustMph: null, precipMm: null, rainChance: null, snowCm: null, storm: false };

function row(w: GameWeather) {
  const wind = w.windMph ?? 0;
  const byWind = WIND_ROWS.find((r) => wind >= r.min);
  if ((w.snowCm ?? 0) >= SNOW_CM && (!byWind || byWind.min < 18)) return WIND_ROWS[1];
  return byWind;
}

const isWet = (w: GameWeather) => w.storm || (w.precipMm ?? 0) >= HEAVY_RAIN_MM;

/** Multiplier per position for one game (both teams get the same). */
export function weatherFactor(w: GameWeather | null): Factor {
  if (!w || w.indoor) return NONE;
  const r = row(w);
  const wet = isWet(w);
  if (!r && !wet) return NONE;
  const p = (r?.pass ?? 1) * (wet ? RAIN.pass : 1);
  const k = (r?.k ?? 1) * (wet ? RAIN.k : 1);
  const rb = (r?.rb ?? 1) * (wet ? RAIN.rb : 1);
  const d = (r?.dst ?? 1) * (wet ? RAIN.dst : 1);
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return { QB: r3(p), WR: r3(p), TE: r3(p), K: r3(k), RB: r3(rb), DST: r3(d) };
}

/** Short conditions text, e.g. "Dome", "61° · 16 mph wind · storms". */
export function weatherLabel(w: GameWeather | null): string | null {
  if (!w) return null;
  if (w.indoor) return "Dome";
  const parts: string[] = [];
  if (w.tempF !== null) parts.push(`${Math.round(w.tempF)}°`);
  if (w.windMph !== null) {
    const gust = w.gustMph !== null && w.gustMph >= w.windMph + 8 ? ` (gusts ${Math.round(w.gustMph)})` : "";
    parts.push(`${Math.round(w.windMph)} mph wind${gust}`);
  }
  if ((w.snowCm ?? 0) >= SNOW_CM) parts.push("snow");
  else if (w.storm) parts.push("storms");
  else if ((w.precipMm ?? 0) >= HEAVY_RAIN_MM) parts.push("heavy rain");
  else if ((w.precipMm ?? 0) >= 0.3) parts.push("light rain");
  else if (w.rainChance !== null && w.rainChance >= 40) parts.push(`${Math.round(w.rainChance)}% rain`);
  return parts.join(" · ") || null;
}

/** True when weather changes anyone's projection (for an icon next to players). */
export function weatherMatters(w: GameWeather | null) {
  const f = weatherFactor(w);
  return Object.values(f).some((x) => x !== 1);
}

export const HOURLY = "temperature_2m,precipitation,precipitation_probability,wind_speed_10m,wind_gusts_10m,snowfall,weather_code";

/** YYYY-MM-DD in UTC. */
export const utcDate = (d: Date) => d.toISOString().slice(0, 10);

export function forecastUrl(lat: number, lon: number, start: string, end: string) {
  const q = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    hourly: HOURLY,
    wind_speed_unit: "mph",
    temperature_unit: "fahrenheit",
    timezone: "GMT",
    start_date: start,
    end_date: end,
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

type Hourly = Partial<Record<"time" | "temperature_2m" | "precipitation" | "precipitation_probability" | "wind_speed_10m" | "wind_gusts_10m" | "snowfall" | "weather_code", unknown[]>>;

const nums = (xs: unknown[] | undefined, idx: number[]) =>
  idx.map((i) => xs?.[i]).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const max = (xs: number[]) => (xs.length ? Math.max(...xs) : null);
const sum = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) : null);
const one = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);

/**
 * Weather for the game window from an Open-Meteo hourly response (timezone=GMT, so times are
 * UTC like "2026-12-19T18:00"). Null if the response doesn't cover kickoff or has no wind data.
 */
export function parseForecast(json: unknown, kickoffIso: string): GameWeather | null {
  const h = (json as { hourly?: Hourly })?.hourly;
  const times = h?.time;
  if (!h || !Array.isArray(times)) return null;
  const k = new Date(kickoffIso).getTime();
  if (!Number.isFinite(k)) return null;
  const start = Math.floor(k / 3_600_000) * 3_600_000;
  const idx: number[] = [];
  times.forEach((t, i) => {
    if (typeof t !== "string") return;
    const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? t : `${t}Z`);
    if (ms >= start && ms < start + 3 * 3_600_000) idx.push(i);
  });
  if (!idx.length) return null;
  const wind = avg(nums(h.wind_speed_10m, idx));
  if (wind === null) return null;
  const codes = nums(h.weather_code, idx);
  return {
    indoor: false,
    tempF: one(avg(nums(h.temperature_2m, idx))),
    windMph: one(wind),
    gustMph: one(max(nums(h.wind_gusts_10m, idx))),
    precipMm: one(max(nums(h.precipitation, idx))),
    rainChance: max(nums(h.precipitation_probability, idx)),
    snowCm: one(sum(nums(h.snowfall, idx))),
    storm: codes.some((c) => STORM_CODES.has(c)),
  };
}

/** Best match from Open-Meteo's geocoding search (US, most populous). */
export function pickGeocode(json: unknown): { lat: number; lon: number } | null {
  const rs = ((json as { results?: { latitude?: number; longitude?: number; population?: number; country_code?: string }[] })?.results ?? []).filter(
    (r) => typeof r.latitude === "number" && typeof r.longitude === "number" && (!r.country_code || r.country_code === "US"),
  );
  if (!rs.length) return null;
  const best = [...rs].sort((a, b) => (b.population ?? 0) - (a.population ?? 0))[0];
  return { lat: best.latitude!, lon: best.longitude! };
}

export type EspnVenue = { home: string; away: string; city: string | null; indoor: boolean | null };

/** Venue city + indoor flag per game from an ESPN scoreboard; anything missing → null. */
export function parseEspnVenues(json: unknown): EspnVenue[] {
  type C = { homeAway?: string; team?: { abbreviation?: string } };
  type V = { address?: { city?: string }; indoor?: boolean };
  const events = (json as { events?: { competitions?: { competitors?: C[]; venue?: V }[] }[] })?.events ?? [];
  const out: EspnVenue[] = [];
  for (const e of events) {
    const c = e.competitions?.[0];
    const home = c?.competitors?.find((x) => x.homeAway === "home")?.team?.abbreviation;
    const away = c?.competitors?.find((x) => x.homeAway === "away")?.team?.abbreviation;
    if (!home || !away) continue;
    const city = c?.venue?.address?.city;
    out.push({ home, away, city: typeof city === "string" && city ? city : null, indoor: typeof c?.venue?.indoor === "boolean" ? c.venue.indoor : null });
  }
  return out;
}
