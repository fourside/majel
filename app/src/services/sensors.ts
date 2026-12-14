import type { SensorReport } from "../messages.ts";
import { type Instant, msOf, parseInstant } from "../instant.ts";

export interface Reading {
  readonly at: Instant;
  readonly temperature: number | null;
  readonly humidity: number | null;
  readonly pressure: number | null;
  readonly light: number | null;
}

export interface Sensors {
  readonly reading: Reading | null;
  readonly lightHistory: readonly number[];
}

const NO_SENSORS: Sensors = { reading: null, lightHistory: [] };

const LIGHT_HISTORY_SPAN_MS = 60 * 60 * 1000;
export const LUX_MAX_AGE_MS = 2 * 60 * 1000;
export const READING_MAX_AGE_MS = 5 * 60 * 1000;

const measured = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function parseReading(text: string): Reading | null {
  const raw = parsed(text);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return null;
  const fields = raw as Record<string, unknown>;
  const at = parseInstant(fields.timestamp);
  if (at === null) return null;
  return {
    at,
    temperature: measured(fields.temperature),
    humidity: measured(fields.humidity),
    pressure: measured(fields.pressure),
    light: measured(fields.light),
  };
}

function recorded(
  sensors: Sensors,
  reading: Reading,
  historySize: number,
): Sensors {
  const lightHistory =
    reading.light === null
      ? sensors.lightHistory
      : [...sensors.lightHistory, reading.light].slice(-historySize);
  return { reading, lightHistory };
}

function reportOf(
  { temperature, humidity, pressure, light }: Reading,
  lightHistory: readonly number[],
): SensorReport {
  return {
    temperature,
    humidity,
    pressure,
    light,
    lightHistory: [...lightHistory],
  };
}

export function sensorReport({
  reading,
  lightHistory,
}: Sensors): SensorReport | null {
  return reading && reportOf(reading, lightHistory);
}

export function freshLux({ reading }: Sensors, now: number): number | null {
  if (reading === null || reading.light === null) return null;
  return now - msOf(reading.at) <= LUX_MAX_AGE_MS ? reading.light : null;
}

export type Room =
  | { kind: "unread" }
  | { kind: "stale"; at: Instant }
  | { kind: "fresh"; reading: Reading };

export function roomAt({ reading }: Sensors, now: number): Room {
  if (reading === null) return { kind: "unread" };
  return now - msOf(reading.at) <= READING_MAX_AGE_MS
    ? { kind: "fresh", reading }
    : { kind: "stale", at: reading.at };
}

export interface SensorFeed {
  current(): Sensors;
  poll(): Promise<void>;
}

export interface SensorFeedDeps {
  readText: () => Promise<string>;
  pollIntervalMs: number;
  onReport: (report: SensorReport) => void;
}

export function createSensorFeed({
  readText,
  pollIntervalMs,
  onReport,
}: SensorFeedDeps): SensorFeed {
  const historySize = Math.round(LIGHT_HISTORY_SPAN_MS / pollIntervalMs);
  let sensors = NO_SENSORS;
  return {
    current: () => sensors,
    async poll() {
      const reading = parseReading(await readText().catch(() => ""));
      if (reading === null) return;
      sensors = recorded(sensors, reading, historySize);
      onReport(reportOf(reading, sensors.lightHistory));
    },
  };
}
