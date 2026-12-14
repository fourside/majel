import { test } from "node:test";
import assert from "node:assert/strict";
import type { SensorReport } from "../messages.ts";
import { createSensorFeed, freshLux, LUX_MAX_AGE_MS } from "./sensors.ts";

const AT = "2026-12-14T10:00:00.123456+09:00";
const AT_MS = Date.parse(AT);

const healthy = {
  temperature: 22.5,
  humidity: 48.1,
  pressure: 1013.25,
  light: 320.4,
  timestamp: AT,
};

function feed(pollIntervalMs = 30_000) {
  let file = "";
  const reports: SensorReport[] = [];
  const sensors = createSensorFeed({
    readText: async () => file,
    pollIntervalMs,
    onReport: (r) => reports.push(r),
  });
  const write = async (content: unknown) => {
    file = typeof content === "string" ? content : JSON.stringify(content);
    await sensors.poll();
  };
  return { sensors, write, reports };
}

test("sensors > a healthy reading is reported to the screen and kept with its time", async () => {
  const { sensors, write, reports } = feed();
  await write(healthy);
  assert.deepStrictEqual(reports, [
    {
      temperature: 22.5,
      humidity: 48.1,
      pressure: 1013.25,
      light: 320.4,
      lightHistory: [320.4],
    },
  ]);
  assert.deepStrictEqual(sensors.current().reading, {
    at: AT,
    temperature: 22.5,
    humidity: 48.1,
    pressure: 1013.25,
    light: 320.4,
  });
});

test("sensors > one failing sensor does not freeze the others", async () => {
  const { sensors, write, reports } = feed();
  await write(healthy);
  await write({
    ...healthy,
    temperature: 23.0,
    light: null,
    timestamp: "2026-12-14T10:00:30+09:00",
  });
  assert.deepStrictEqual(sensors.current().reading, {
    at: "2026-12-14T10:00:30+09:00",
    temperature: 23.0,
    humidity: 48.1,
    pressure: 1013.25,
    light: null,
  });
  assert.deepStrictEqual(reports.at(-1), {
    temperature: 23.0,
    humidity: 48.1,
    pressure: 1013.25,
    light: null,
    lightHistory: [320.4],
  });
});

test("sensors > a field that is missing or not a number counts as that sensor failing", async () => {
  const { sensors, write } = feed();
  await write({ humidity: "48", pressure: Infinity, light: 5, timestamp: AT });
  assert.deepStrictEqual(sensors.current().reading, {
    at: AT,
    temperature: null,
    humidity: null,
    pressure: null,
    light: 5,
  });
});

test("sensors > a file that cannot be read or has no valid time changes nothing", async () => {
  const { sensors, write, reports } = feed();
  await write(healthy);
  for (const bad of [
    "",
    "not json",
    "[]",
    "null",
    { ...healthy, timestamp: undefined },
    { ...healthy, timestamp: "yesterday" },
  ]) {
    await write(bad);
  }
  assert.equal(reports.length, 1);
  assert.equal(sensors.current().reading?.at, AT);
});

test("sensors > a file that fails to read changes nothing", async () => {
  const reports: SensorReport[] = [];
  const sensors = createSensorFeed({
    readText: async () => {
      throw new Error("ENOENT");
    },
    pollIntervalMs: 30_000,
    onReport: (r) => reports.push(r),
  });
  await sensors.poll();
  assert.deepStrictEqual(sensors.current(), {
    reading: null,
    lightHistory: [],
  });
  assert.deepStrictEqual(reports, []);
});

test("sensors > the light history spans one hour of polls, oldest dropped first", async () => {
  const { sensors, write } = feed(10 * 60 * 1000);
  for (let lux = 1; lux <= 8; lux++) await write({ ...healthy, light: lux });
  assert.deepStrictEqual(sensors.current().lightHistory, [3, 4, 5, 6, 7, 8]);
});

test("sensors > lux is usable only while the reading is fresh and the light sensor worked", async () => {
  const { sensors, write } = feed();
  assert.equal(freshLux(sensors.current(), AT_MS), null);
  await write(healthy);
  assert.equal(freshLux(sensors.current(), AT_MS), 320.4);
  assert.equal(freshLux(sensors.current(), AT_MS + LUX_MAX_AGE_MS), 320.4);
  assert.equal(freshLux(sensors.current(), AT_MS + LUX_MAX_AGE_MS + 1), null);
  assert.equal(freshLux(sensors.current(), AT_MS - LUX_MAX_AGE_MS - 1), null);
  await write({ ...healthy, light: null });
  assert.equal(freshLux(sensors.current(), AT_MS), null);
});
