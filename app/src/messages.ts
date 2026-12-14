export type TimerStatus =
  | { kind: "idle" }
  | { kind: "running"; remainingMs: number }
  | { kind: "ringing" };

export interface SensorReport {
  temperature: number | null;
  humidity: number | null;
  pressure: number | null;
  light: number | null;
  lightHistory: number[];
}

export type VoiceStatus =
  | { phase: "listening" }
  | { phase: "thinking"; transcription: string }
  | { phase: "speaking"; response: string }
  | { phase: "followup" }
  | { phase: "done" };

export type ServerMessage =
  | { type: "sensors"; data: SensorReport }
  | { type: "status"; data: VoiceStatus }
  | { type: "timer"; data: TimerStatus };

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isMeasurement = (value: unknown): value is number | null =>
  value === null || isNumber(value);

function sensorReport(data: Fields): SensorReport | null {
  const { temperature, humidity, pressure, light, lightHistory } = data;
  if (
    !isMeasurement(temperature) ||
    !isMeasurement(humidity) ||
    !isMeasurement(pressure) ||
    !isMeasurement(light) ||
    !Array.isArray(lightHistory) ||
    !lightHistory.every(isNumber)
  )
    return null;
  return { temperature, humidity, pressure, light, lightHistory };
}

function voiceStatus(data: Fields): VoiceStatus | null {
  switch (data.phase) {
    case "listening":
    case "followup":
    case "done":
      return { phase: data.phase };
    case "thinking":
      return typeof data.transcription === "string"
        ? { phase: "thinking", transcription: data.transcription }
        : null;
    case "speaking":
      return typeof data.response === "string"
        ? { phase: "speaking", response: data.response }
        : null;
    default:
      return null;
  }
}

function timerStatus(data: Fields): TimerStatus | null {
  switch (data.kind) {
    case "idle":
    case "ringing":
      return { kind: data.kind };
    case "running":
      return isNumber(data.remainingMs) && data.remainingMs >= 0
        ? { kind: "running", remainingMs: data.remainingMs }
        : null;
    default:
      return null;
  }
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function parseServerMessage(text: string): ServerMessage | null {
  const raw = parsed(text);
  if (!isFields(raw) || !isFields(raw.data)) return null;
  switch (raw.type) {
    case "sensors": {
      const data = sensorReport(raw.data);
      return data && { type: "sensors", data };
    }
    case "status": {
      const data = voiceStatus(raw.data);
      return data && { type: "status", data };
    }
    case "timer": {
      const data = timerStatus(raw.data);
      return data && { type: "timer", data };
    }
    default:
      return null;
  }
}
