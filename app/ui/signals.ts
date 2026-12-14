import { signal } from "@preact/signals";
import type { SensorReport } from "../src/messages.ts";

export const sensorData = signal<SensorReport | null>(null);

export const currentSprite = signal<string | null>(null);
