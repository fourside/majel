export function parseProvider(value: string | undefined): "gemini" | "local" {
  if (value === undefined || value === "" || value === "gemini")
    return "gemini";
  if (value === "local") return "local";
  throw new Error(`LLM_PROVIDER must be "gemini" or "local", got "${value}"`);
}

export function parseAssistantMode(
  value: string | undefined,
): "full" | "read-only" {
  if (value === undefined || value === "" || value === "full") return "full";
  if (value === "read-only") return "read-only";
  throw new Error(
    `ASSISTANT_MODE must be "full" or "read-only", got "${value}"`,
  );
}

export const config = {
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",

  port: parseInt(process.env.PORT ?? "3000"),

  assistantMode: parseAssistantMode(process.env.ASSISTANT_MODE),
  memoryDb: process.env.MEMORY_DB ?? "",
  llmProvider: parseProvider(process.env.LLM_PROVIDER),
  /** 意図の判定（intent.ts）を LLM の前に行う。評価が済むまで既定はオフ */
  llmRouter: process.env.LLM_ROUTER === "on",
  /** LLM が提案した操作を、発話に根拠があるときだけ実行する。評価が済むまで既定はオフ */
  llmGate: process.env.LLM_GATE === "on",
  fastPathCommand: (process.env.FASTPATH_CMD ?? "").split(" ").filter(Boolean),
  localLlmUrl: process.env.LOCAL_LLM_URL ?? "http://127.0.0.1:8081",

  llmModels: ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite"],
  llmGenerationConfig: { thinkingConfig: { thinkingLevel: "low" } },

  allowedHosts: process.env.ALLOWED_HOSTS ?? "",

  weatherLat: 35.5308,
  weatherLon: 139.703,
  weatherLocationName: "川崎",

  displaySchedule: {
    offTime: "01:00",
    onTime: "06:00",
  },
} as const;
