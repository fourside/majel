import { HOME_PLACE } from "../config.ts";

const wmoWeatherCodeLabels: Record<number, string> = {
  0: "快晴",
  1: "晴れ",
  2: "一部曇り",
  3: "曇り",
  45: "霧",
  48: "着氷性の霧",
  51: "弱い霧雨",
  53: "霧雨",
  55: "強い霧雨",
  61: "弱い雨",
  63: "雨",
  65: "強い雨",
  71: "弱い雪",
  73: "雪",
  75: "強い雪",
  80: "にわか雨",
  81: "強いにわか雨",
  95: "雷雨",
  96: "雹を伴う雷雨",
  99: "強い雹を伴う雷雨",
};

interface Observation {
  observedAt?: string;
  temperature: number;
  apparentTemperature: number;
  humidity: number;
  weatherCode: number;
  weatherDescription: string;
  windSpeed: number;
  precipitation: number;
}

export interface WeatherData extends Observation {
  location: string;
  region?: string;
}

const atPlace = (place: Place, observation: Observation): WeatherData => ({
  location: place.name,
  ...(place.region && { region: place.region }),
  ...observation,
});

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 32;
const DOMINANT_POPULATION_RATIO = 10;

export interface Place {
  name: string;
  latitude: number;
  longitude: number;
  region?: string;
}

export type ResolvedPlace =
  | { ok: true; place: Place }
  | { ok: false; ask: string };

interface GeoResult {
  name: string;
  latitude: number;
  longitude: number;
  country_code?: string;
  country?: string;
  admin1?: string;
  population?: number;
}

const regionOf = (r: GeoResult) =>
  r.country_code === "JP" ? r.admin1 : (r.country ?? r.admin1);

export function choosePlace(q: string, results: GeoResult[]): ResolvedPlace {
  const exact = results.filter((r) => r.name === q);
  const pool = exact.length > 0 ? exact : results;
  if (pool.length === 0) {
    return {
      ok: false,
      ask: `「${q}」という場所が見つかりませんでした。別の言い方で教えてもらえますか？`,
    };
  }
  const jp = pool.filter((r) => r.country_code === "JP");
  const byPop = (xs: GeoResult[]) =>
    [...xs].sort((a, b) => (b.population ?? 0) - (a.population ?? 0));
  const clearlyLargest = (xs: GeoResult[]): GeoResult | undefined => {
    if (xs.length === 1) return xs[0];
    const [a, b] = byPop(xs);
    return a &&
      b &&
      (a.population ?? 0) >= DOMINANT_POPULATION_RATIO * (b.population ?? 0) &&
      (a.population ?? 0) > 0
      ? a
      : undefined;
  };
  const chosen = jp.length > 0 ? clearlyLargest(jp) : clearlyLargest(pool);
  if (!chosen) {
    const regions = [
      ...new Set((jp.length > 0 ? jp : pool).map(regionOf).filter(Boolean)),
    ].slice(0, 3);
    return {
      ok: false,
      ask: `「${q}」は${regions.length > 1 ? `${regions.join("、")}などに` : "いくつか"}あります。どこの${q}ですか？`,
    };
  }
  return {
    ok: true,
    place: {
      name: q,
      latitude: chosen.latitude,
      longitude: chosen.longitude,
      ...(regionOf(chosen) && { region: regionOf(chosen) }),
    },
  };
}

export interface DayForecast {
  date: string;
  description: string;
  max: number;
  min: number;
  rainChance?: number;
}

const home = (): Place => ({ ...HOME_PLACE });

const describe = (code: number) =>
  wmoWeatherCodeLabels[code] ?? `不明(${code})`;

function remember<V>(cache: Map<string, V>, key: string, value: V) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

export interface Weather {
  resolvePlace(name?: string): Promise<ResolvedPlace>;
  getWeather(place?: Place): Promise<WeatherData>;
  getForecast(place?: Place): Promise<DayForecast[]>;
}

