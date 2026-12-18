import { describe, expect, it } from "vitest";
import { DOME, forecastUrl, parseEspnVenues, parseForecast, pickGeocode, weatherFactor, weatherLabel, weatherMatters, type GameWeather } from "../weather";
import { STADIUMS, sameCity } from "../stadiums";

// Open-Meteo hourly response (timezone=GMT, wind in mph, °F), per its documented format.
function forecast(hours: { t: string; temp: number; wind: number; gust: number; rain: number; chance: number; snow: number; code: number }[]) {
  return {
    latitude: 28.54,
    longitude: -81.39,
    utc_offset_seconds: 0,
    timezone: "GMT",
    hourly_units: { time: "iso8601", temperature_2m: "°F", wind_speed_10m: "mp/h" },
    hourly: {
      time: hours.map((h) => h.t),
      temperature_2m: hours.map((h) => h.temp),
      precipitation: hours.map((h) => h.rain),
      precipitation_probability: hours.map((h) => h.chance),
      wind_speed_10m: hours.map((h) => h.wind),
      wind_gusts_10m: hours.map((h) => h.gust),
      snowfall: hours.map((h) => h.snow),
      weather_code: hours.map((h) => h.code),
    },
  };
}
const calm = { temp: 70, wind: 6, gust: 12, rain: 0, chance: 10, snow: 0, code: 1 };
const day = (over: Partial<typeof calm>[] = []) =>
  forecast(Array.from({ length: 24 }, (_, i) => ({ t: `2027-04-04T${String(i).padStart(2, "0")}:00`, ...calm, ...(over[i] ?? {}) })));

const open = (w: Partial<GameWeather>): GameWeather => ({ indoor: false, tempF: 65, windMph: 5, gustMph: 10, precipMm: 0, rainChance: 0, snowCm: 0, storm: false, ...w });

describe("parseForecast", () => {
  it("averages wind over kickoff hour + 2 (UTC), ignoring hours outside the window", () => {
    const over: Partial<typeof calm>[] = [];
    over[17] = { wind: 30 }; // before the window
    over[18] = { wind: 14, temp: 60 };
    over[19] = { wind: 16, temp: 62, gust: 31 };
    over[20] = { wind: 18, temp: 64, rain: 3, chance: 80 };
    over[21] = { wind: 40 }; // after
    const w = parseForecast(day(over), "2027-04-04T14:30:00-04:00")!; // 18:30 UTC → hours 18, 19, 20
    expect(w.windMph).toBe(16);
    expect(w.gustMph).toBe(31);
    expect(w.tempF).toBe(62);
    expect(w.precipMm).toBe(3);
    expect(w.rainChance).toBe(80);
    expect(w.storm).toBe(false);
  });

  it("returns null when the forecast doesn't cover kickoff or the shape is wrong", () => {
    expect(parseForecast(day(), "2027-04-06T18:00:00Z")).toBeNull();
    expect(parseForecast({ error: true, reason: "x" }, "2027-04-04T18:00:00Z")).toBeNull();
    expect(parseForecast(null, "2027-04-04T18:00:00Z")).toBeNull();
    expect(parseForecast({ hourly: { time: ["2027-04-04T18:00"] } }, "2027-04-04T18:00:00Z")).toBeNull(); // no wind
  });

  it("flags thunderstorm codes", () => {
    expect(parseForecast(day([...Array(19)].concat([{ code: 95 }])), "2027-04-04T18:00:00Z")!.storm).toBe(true);
  });
});

