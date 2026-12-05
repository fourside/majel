import { test } from "node:test";
import assert from "node:assert/strict";
import { _weatherCache, _weatherLabels, getWeather } from "./weather.ts";

// ── weatherLabels ──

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

// ── キャッシュ件数の上限 ──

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
      await getWeather(i, i, "test");
    }
    assert.deepStrictEqual(_weatherCache.size, 32);
    assert.deepStrictEqual(_weatherCache.has("0,0"), false);
    assert.deepStrictEqual(_weatherCache.has("39,39"), true);
  } finally {
    globalThis.fetch = originalFetch;
    _weatherCache.clear();
  }
});
