import { test } from "node:test";
import assert from "node:assert/strict";
import { _weatherCache, _weatherLabels, getWeather } from "./weather.ts";

test("weatherLabels > 0 → 快晴", () => {
  assert.deepStrictEqual(_weatherLabels[0], "快晴");
});

test("weatherLabels > 65 → 強い雨", () => {
  assert.deepStrictEqual(_weatherLabels[65], "強い雨");
});

test("weatherLabels > 95 → 雷雨", () => {
  assert.deepStrictEqual(_weatherLabels[95], "雷雨");
});

test("weatherLabels > undefined code → undefined", () => {
  assert.deepStrictEqual(_weatherLabels[999], undefined);
});

test("getWeather > cache is capped and evicts oldest entry", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          current: {
            temperature_2m: 20,
            apparent_temperature: 20,
            relative_humidity_2m: 50,
            weather_code: 0,
            wind_speed_10m: 1,
            precipitation: 0,
          },
        }),
      ),
    );
  try {
    _weatherCache.clear();
    for (let i = 0; i < 40; i++) {
      await getWeather({ name: "test", latitude: i, longitude: i });
    }
    assert.deepStrictEqual(_weatherCache.size, 32);
    assert.deepStrictEqual(_weatherCache.has("0,0"), false);
    assert.deepStrictEqual(_weatherCache.has("39,39"), true);
  } finally {
    globalThis.fetch = originalFetch;
    _weatherCache.clear();
  }
});

import { choosePlace, resolvePlace, _placeCache } from "./weather.ts";
import { capabilitiesFor } from "../tools/executor.ts";
import { parseCall } from "./command.ts";
import { admitWithoutGate } from "./gate.ts";
import { alarmTimer } from "./timer.ts";

const NO_ROOM = {
  sensors: () => ({ reading: null, lightHistory: [] }),
  timer: alarmTimer(() => {}),
};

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
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error("no network for home");
  };
  try {
    for (const n of [undefined, "", "  ", "川崎"]) {
      const r = await resolvePlace(n);
      assert.equal(r.ok && r.place.name, "川崎");
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("resolvePlace > sends only the place name to geocoding", async () => {
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (u) => {
    urls.push(String(u));
    return Promise.resolve(
      new Response(
        JSON.stringify({
          results: [geo("札幌", "JP", "北海道", 1_900_000, 43.06, 141.35)],
        }),
      ),
    );
  };
  try {
    _placeCache.clear();
    const r = await resolvePlace("札幌");
    assert.equal(r.ok && r.place.latitude, 43.06);
    const q = new URL(urls[0]!).searchParams;
    assert.deepEqual([...q.keys()].sort(), [
      "count",
      "format",
      "language",
      "name",
    ]);
    assert.equal(q.get("name"), "札幌");
  } finally {
    globalThis.fetch = originalFetch;
    _placeCache.clear();
  }
});

test("get_weather > a proposal with model coordinates is refused before anything runs (they are not in the schema)", () => {
  const r = parseCall(
    {
      name: "get_weather",
      args: { location_name: "東京", latitude: 51.5, longitude: -0.12 },
    },
    capabilitiesFor("full", NO_ROOM).tools,
  );
  assert.ok(r.kind === "invalid");
  assert.match(r.hint, /latitude/);
});

test("get_weather > an unresolvable place becomes a question, with no weather call", async () => {
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (u) => {
    urls.push(String(u));
    return Promise.resolve(
      new Response(
        JSON.stringify({
          results: [
            geo("府中", "JP", "東京都", 260_000),
            geo("府中", "JP", "広島県", 52_000),
          ],
        }),
      ),
    );
  };
  try {
    _placeCache.clear();
    const capabilities = capabilitiesFor("full", NO_ROOM);
    const authorized = admitWithoutGate(
      { kind: "get_weather", place: "府中" },
      capabilities,
    );
    assert.ok(authorized);
    const r = await capabilities.run(authorized);
    assert.ok(r.kind === "ask");
    assert.match(r.question, /どこの府中/);
    assert.equal(urls.length, 1);
    assert.match(urls[0]!, /geocoding/);
  } finally {
    globalThis.fetch = originalFetch;
    _placeCache.clear();
  }
});

test("getWeather > the answer carries the place's region and the observation time", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          current: {
            time: "2026-12-12T22:00",
            temperature_2m: 5,
            apparent_temperature: 3,
            relative_humidity_2m: 60,
            weather_code: 1,
            wind_speed_10m: 2,
            precipitation: 0,
          },
        }),
      ),
    );
  try {
    _weatherCache.clear();
    const w = await getWeather({
      name: "府中",
      latitude: 35.67,
      longitude: 139.48,
      region: "東京都",
    });
    assert.equal(w.region, "東京都");
    assert.equal(w.observedAt, "2026-12-12T22:00");
  } finally {
    globalThis.fetch = originalFetch;
    _weatherCache.clear();
  }
});

test("resolvePlace > a bare Japanese name is retried with 市/都/府/県 (geocoding knows 札幌市, not 札幌)", async () => {
  const originalFetch = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (u) => {
    const name = new URL(String(u)).searchParams.get("name")!;
    asked.push(name);
    const results =
      name === "札幌市"
        ? [geo("札幌市", "JP", "北海道", 1_973_832, 43.07, 141.35)]
        : [];
    return Promise.resolve(new Response(JSON.stringify({ results })));
  };
  try {
    _placeCache.clear();
    const r = await resolvePlace("札幌");
    assert.deepEqual(asked, ["札幌", "札幌市"]);
    assert.deepEqual(r.ok && [r.place.name, r.place.region], [
      "札幌",
      "北海道",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    _placeCache.clear();
  }
});

test("getWeather > two names for the same coordinates each get their own name, from one fetch", async () => {
  const originalFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = () => {
    fetches++;
    return Promise.resolve(
      new Response(
        JSON.stringify({
          current: {
            temperature_2m: 5,
            apparent_temperature: 3,
            relative_humidity_2m: 60,
            weather_code: 1,
            wind_speed_10m: 2,
            precipitation: 0,
          },
        }),
      ),
    );
  };
  try {
    _weatherCache.clear();
    const a = await getWeather({
      name: "川崎",
      region: "神奈川県",
      latitude: 35.53,
      longitude: 139.7,
    });
    const b = await getWeather({
      name: "自宅",
      latitude: 35.53,
      longitude: 139.7,
    });
    assert.equal(a.location, "川崎");
    assert.equal(a.region, "神奈川県");
    assert.equal(b.location, "自宅");
    assert.equal(b.region, undefined);
    assert.equal(fetches, 1);
  } finally {
    globalThis.fetch = originalFetch;
    _weatherCache.clear();
  }
});