export function createWeather({
  fetch: get = fetch,
  now = Date.now,
}: { fetch?: typeof fetch; now?: () => number } = {}): Weather {
  const placeCache = new Map<string, ResolvedPlace>();
  const weatherCache = new Map<
    string,
    { observation: Observation; fetchedAt: number }
  >();
  const forecastCache = new Map<
    string,
    { data: DayForecast[]; fetchedAt: number }
  >();

  async function geocode(name: string): Promise<GeoResult[]> {
    const params = new URLSearchParams({
      name,
      count: "10",
      language: "ja",
      format: "json",
    });
    const res = await get(
      `https://geocoding-api.open-meteo.com/v1/search?${params}`,
    );
    if (!res.ok) throw new Error(`Open-Meteo geocoding error (${res.status})`);
    return ((await res.json()) as { results?: GeoResult[] }).results ?? [];
  }

  return {
    async resolvePlace(name) {
      const q = (name ?? "").trim();
      if (q === "" || q === HOME_PLACE.name) {
        return { ok: true, place: home() };
      }
      const cached = placeCache.get(q);
      if (cached) return cached;

      const names = /[都道府県市区町村]$/.test(q)
        ? [q]
        : [q, ...["市", "都", "府", "県", "町", "村"].map((x) => q + x)];
      let results: GeoResult[] = [];
      for (const n of names) {
        results = await geocode(n);
        if (results.length > 0) break;
      }
      const resolved = choosePlace(q, results);
      remember(placeCache, q, resolved);
      return resolved;
    },

    async getWeather(place = home()) {
      const { latitude: lat, longitude: lon } = place;
      const cacheKey = `${lat},${lon}`;
      const cached = weatherCache.get(cacheKey);
      if (cached) {
        if (now() - cached.fetchedAt < CACHE_TTL_MS) {
          console.log(`[weather] cache hit for ${cacheKey}`);
          return atPlace(place, cached.observation);
        }
        weatherCache.delete(cacheKey);
      }

      console.log(`[weather] fetching from API for ${cacheKey}`);
      const params = new URLSearchParams({
        latitude: String(lat),
        longitude: String(lon),
        current: [
          "temperature_2m",
          "apparent_temperature",
          "relative_humidity_2m",
          "weather_code",
          "wind_speed_10m",
          "precipitation",
        ].join(","),
        timezone: "Asia/Tokyo",
      });

      const res = await get(`https://api.open-meteo.com/v1/jma?${params}`);
      if (!res.ok) {
        throw new Error(
          `Open-Meteo API error (${res.status}): ${await res.text()}`,
        );
      }

      const data = await res.json();
      const current = data.current;
      const code = current.weather_code as number;

      const observation: Observation = {
        ...(typeof current.time === "string" && { observedAt: current.time }),
        temperature: current.temperature_2m,
        apparentTemperature: current.apparent_temperature,
        humidity: current.relative_humidity_2m,
        weatherCode: code,
        weatherDescription: describe(code),
        windSpeed: current.wind_speed_10m,
        precipitation: current.precipitation,
      };

      remember(weatherCache, cacheKey, { observation, fetchedAt: now() });
      return atPlace(place, observation);
    },

    async getForecast(place = home()) {
      const key = `${place.latitude},${place.longitude}`;
      const cached = forecastCache.get(key);
      if (cached && now() - cached.fetchedAt < CACHE_TTL_MS) return cached.data;
      const params = new URLSearchParams({
        latitude: String(place.latitude),
        longitude: String(place.longitude),
        daily:
          "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
        timezone: "auto",
        forecast_days: "2",
      });
      const res = await get(`https://api.open-meteo.com/v1/forecast?${params}`);
      if (!res.ok) throw new Error(`Open-Meteo forecast error (${res.status})`);
      const d = (await res.json()).daily as {
        time: string[];
        weather_code: number[];
        temperature_2m_max: number[];
        temperature_2m_min: number[];
        precipitation_probability_max: (number | null)[];
      };
      const data = d.time.map((date, i) => ({
        date,
        description: describe(d.weather_code[i]!),
        max: d.temperature_2m_max[i]!,
        min: d.temperature_2m_min[i]!,
        ...(typeof d.precipitation_probability_max[i] === "number" && {
          rainChance: d.precipitation_probability_max[i] as number,
        }),
      }));
      remember(forecastCache, key, { data, fetchedAt: now() });
      return data;
    },
  };
}

export function forecastSummary(f: DayForecast): string {
  const r = (n: number) => Math.round(n);
  return `${f.description} 最高${r(f.max)}度 最低${r(f.min)}度${f.rainChance !== undefined ? ` 降水確率${f.rainChance}%` : ""}`;
}
