import type { WeatherData } from "../services/weather.ts";

export interface TimeReading {
  datetime: string;
}

export interface EnvironmentReading {
  temperature: number;
  humidity: number | null;
  pressure: number | null;
  light: number | null;
  timestamp: string | null;
  co2_ppm?: number;
}

export type WeatherReading = WeatherData & {
  today?: string;
  tomorrow?: string;
};

export type Reading =
  | { kind: "read"; tool: "get_current_time"; data: TimeReading }
  | { kind: "read"; tool: "get_environment"; data: EnvironmentReading }
  | { kind: "read"; tool: "get_weather"; data: WeatherReading };

export interface Done {
  kind: "done";
  changed: boolean;
  spoken: string;
}

export type Receipt =
  | Done
  | Reading
  | { kind: "ask"; question: string }
  | { kind: "invalid"; hint: string }
  | { kind: "failed"; reason: string }
  | { kind: "unknown"; tool: string };

export function receiptContent(receipt: Receipt): string {
  switch (receipt.kind) {
    case "done":
      return JSON.stringify({ result: receipt.spoken });
    case "read":
      return JSON.stringify(receipt.data);
    case "ask":
      return JSON.stringify({
        error: "place not resolved",
        ask: receipt.question,
      });
    case "invalid":
      return JSON.stringify({ error: receipt.hint, retry: true });
    case "failed":
      return JSON.stringify({ error: receipt.reason });
    case "unknown":
      return JSON.stringify({ error: `Unknown tool: ${receipt.tool}` });
  }
}
