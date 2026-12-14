import { readFile } from "node:fs/promises";
import { broadcast } from "../routes/ws.ts";
import type { SensorReport } from "../messages.ts";

const SENSORS_FILE =
  process.env.SENSORS_FILE ?? "/tmp/majel/majel_sensors.json";
const POLL_INTERVAL = Number(process.env.SENSOR_POLL_INTERVAL ?? 30_000);
const LIGHT_HISTORY_SPAN_MS = 60 * 60 * 1000;
const HISTORY_SIZE = Math.round(LIGHT_HISTORY_SPAN_MS / POLL_INTERVAL);

interface SensorReading {
  temperature: number;
  humidity: number;
  pressure: number;
  light: number;
  timestamp: string;
}

export interface SensorData {
  temperature: number | null;
  humidity: number | null;
  pressure: number | null;
  light: number | null;
  timestamp: string | null;
  lightHistory: number[];
}

const lightHistory: number[] = [];
let current: SensorReading | null = null;
let timerId: ReturnType<typeof setInterval> | undefined;

function validateReading(data: Record<string, unknown>): SensorReading | null {
  const required = [data.temperature, data.humidity, data.pressure, data.light];
  if (!required.every((v) => typeof v === "number") || !data.timestamp) {
    return null;
  }
  return data as unknown as SensorReading;
}

function addToLightHistory(
  history: number[],
  value: number,
  maxSize: number,
): void {
  history.push(value);
  if (history.length > maxSize) {
    history.shift();
  }
}

async function readSensorFile(): Promise<SensorReading | null> {
  try {
    const text = await readFile(SENSORS_FILE, "utf8");
    return validateReading(JSON.parse(text));
  } catch {
    return null;
  }
}

async function poll(): Promise<void> {
  const reading = await readSensorFile();
  if (reading) {
    current = reading;
    addToLightHistory(lightHistory, reading.light, HISTORY_SIZE);
    broadcast({ type: "sensors", data: report(reading) });
  }
}

function report(reading: SensorReading): SensorReport {
  const { temperature, humidity, pressure, light } = reading;
  return {
    temperature,
    humidity,
    pressure,
    light,
    lightHistory: [...lightHistory],
  };
}

export function latestSensorReport(): SensorReport | null {
  return current && report(current);
}

export function getSensorData(): SensorData {
  return {
    temperature: current?.temperature ?? null,
    humidity: current?.humidity ?? null,
    pressure: current?.pressure ?? null,
    light: current?.light ?? null,
    timestamp: current?.timestamp ?? null,
    lightHistory: [...lightHistory],
  };
}

export function startSensorService(): void {
  if (timerId !== undefined) return;
  console.log("Sensor service started (polling every 30s)");
  poll();
  timerId = setInterval(poll, POLL_INTERVAL);
}

export {
  addToLightHistory as _addToLightHistory,
  validateReading as _validateReading,
};
