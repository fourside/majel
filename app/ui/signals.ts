import { signal } from "@preact/signals";

export type Phase =
  | "listening"
  | "transcribing"
  | "thinking"
  | "speaking"
  | "followup"
  | "done";

export interface SensorData {
  temperature?: number;
  humidity?: number;
  pressure?: number;
  light?: number;
  lightHistory?: number[];
}

export const statusPhase = signal<Phase>("done");
export const isDisconnected = signal(false);
export const sensorData = signal<SensorData | null>(null);
export const lastTranscription = signal("");
export const responseText = signal<string | null>(null);
export const responseError = signal<string | null>(null);

export interface TimerData {
  active: boolean;
  label: string;
  remainingSec: number | null;
}
export const timerData = signal<TimerData | null>(null);

export function resetSignals(): void {
  statusPhase.value = "done";
  isDisconnected.value = false;
  sensorData.value = null;
  lastTranscription.value = "";
  responseText.value = null;
  responseError.value = null;
  timerData.value = null;
}

export const currentSprite = signal<string | null>(null);
