import { test } from "node:test";
import assert from "node:assert/strict";
import { choosePlace, createWeather, type Weather } from "./weather.ts";
import { capabilitiesFor } from "../tools/executor.ts";
import { parseCall } from "./command.ts";
import { admitWithoutGate } from "./gate.ts";
import { alarmTimer } from "./timer.ts";

const offline = () => Promise.reject(new Error("no network"));

function answering(body: (url: URL) => object) {
  const urls: URL[] = [];
  const fetch = (u: string | URL | Request) => {
    const url = new URL(String(u));
    urls.push(url);
    return Promise.resolve(new Response(JSON.stringify(body(url))));
  };
  return { fetch: fetch as typeof globalThis.fetch, urls };
}

const current = (weather_code: number, extra: object = {}) => ({
  current: {
    temperature_2m: 5,
    apparent_temperature: 3,
    relative_humidity_2m: 60,
    weather_code,
    wind_speed_10m: 2,
    precipitation: 0,
    ...extra,
  },
});

const geo = (
  name: string,
  country_code: string,
  admin1: string,
  population: number,
  latitude = 0,
  longitude = 0,
) => ({
  name,
  latitude,
  longitude,
  country_code,
  country: country_code === "JP" ? "日本" : country_code,
  admin1,
  population,
});

const roomWith = (weather: Weather) => ({
  sensors: () => ({ reading: null, lightHistory: [] }),
  timer: alarmTimer(() => {}),
  weather,
});

for (const [code, description] of [
  [0, "快晴"],
  [65, "強い雨"],
  [95, "雷雨"],
  [999, "不明(999)"],
] as const) {
  test(`getWeather > weather code ${code} is described as ${description}`, async () => {
    const { fetch } = answering(() => current(code));
    const w = await createWeather({ fetch }).getWeather({
      name: "test",
      latitude: 1,
      longitude: 1,
    });
    assert.equal(w.weatherDescription, description);
  });
}

test("getWeather > after 32 places the oldest is forgotten and fetched again, the newest is not", async () => {
  const { fetch, urls } = answering(() => current(0));
  const weather = createWeather({ fetch });
  const at = (i: number) =>
    weather.getWeather({ name: "test", latitude: i, longitude: i });
  for (let i = 0; i < 40; i++) await at(i);
  assert.equal(urls.length, 40);
  await at(39);
  assert.equal(urls.length, 40);
  await at(0);
  assert.equal(urls.length, 41);
});

test("getWeather > a cached observation is reused for 10 minutes, then fetched again", async () => {
  const { fetch, urls } = answering(() => current(0));
  let clock = 0;
  const weather = createWeather({ fetch, now: () => clock });
  const place = { name: "test", latitude: 1, longitude: 1 };
  await weather.getWeather(place);
  clock = 10 * 60 * 1000 - 1;
  await weather.getWeather(place);
  assert.equal(urls.length, 1);
  clock = 10 * 60 * 1000;
  await weather.getWeather(place);
  assert.equal(urls.length, 2);
});

test("choosePlace > a single Japanese match wins over foreign ones", () => {
  const r = choosePlace("東京", [
    geo("東京", "JP", "東京都", 8_300_000, 35.69, 139.69),
    geo("東京", "CN", "某省", 9_000_000),
  ]);
  assert.deepEqual(r, {
    ok: true,
    place: {
      name: "東京",
      latitude: 35.69,
      longitude: 139.69,
      region: "東京都",
    },
  });
});

test("choosePlace > two Japanese places of similar size are asked about, not guessed", () => {
  const r = choosePlace("府中", [
    geo("府中", "JP", "東京都", 260_000),
    geo("府中", "JP", "広島県", 52_000),
  ]);
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.ask : "", /東京都、広島県.*どこの府中/);
});

test("choosePlace > abroad, a place 10x bigger than the next wins; otherwise ask", () => {
  const london = choosePlace("ロンドン", [
    geo("ロンドン", "GB", "England", 8_900_000, 51.5, -0.13),
    geo("ロンドン", "CA", "Ontario", 380_000),
  ]);
  assert.equal(london.ok && london.place.region, "GB");
  const close = choosePlace("スプリングフィールド", [
    geo("スプリングフィールド", "US", "Illinois", 114_000),
    geo("スプリングフィールド", "US", "Missouri", 169_000),
  ]);
  assert.equal(close.ok, false);
});

