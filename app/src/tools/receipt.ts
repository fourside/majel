export interface TimeReading {
  datetime: string;
}

export interface EnvironmentReading {
  temperature: number;
  humidity: number | null;
  pressure: number | null;
  light: number | null;
  timestamp?: string | null;
  co2_ppm?: number;
}

export interface WeatherReading {
  location: string;
  today?: string;
  tomorrow?: string;
  weatherDescription?: string;
  temperature?: number;
}

export type Read =
  | { kind: "read"; of: "time"; data: TimeReading }
  | { kind: "read"; of: "environment"; data: EnvironmentReading }
  | { kind: "read"; of: "weather"; data: WeatherReading };

export interface Done {
  kind: "done";
  changed: boolean;
  spoken: string;
}

export type Settled =
  | Done
  | Read
  | { kind: "ask"; question: string }
  | { kind: "failed"; reason: string };

export type Refusal =
  | { kind: "invalid"; hint: string }
  | { kind: "unknown"; tool: string };

export type Receipt = Settled | Refusal;

export function isRefusal(receipt: Receipt): receipt is Refusal {
  return receipt.kind === "invalid" || receipt.kind === "unknown";
}

export function receiptValue(receipt: Receipt): object {
  switch (receipt.kind) {
    case "done":
      return { result: receipt.spoken };
    case "read":
      return receipt.data;
    case "ask":
      return { error: "place not resolved", ask: receipt.question };
    case "invalid":
      return { error: receipt.hint, retry: true };
    case "failed":
      return { error: receipt.reason };
    case "unknown":
      return { error: `Unknown tool: ${receipt.tool}` };
  }
}