describe("weatherFactor", () => {
  it("does nothing in calm weather, domes, or with no forecast", () => {
    expect(weatherMatters(open({ windMph: 11.9 }))).toBe(false);
    expect(weatherMatters(DOME)).toBe(false);
    expect(weatherMatters(null)).toBe(false);
  });

  it("follows the wind table", () => {
    expect(weatherFactor(open({ windMph: 12 }))).toEqual({ QB: 0.96, WR: 0.96, TE: 0.96, K: 0.92, RB: 1.01, DST: 1.02 });
    expect(weatherFactor(open({ windMph: 20 }))).toEqual({ QB: 0.92, WR: 0.92, TE: 0.92, K: 0.85, RB: 1.02, DST: 1.04 });
    expect(weatherFactor(open({ windMph: 26 }))).toEqual({ QB: 0.88, WR: 0.88, TE: 0.88, K: 0.78, RB: 1.03, DST: 1.06 });
  });

  it("stacks heavy rain on wind, and treats snow as at least the 18–24 mph row", () => {
    expect(weatherFactor(open({ precipMm: 3 })).QB).toBe(0.97);
    expect(weatherFactor(open({ storm: true })).K).toBe(0.96);
    expect(weatherFactor(open({ windMph: 20, precipMm: 3 })).QB).toBeCloseTo(0.92 * 0.97, 3);
    expect(weatherFactor(open({ windMph: 3, snowCm: 1 })).K).toBe(0.85);
    expect(weatherFactor(open({ windMph: 30, snowCm: 1 })).K).toBe(0.78);
  });
});

describe("weatherLabel", () => {
  it("writes short conditions", () => {
    expect(weatherLabel(DOME)).toBe("Dome");
    expect(weatherLabel(null)).toBeNull();
    expect(weatherLabel(open({ tempF: 61.4, windMph: 16.2, gustMph: 20 }))).toBe("61° · 16 mph wind");
    expect(weatherLabel(open({ tempF: 61, windMph: 16, gustMph: 30, storm: true }))).toBe("61° · 16 mph wind (gusts 30) · storms");
    expect(weatherLabel(open({ rainChance: 60 }))).toBe("65° · 5 mph wind · 60% rain");
    expect(weatherLabel(open({ precipMm: 0.5 }))).toBe("65° · 5 mph wind · light rain");
  });
});

describe("helpers", () => {
  it("builds the Open-Meteo URL in mph/°F/UTC", () => {
    const u = new URL(forecastUrl(28.5411, -81.3893, "2027-04-04", "2027-04-05"));
    expect(u.host).toBe("api.open-meteo.com");
    expect(u.searchParams.get("wind_speed_unit")).toBe("mph");
    expect(u.searchParams.get("temperature_unit")).toBe("fahrenheit");
    expect(u.searchParams.get("timezone")).toBe("GMT");
    expect(u.searchParams.get("end_date")).toBe("2027-04-05");
  });

  it("picks the most populous US geocoding match (real Frisco results, trimmed)", () => {
    const json = {
      results: [
        { name: "Frisco", latitude: 39.57443, longitude: -106.09752, admin1: "Colorado", country_code: "US", population: 3035 },
        { name: "Frisco", latitude: 33.15067, longitude: -96.82361, admin1: "Texas", country_code: "US", population: 154407 },
        { name: "Frisco", latitude: 31.59544, longitude: -85.8655, admin1: "Alabama", country_code: "US" },
      ],
    };
    expect(pickGeocode(json)).toEqual({ lat: 33.15067, lon: -96.82361 });
    expect(pickGeocode({})).toBeNull();
  });

  it("reads ESPN venue city + indoor flag, tolerating missing fields", () => {
    const json = {
      events: [
        { competitions: [{ venue: { fullName: "The Dome at America's Center", address: { city: "St. Louis", state: "MO" }, indoor: true }, competitors: [{ homeAway: "home", team: { abbreviation: "STL" } }, { homeAway: "away", team: { abbreviation: "DC" } }] }] },
        { competitions: [{ competitors: [{ homeAway: "home", team: { abbreviation: "ORL" } }, { homeAway: "away", team: { abbreviation: "HOU" } }] }] },
        { competitions: [{}] },
      ],
    };
    expect(parseEspnVenues(json)).toEqual([
      { home: "STL", away: "DC", city: "St. Louis", indoor: true },
      { home: "ORL", away: "HOU", city: null, indoor: null },
    ]);
  });

  it("has every team's stadium and matches city spellings", () => {
    expect(Object.keys(STADIUMS).sort()).toEqual(["BHAM", "CLB", "COL", "DAL", "DC", "HOU", "LOU", "ORL", "RI", "STL"]);
    expect(STADIUMS.STL.indoor).toBe(true);
    expect(sameCity("Saint Louis", "St. Louis")).toBe(true);
    expect(sameCity("Frisco", "Dallas")).toBe(false);
  });
});
