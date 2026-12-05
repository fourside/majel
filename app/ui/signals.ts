import { signal } from "@preact/signals";

export type Phase =
  | "listening"
  | "transcribing"
  | "thinking"
  | "speaking"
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

export interface AudioPlaybackData {
  state: "idle" | "playing" | "paused";
  label: string;
}
export const audioPlayback = signal<AudioPlaybackData>({
  state: "idle",
  label: "",
});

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
  audioPlayback.value = { state: "idle", label: "" };
  timerData.value = null;
}
