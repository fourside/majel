import { assertEquals } from "@std/assert";
import { _weatherCache, _weatherLabels, getWeather } from "./weather.ts";

// ── weatherLabels ──

Deno.test("weatherLabels > 0 → 快晴", () => {
  assertEquals(_weatherLabels[0], "快晴");
});

Deno.test("weatherLabels > 65 → 強い雨", () => {
  assertEquals(_weatherLabels[65], "強い雨");
});

Deno.test("weatherLabels > 95 → 雷雨", () => {
  assertEquals(_weatherLabels[95], "雷雨");
});

Deno.test("weatherLabels > undefined code → undefined", () => {
  assertEquals(_weatherLabels[999], undefined);
});

// ── キャッシュ件数の上限 ──

Deno.test("getWeather > cache is capped and evicts oldest entry", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () =>
    Promise.resolve(
      new Response(JSON.stringify({
        current: {
          temperature_2m: 20,
          apparent_temperature: 20,
          relative_humidity_2m: 50,
          weather_code: 0,
          wind_speed_10m: 1,
          precipitation: 0,
        },
      })),
    );
  try {
    _weatherCache.clear();
    for (let i = 0; i < 40; i++) {
      await getWeather(i, i, "test");
    }
    assertEquals(_weatherCache.size, 32);
    assertEquals(_weatherCache.has("0,0"), false);
    assertEquals(_weatherCache.has("39,39"), true);
  } finally {
    globalThis.fetch = originalFetch;
    _weatherCache.clear();
  }
});
