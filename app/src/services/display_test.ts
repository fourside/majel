import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createDisplay,
  followSchedule,
  MANUAL_OVERRIDE_MS,
  parsePercent,
  type Percent,
} from "./display.ts";

const NIGHT = { offTime: "01:00", onTime: "06:00" };
const T0 = Date.parse("2026-12-14T12:00:00Z");

function screen() {
  const writes: number[] = [];
  let backlight: number | null = null;
  const display = createDisplay({
    write: async (raw) => {
      writes.push(raw);
      backlight = raw;
    },
    read: async () => backlight,
  });
  const brightness = (percent: number, at = T0) =>
    display.dispatch({
      kind: "brightness",
      brightness: parsePercent(percent)!,
      at,
    });
  const lux = (value: number, at = T0) =>
    display.dispatch({ kind: "lux", lux: value, at });
  const power = (on: boolean) => display.dispatch({ kind: "power", on });
  const lit = () => {
    const now = display.current();
    assert.ok(now.power === "on", "the screen is on");
    return now;
  };
  return { display, writes, brightness, lux, power, lit };
}

const at = (hhmm: string) => new Date(`2026-12-14T${hhmm}:00`);

test("display > the night schedule keeps the screen off from 01:00 until 06:00", async () => {
  for (const [time, on] of [
    ["00:00", true],
    ["00:59", true],
    ["01:00", false],
    ["03:00", false],
    ["05:59", false],
    ["06:00", true],
    ["12:00", true],
    ["23:59", true],
  ] as const) {
    const { display } = screen();
    await followSchedule(display, NIGHT)(at(time));
    assert.equal(display.current().power, on ? "on" : "off", time);
  }
});

test("display > an off window that wraps past midnight works the same as one inside a day", async () => {
  for (const [schedule, time, on] of [
    [{ offTime: "22:00", onTime: "06:00" }, "23:00", false],
    [{ offTime: "22:00", onTime: "06:00" }, "02:00", false],
    [{ offTime: "22:00", onTime: "06:00" }, "12:00", true],
    [{ offTime: "22:00", onTime: "06:00" }, "22:00", false],
    [{ offTime: "22:00", onTime: "06:00" }, "06:00", true],
  ] as const) {
    const { display } = screen();
    await followSchedule(display, schedule)(at(time));
    assert.equal(display.current().power, on ? "on" : "off", time);
  }
});

test("display > every event writes the resulting state to the backlight, so a restart puts the screen where the schedule says even if it was left elsewhere", async () => {
  for (const [time, raw] of [
    ["12:00", 255],
    ["03:00", 0],
  ] as const) {
    const { display, writes } = screen();
    await followSchedule(display, NIGHT)(at(time));
    assert.deepEqual(writes, [raw], time);
  }
});

test("display > the schedule acts only when its decision changes, so a screen turned off by hand stays off until the next switch", async () => {
  const { display, writes, power } = screen();
  const tick = followSchedule(display, NIGHT);
  await tick(at("12:00"));
  await power(false);
  await tick(at("12:01"));
  assert.equal(display.current().power, "off");
  await tick(at("01:00"));
  await tick(at("06:00"));
  assert.equal(display.current().power, "on");
  assert.deepEqual(writes, [255, 0, 0, 255]);
});

test("display > a brightness request during the night off window lights the screen and the screen reports itself on", async () => {
  const { display, writes, brightness } = screen();
  await followSchedule(display, NIGHT)(at("03:00"));
  await brightness(50);
  assert.deepEqual(display.current(), {
    power: "on",
    brightness: 50,
    mode: {
      kind: "manual",
      until: new Date(T0 + MANUAL_OVERRIDE_MS).toISOString(),
    },
  });
  assert.deepEqual(writes, [0, 128]);
});

test("display > turning the power on keeps a brightness set by hand within its override", async () => {
  const { display, writes, brightness, power, lit } = screen();
  await brightness(40);
  await power(true);
  assert.equal(lit().brightness, 40);
  assert.equal(await display.brightness(), 40);
  assert.deepEqual(writes, [102, 102]);
});

test("display > a brightness set by hand holds against the light sensor for five minutes, then the sensor takes over", async () => {
  const { display, brightness, lux, lit } = screen();
  await brightness(40);
  await lux(1000, T0 + MANUAL_OVERRIDE_MS - 1);
  assert.equal(lit().brightness, 40);
  await lux(1000, T0 + MANUAL_OVERRIDE_MS);
  assert.deepEqual(display.current(), {
    power: "on",
    brightness: 100,
    mode: { kind: "auto" },
  });
});

test("display > the light sensor never lights a screen that is off", async () => {
  const { display, writes, power, lux } = screen();
  await power(false);
  await lux(1000);
  assert.deepEqual(display.current(), { power: "off" });
  assert.deepEqual(writes, [0, 0]);
});

test("display > the light sensor maps a dark room to a quarter and a bright one to full, smoothly in between", async () => {
  const { display, writes, lux, lit } = screen();
  const percents: (number | false)[] = [];
  for (const value of [1, 9, 10, 70, 500, 501, 5000]) {
    await lux(value);
    const now = display.current();
    percents.push(now.power === "on" && now.brightness);
  }
  assert.deepEqual(percents, [25, 25, 25, 62, 100, 100, 100]);
  assert.deepEqual(writes, [64, 64, 64, 158, 255, 255, 255]);
  assert.equal(lit().mode.kind, "auto");
});

test("display > brightness zero still leaves the backlight faintly lit; only power off writes zero", async () => {
  const { writes, brightness, power } = screen();
  await brightness(0);
  await power(false);
  assert.deepEqual(writes, [10, 0]);
});

test("display > turning the power on from off lights it fully and hands brightness back to the light sensor", async () => {
  const { display, writes, brightness, power } = screen();
  await brightness(30);
  await power(false);
  await power(true);
  assert.deepEqual(display.current(), {
    power: "on",
    brightness: 100,
    mode: { kind: "auto" },
  });
  assert.deepEqual(writes, [77, 0, 255]);
});

test("display > the status reads the backlight back as a percentage, and nothing without a device", async () => {
  const { display, brightness } = screen();
  assert.equal(await display.brightness(), null);
  await brightness(73);
  assert.equal(await display.brightness(), 73);
});

test("display > brightness accepts only a number from 0 to 100", () => {
  for (const ok of [0, 0.5, 100]) assert.equal(parsePercent(ok), ok as Percent);
  for (const bad of [-1, 101, NaN, Infinity, "50", null, undefined])
    assert.equal(parsePercent(bad), null, String(bad));
});

test("display > a failed backlight write is reported to its caller, leaves the state as last written, and the next event writes normally", async () => {
  const writes: number[] = [];
  let failNext = false;
  const display = createDisplay({
    write: async (raw) => {
      if (failNext) {
        failNext = false;
        throw new Error("EIO");
      }
      writes.push(raw);
    },
    read: async () => null,
  });
  await display.dispatch({ kind: "power", on: false });
  failNext = true;
  await assert.rejects(display.dispatch({ kind: "power", on: true }), /EIO/);
  assert.deepEqual(display.current(), { power: "off" });
  await display.dispatch({ kind: "power", on: true });
  assert.deepEqual(display.current(), {
    power: "on",
    brightness: 100,
    mode: { kind: "auto" },
  });
  assert.deepEqual(writes, [0, 255]);
});
