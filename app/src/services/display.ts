import { readdir, readFile, writeFile } from "node:fs/promises";
import { type Instant, instantAt, msOf } from "../instant.ts";
import type { DisplaySchedule } from "../config.ts";

declare const percent: unique symbol;

export type Percent = number & { readonly [percent]: true };

export type BrightnessMode =
  | { kind: "auto" }
  | { kind: "manual"; until: Instant };

export type Display =
  | { power: "off" }
  | { power: "on"; brightness: Percent; mode: BrightnessMode };

export type DisplayEvent =
  | { kind: "schedule"; on: boolean }
  | { kind: "power"; on: boolean }
  | { kind: "brightness"; brightness: Percent; at: number }
  | { kind: "lux"; lux: number; at: number };

export interface Backlight {
  write(raw: number): Promise<void>;
  read(): Promise<number | null>;
}

export const MANUAL_OVERRIDE_MS = 5 * 60 * 1000;
const MAX_RAW = 255;
const MIN_RAW = 10;

const FULL = 100 as Percent;
const LIT: Display = { power: "on", brightness: FULL, mode: { kind: "auto" } };

export function parsePercent(value: unknown): Percent | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100
    ? (value as Percent)
    : null;
}

function luxToPercent(lux: number): Percent {
  if (lux < 10) return 25 as Percent;
  if (lux > 500) return FULL;
  const ratio = (Math.log(lux) - Math.log(10)) / (Math.log(500) - Math.log(10));
  return Math.round(25 + ratio * 75) as Percent;
}

const powered = (display: Display, on: boolean): Display =>
  !on ? { power: "off" } : display.power === "on" ? display : LIT;

function displayAfter(display: Display, event: DisplayEvent): Display {
  switch (event.kind) {
    case "schedule":
    case "power":
      return powered(display, event.on);
    case "brightness":
      return {
        power: "on",
        brightness: event.brightness,
        mode: {
          kind: "manual",
          until: instantAt(event.at + MANUAL_OVERRIDE_MS),
        },
      };
    case "lux": {
      if (display.power === "off") return display;
      const { mode } = display;
      if (mode.kind === "manual" && event.at < msOf(mode.until)) return display;
      return {
        power: "on",
        brightness: luxToPercent(event.lux),
        mode: { kind: "auto" },
      };
    }
  }
}

function rawBacklight(display: Display): number {
  if (display.power === "off") return 0;
  return Math.max(
    MIN_RAW,
    Math.min(MAX_RAW, Math.round((display.brightness / 100) * MAX_RAW)),
  );
}

function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function scheduledOn(
  { offTime, onTime }: DisplaySchedule,
  minutes: number,
): boolean {
  const off = minutesOf(offTime);
  const on = minutesOf(onTime);
  const inOffWindow =
    off <= on ? minutes >= off && minutes < on : minutes >= off || minutes < on;
  return !inOffWindow;
}

export interface DisplayController {
  current(): Display;
  dispatch(event: DisplayEvent): Promise<void>;
  brightness(): Promise<number | null>;
}

export function createDisplay(backlight: Backlight): DisplayController {
  let display: Display = LIT;
  let writing: Promise<void> = Promise.resolve();
  return {
    current: () => display,
    dispatch(event) {
      const applied = writing.then(async () => {
        const next = displayAfter(display, event);
        await backlight.write(rawBacklight(next));
        display = next;
      });
      writing = applied.catch(() => {});
      return applied;
    },
    async brightness() {
      const raw = await backlight.read();
      return raw === null ? null : Math.round((raw / MAX_RAW) * 100);
    },
  };
}

export function followSchedule(
  display: DisplayController,
  schedule: DisplaySchedule,
): (now: Date) => Promise<void> {
  let last: boolean | null = null;
  return async (now) => {
    const on = scheduledOn(schedule, now.getHours() * 60 + now.getMinutes());
    if (on === last) return;
    await display.dispatch({ kind: "schedule", on });
    last = on;
  };
}

const BACKLIGHT_DIR = "/sys/class/backlight";

async function detectBacklightPath(): Promise<string | null> {
  try {
    for (const entry of await readdir(BACKLIGHT_DIR, { withFileTypes: true })) {
      if (entry.isDirectory() || entry.isSymbolicLink()) {
        return `${BACKLIGHT_DIR}/${entry.name}/brightness`;
      }
    }
  } catch {}
  return null;
}

export function sysfsBacklight(): Backlight {
  let found: Promise<string | null> | undefined;
  const path = () =>
    (found ??= detectBacklightPath().then((p) => {
      console.log(
        p
          ? `[display] Backlight path: ${p}`
          : "[display] No backlight device found (dev mode)",
      );
      return p;
    }));
  return {
    async write(raw) {
      const p = await path();
      if (!p) {
        console.log(`[display] backlight ${raw} — stub`);
        return;
      }
      await writeFile(p, String(raw));
    },
    async read() {
      const p = await path();
      if (!p) return null;
      try {
        const value = parseInt((await readFile(p, "utf8")).trim(), 10);
        return Number.isFinite(value) ? value : null;
      } catch {
        return null;
      }
    },
  };
}