test("choosePlace > nothing found asks for another name", () => {
  const r = choosePlace("ほげ村", []);
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.ask : "", /見つかりませんでした/);
});

test("resolvePlace > home and empty names never call the network", async () => {
  const weather = createWeather({ fetch: offline });
  for (const n of [undefined, "", "  ", "川崎"]) {
    const r = await weather.resolvePlace(n);
    assert.equal(r.ok && r.place.name, "川崎");
  }
});

test("resolvePlace > sends only the place name to geocoding", async () => {
  const { fetch, urls } = answering(() => ({
    results: [geo("札幌", "JP", "北海道", 1_900_000, 43.06, 141.35)],
  }));
  const r = await createWeather({ fetch }).resolvePlace("札幌");
  assert.equal(r.ok && r.place.latitude, 43.06);
  const q = urls[0]!.searchParams;
  assert.deepEqual([...q.keys()].sort(), [
    "count",
    "format",
    "language",
    "name",
  ]);
  assert.equal(q.get("name"), "札幌");
});

test("get_weather > a proposal with model coordinates is refused before anything runs (they are not in the schema)", () => {
  const r = parseCall(
    {
      name: "get_weather",
      args: { location_name: "東京", latitude: 51.5, longitude: -0.12 },
    },
    capabilitiesFor("full", roomWith(createWeather({ fetch: offline }))).tools,
  );
  assert.ok(r.kind === "invalid");
  assert.match(r.hint, /latitude/);
});

test("get_weather > an unresolvable place becomes a question, with no weather call", async () => {
  const { fetch, urls } = answering(() => ({
    results: [
      geo("府中", "JP", "東京都", 260_000),
      geo("府中", "JP", "広島県", 52_000),
    ],
  }));
  const capabilities = capabilitiesFor(
    "full",
    roomWith(createWeather({ fetch })),
  );
  const authorized = admitWithoutGate(
    { kind: "get_weather", place: "府中" },
    capabilities,
  );
  assert.ok(authorized);
  const r = await capabilities.run(authorized);
  assert.ok(r.kind === "ask");
  assert.match(r.question, /どこの府中/);
  assert.equal(urls.length, 1);
  assert.match(urls[0]!.hostname, /geocoding/);
});

test("getWeather > the answer carries the place's region and the observation time", async () => {
  const { fetch } = answering(() => current(1, { time: "2026-12-12T22:00" }));
  const w = await createWeather({ fetch }).getWeather({
    name: "府中",
    latitude: 35.67,
    longitude: 139.48,
    region: "東京都",
  });
  assert.equal(w.region, "東京都");
  assert.equal(w.observedAt, "2026-12-12T22:00");
});

test("resolvePlace > a bare Japanese name is retried with 市/都/府/県 (geocoding knows 札幌市, not 札幌)", async () => {
  const { fetch, urls } = answering((url) => ({
    results:
      url.searchParams.get("name") === "札幌市"
        ? [geo("札幌市", "JP", "北海道", 1_973_832, 43.07, 141.35)]
        : [],
  }));
  const r = await createWeather({ fetch }).resolvePlace("札幌");
  assert.deepEqual(
    urls.map((u) => u.searchParams.get("name")),
    ["札幌", "札幌市"],
  );
  assert.deepEqual(r.ok && [r.place.name, r.place.region], ["札幌", "北海道"]);
});

test("getWeather > two names for the same coordinates each get their own name, from one fetch", async () => {
  const { fetch, urls } = answering(() => current(1));
  const weather = createWeather({ fetch });
  const a = await weather.getWeather({
    name: "川崎",
    region: "神奈川県",
    latitude: 35.53,
    longitude: 139.7,
  });
  const b = await weather.getWeather({
    name: "自宅",
    latitude: 35.53,
    longitude: 139.7,
  });
  assert.equal(a.location, "川崎");
  assert.equal(a.region, "神奈川県");
  assert.equal(b.location, "自宅");
  assert.equal(b.region, undefined);
  assert.equal(urls.length, 1);
});
