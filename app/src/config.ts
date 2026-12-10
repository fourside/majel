export const config = {
  /** Gemini API キー（音声アシスタントの応答）。未設定なら /api/voice は 503 */
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",

  /** サーバーポート */
  port: parseInt(process.env.PORT ?? "3000"),

  /** LLM モデル。先頭が混雑（503/429）していたら次を使う */
  llmModels: ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite"],
  llmGenerationConfig: { thinkingConfig: { thinkingLevel: "low" } },

  /** 追加で許可するホスト名（カンマ区切り。localhost は常に許可） */
  allowedHosts: process.env.ALLOWED_HOSTS ?? "",

  /** 天気 API デフォルト位置（川崎） */
  weatherLat: 35.5308,
  weatherLon: 139.703,
  weatherLocationName: "川崎",

  /** ディスプレイスケジュール（輝度は auto-brightness が制御） */
  displaySchedule: {
    offTime: "01:00",
    onTime: "06:00",
  },
} as const;
