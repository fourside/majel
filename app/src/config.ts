import type { Mode } from "./tools/definitions.ts";
import { parseAllowedHosts } from "./security.ts";

export interface DisplaySchedule {
  offTime: string;
  onTime: string;
}

export const HOME_PLACE = {
  name: "川崎",
  latitude: 35.5308,
  longitude: 139.703,
} as const;

declare const loopback: unique symbol;

export type LoopbackUrl = string & { readonly [loopback]: true };

export type Llm =
  | { provider: "gemini"; apiKey: string }
  | { provider: "local"; url: LoopbackUrl; memoryDb: string | null };

export interface Config {
  port: number;
  llm: Llm;
  assistantMode: Mode;
  router: boolean;
  gate: boolean;
  fastPathCommand: readonly [string, ...string[]] | null;
  allowedHosts: ReadonlySet<string>;
  sensorsFile: string;
  sensorPollIntervalMs: number;
  spritesDir: string;
  displaySchedule: DisplaySchedule;
}

export type Env = Readonly<Record<string, string | undefined>>;

const DEFAULT_LOCAL_LLM_URL = "http://127.0.0.1:8081";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function parseLoopbackUrl(value: string): LoopbackUrl | null {
  try {
    return LOOPBACK_HOSTS.has(new URL(value).hostname)
      ? (value as LoopbackUrl)
      : null;
  } catch {
    return null;
  }
}

const given = (value: string | undefined): string | null =>
  value === undefined || value === "" ? null : value;

function parseLlm(env: Env): Llm {
  const provider = given(env.LLM_PROVIDER) ?? "gemini";
  const memoryDb = given(env.MEMORY_DB);
  switch (provider) {
    case "gemini": {
      const apiKey = given(env.GEMINI_API_KEY);
      if (apiKey === null)
        throw new Error(
          'GEMINI_API_KEY must be set when LLM_PROVIDER is "gemini" (the default)',
        );
      if (memoryDb !== null)
        throw new Error(
          'MEMORY_DB is only for LLM_PROVIDER="local": memory never goes to Gemini',
        );
      return { provider, apiKey };
    }
    case "local": {
      const raw = given(env.LOCAL_LLM_URL) ?? DEFAULT_LOCAL_LLM_URL;
      const url = parseLoopbackUrl(raw);
      if (url === null)
        throw new Error(
          `LOCAL_LLM_URL must point at this host (127.0.0.1, localhost or [::1]), got "${raw}"`,
        );
      return { provider, url, memoryDb };
    }
    default:
      throw new Error(
        `LLM_PROVIDER must be "gemini" or "local", got "${provider}"`,
      );
  }
}

function parseAssistantMode(value: string | undefined): Mode {
  const mode = given(value) ?? "full";
  if (mode === "full" || mode === "read-only") return mode;
  throw new Error(
    `ASSISTANT_MODE must be "full" or "read-only", got "${mode}"`,
  );
}

function parsePositiveInt(name: string, value: string | undefined): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0)
    throw new Error(`${name} must be a positive integer, got "${value}"`);
  return n;
}

function parseCommand(
  value: string | undefined,
): readonly [string, ...string[]] | null {
  const [first, ...rest] = (value ?? "").split(" ").filter(Boolean);
  return first === undefined ? null : [first, ...rest];
}

export function parseConfig(env: Env): Config {
  return {
    port: parsePositiveInt("PORT", env.PORT ?? "3000"),
    llm: parseLlm(env),
    assistantMode: parseAssistantMode(env.ASSISTANT_MODE),
    router: env.LLM_ROUTER === "on",
    gate: env.LLM_GATE === "on",
    fastPathCommand: parseCommand(env.FASTPATH_CMD),
    allowedHosts: parseAllowedHosts(env.ALLOWED_HOSTS),
    sensorsFile: env.SENSORS_FILE ?? "/tmp/majel/majel_sensors.json",
    sensorPollIntervalMs: parsePositiveInt(
      "SENSOR_POLL_INTERVAL",
      env.SENSOR_POLL_INTERVAL ?? "30000",
    ),
    spritesDir: env.SPRITES_DIR ?? "/data/sprites",
    displaySchedule: { offTime: "01:00", onTime: "06:00" },
  };
}
