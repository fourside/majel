import { config } from "../config.ts";

/** WMO 天気コードの日本語ラベル */
const weatherLabels: Record<number, string> = {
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

// テスト用にexport
export { weatherCache as _weatherCache, weatherLabels as _weatherLabels };

export interface WeatherData {
  location: string;
  /** 都道府県・国（同じ名前の場所を取り違えていないかを答えに残す） */
  region?: string;
  /** 観測の時刻（Open-Meteo の current.time、日本時間） */
  observedAt?: string;
  temperature: number;
  apparentTemperature: number;
  humidity: number;
  weatherCode: number;
  weatherDescription: string;
  windSpeed: number;
  precipitation: number;
}

/** インメモリキャッシュ（10分有効） */
const CACHE_TTL_MS = 10 * 60 * 1000;
/** キャッシュの最大件数（任意座標の指定でメモリが増え続けないように） */
const MAX_CACHE_ENTRIES = 32;
const weatherCache = new Map<
  string,
  { data: WeatherData; fetchedAt: number }
>();

export interface Place {
  name: string;
  latitude: number;
  longitude: number;
  region?: string;
}

export type ResolvedPlace =
  | { ok: true; place: Place }
  /** ask: 利用者に聞き返す文（見つからない・候補が絞れない） */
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

const placeCache = new Map<string, ResolvedPlace>();
// テスト用にexport
export { placeCache as _placeCache };

const home = (): Place => ({
  name: config.weatherLocationName,
  latitude: config.weatherLat,
  longitude: config.weatherLon,
});

/**
 * 場所の名前 → 座標。座標はモデルから受け取らず、自宅の設定か Open-Meteo の geocoding で決める。
 * 外部に送るのは場所の名前だけ。候補が一つに絞れなければ聞き返す（推測で選ばない）
 */
export async function resolvePlace(name?: string): Promise<ResolvedPlace> {
  const q = (name ?? "").trim();
  if (q === "" || q === config.weatherLocationName) {
    return { ok: true, place: home() };
  }
  const cached = placeCache.get(q);
  if (cached) return cached;

  // geocoding は日本語の地名を「札幌市」「東京都」の形でしか持たない。見つからなければ行政区分を付けて引き直す
  const names = /[都道府県市区町村]$/.test(q)
    ? [q]
    : [q, ...["市", "都", "府", "県", "町", "村"].map((x) => q + x)];
  let results: GeoResult[] = [];
  for (const n of names) {
    results = await geocode(n);
    if (results.length > 0) break;
  }
  const resolved = choosePlace(q, results);
  if (placeCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = placeCache.keys().next().value;
    if (oldest !== undefined) placeCache.delete(oldest);
  }
  placeCache.set(q, resolved);
  return resolved;
}

async function geocode(name: string): Promise<GeoResult[]> {
  const params = new URLSearchParams({
    name,
    count: "10",
    language: "ja",
    format: "json",
  });
  const res = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?${params}`,
  );
  if (!res.ok) throw new Error(`Open-Meteo geocoding error (${res.status})`);
  return ((await res.json()) as { results?: GeoResult[] }).results ?? [];
}

const regionOf = (r: GeoResult) =>
  r.country_code === "JP" ? r.admin1 : (r.country ?? r.admin1);

/** 名前が一致する候補から一つ選ぶ。日本の候補が一つならそれ、なければ人口が 10 倍以上離れた最大のもの */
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
  const pick = (xs: GeoResult[]): GeoResult | undefined => {
    if (xs.length === 1) return xs[0];
    const [a, b] = byPop(xs);
    return a &&
      b &&
      (a.population ?? 0) >= 10 * (b.population ?? 0) &&
      (a.population ?? 0) > 0
      ? a
      : undefined;
  };
  const chosen = jp.length > 0 ? pick(jp) : pick(pool);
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

/** Open-Meteo API から現在の天気情報を取得（キャッシュ付き）。場所は resolvePlace() の結果 */
export async function getWeather(place: Place = home()): Promise<WeatherData> {
  const { latitude: lat, longitude: lon, name: locationName } = place;
  const cacheKey = `${lat},${lon}`;
  const cached = weatherCache.get(cacheKey);
  if (cached) {
    if (Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
      console.log(`[weather] cache hit for ${cacheKey}`);
      return cached.data;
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

  const res = await fetch(`https://api.open-meteo.com/v1/jma?${params}`);
  if (!res.ok) {
    throw new Error(
      `Open-Meteo API error (${res.status}): ${await res.text()}`,
    );
  }

  const data = await res.json();
  const current = data.current;
  const code = current.weather_code as number;

  const result: WeatherData = {
    location: locationName,
    ...(place.region && { region: place.region }),
    ...(typeof current.time === "string" && { observedAt: current.time }),
    temperature: current.temperature_2m,
    apparentTemperature: current.apparent_temperature,
    humidity: current.relative_humidity_2m,
    weatherCode: code,
    weatherDescription: weatherLabels[code] ?? `不明(${code})`,
    windSpeed: current.wind_speed_10m,
    precipitation: current.precipitation,
  };

  if (weatherCache.size >= MAX_CACHE_ENTRIES) {
    // Map は挿入順なので先頭が最も古い
    const oldest = weatherCache.keys().next().value;
    if (oldest !== undefined) weatherCache.delete(oldest);
  }
  weatherCache.set(cacheKey, { data: result, fetchedAt: Date.now() });
  return result;
}

export interface DayForecast {
  /** その土地の日付（YYYY-MM-DD） */
  date: string;
  description: string;
  max: number;
  min: number;
  /** 降水確率（%）。取れなければ undefined */
  rainChance?: number;
}

const forecastCache = new Map<
  string,
  { data: DayForecast[]; fetchedAt: number }
>();
export { forecastCache as _forecastCache };

/** 今日と明日の予報（Open-Meteo forecast の daily、その土地の日付）。キャッシュ 10 分 */
export async function getForecast(
  place: Place = home(),
): Promise<DayForecast[]> {
  const key = `${place.latitude},${place.longitude}`;
  const cached = forecastCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS)
    return cached.data;
  const params = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    daily:
      "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    timezone: "auto",
    forecast_days: "2",
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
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
    description:
      weatherLabels[d.weather_code[i]!] ?? `不明(${d.weather_code[i]})`,
    max: d.temperature_2m_max[i]!,
    min: d.temperature_2m_min[i]!,
    ...(typeof d.precipitation_probability_max[i] === "number" && {
      rainChance: d.precipitation_probability_max[i] as number,
    }),
  }));
  if (forecastCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = forecastCache.keys().next().value;
    if (oldest !== undefined) forecastCache.delete(oldest);
  }
  forecastCache.set(key, { data, fetchedAt: Date.now() });
  return data;
}

/** 予報 1 日分の読み上げやすい要約（「晴れ 最高12度 最低4度 降水確率10%」）。評価の偽の家と同じ形 */
export function forecastSummary(f: DayForecast): string {
  const r = (n: number) => Math.round(n);
  return `${f.description} 最高${r(f.max)}度 最低${r(f.min)}度${f.rainChance !== undefined ? ` 降水確率${f.rainChance}%` : ""}`;
}
