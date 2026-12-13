import { config } from "../config.ts";
import { MEMORY_CONTEXT_HEADER } from "./memory.ts";
import type { LlmSession, SessionRequest } from "./llm.ts";

/** Gemini API (generateContent) の REST クライアント。SDK は使わず fetch で呼ぶ */

const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const TIMEOUT_MS = 15_000;
/** 無料枠では混雑時に 503 / 429 が返るので、少し待って再試行する */
const RETRY_STATUS = new Set([429, 500, 503]);
const RETRY_DELAYS_MS = [800];
/** 混雑していたモデルはしばらく飛ばす（同じ依頼の 2 ラウンド目や次の依頼で待たないため） */
const BUSY_COOLDOWN_MS = 5 * 60_000;
const busyUntil = new Map<string, number>();

export interface Part {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: {
    id?: string;
    name: string;
    response: Record<string, unknown>;
  };
  /** thinking 付きモデルの関数呼び出しに付く署名。次のリクエストにそのまま返す */
  thoughtSignature?: string;
  thought?: boolean;
}

export interface Content {
  role: "user" | "model";
  parts: Part[];
}

export interface GenerateRequest {
  contents: Content[];
  systemInstruction?: { parts: Part[] };
  tools?: {
    functionDeclarations: {
      name: string;
      description: string;
      parametersJsonSchema: Record<string, unknown>;
    }[];
  }[];
  generationConfig?: Record<string, unknown>;
  toolConfig?: { functionCallingConfig: { mode: "AUTO" | "ANY" | "NONE" } };
}

export interface GenerateResponse {
  candidates?: { content?: Content; finishReason?: string }[];
  usageMetadata?: Record<string, number>;
}

/**
 * models を先頭から試す。混雑（503 / 429）が再試行しても続くときは次のモデルに切り替える
 */
export async function generateContent(
  models: string | readonly string[],
  request: GenerateRequest,
): Promise<GenerateResponse> {
  // 外部へ出る最後の境界: 記憶の文（memoryContext）を含む要求は送らない（記憶は local-only）
  if (JSON.stringify(request).includes(MEMORY_CONTEXT_HEADER)) {
    throw new Error("memory context must not be sent to an external LLM");
  }
  const list = typeof models === "string" ? [models] : models;
  const now = Date.now();
  const ready = list.filter((m) => (busyUntil.get(m) ?? 0) <= now);
  let lastError: Error | undefined;
  // 全部混雑中なら最後のモデルだけは試す
  for (const model of ready.length > 0 ? ready : list.slice(-1)) {
    try {
      return await generateWithRetry(model, request);
    } catch (e) {
      if (!(e instanceof BusyError)) throw e;
      lastError = e;
      busyUntil.set(model, Date.now() + BUSY_COOLDOWN_MS);
      console.warn(`[gemini] ${model} busy, skipping it for 5 min`);
    }
  }
  throw lastError ?? new Error("no Gemini model given");
}

class BusyError extends Error {}

/** テスト用: 混雑の記録を消す */
export function _resetBusy(): void {
  busyUntil.clear();
}

async function generateWithRetry(
  model: string,
  request: GenerateRequest,
): Promise<GenerateResponse> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${BASE_URL}/models/${model}:generateContent`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": config.geminiApiKey,
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      // 無料枠の混雑時は応答が返らないこともある。次のモデルに回す
      if (e instanceof DOMException && e.name === "TimeoutError") {
        throw new BusyError(`Gemini ${model} timed out after ${TIMEOUT_MS}ms`);
      }
      throw e;
    }
    if (res.ok) return (await res.json()) as GenerateResponse;

    const body = await res.text();
    const message = `Gemini ${model} ${res.status}: ${body.slice(0, 300)}`;
    if (!RETRY_STATUS.has(res.status)) throw new Error(message);
    const delay = RETRY_DELAYS_MS[attempt];
    if (delay === undefined) throw new BusyError(message);
    console.warn(`[gemini] ${model} ${res.status}, retrying in ${delay}ms`);
    await new Promise((r) => setTimeout(r, delay));
  }
}

/** 応答の最初の候補の parts（なければ空配列） */
export function partsOf(response: GenerateResponse): Part[] {
  return response.candidates?.[0]?.content?.parts ?? [];
}

/** thought 以外の text part を連結する */
export function textOf(parts: Part[]): string {
  return parts
    .filter((p) => p.text !== undefined && !p.thought)
    .map((p) => p.text)
    .join("")
    .trim();
}

/** Gemini 用のセッション。thoughtSignature を含む model の parts をそのまま返し続ける */
export function startGeminiSession({
  system,
  tools,
  history,
}: SessionRequest): LlmSession {
  // 過去ターンのツール実行（t.tools）は送らない。送り直すには thoughtSignature が要り、
  // Gemini は文字列だけの履歴でもツールを使い続けるため
  const contents: Content[] = history.map((t) => ({
    role: t.role === "user" ? "user" : "model",
    parts: [{ text: t.text }],
  }));
  const base = {
    systemInstruction: { parts: [{ text: system }] },
    tools: [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description,
          parametersJsonSchema: t.parameters,
        })),
      },
    ],
    generationConfig: { maxOutputTokens: 1024, ...config.llmGenerationConfig },
  };
  return {
    async next(opts = {}) {
      const parts = partsOf(
        await generateContent(config.llmModels, {
          ...base,
          contents,
          ...(opts.toolChoice === "none" && {
            toolConfig: { functionCallingConfig: { mode: "NONE" } },
          }),
          ...(opts.toolChoice === "required" && {
            toolConfig: { functionCallingConfig: { mode: "ANY" } },
          }),
        }),
      );
      const calls = parts.filter((p) => p.functionCall);
      // モデルの応答は thoughtSignature ごとそのまま返す
      if (calls.length > 0) contents.push({ role: "model", parts });
      return {
        text: textOf(parts),
        calls: calls.map(({ functionCall }) => ({
          id: functionCall!.id,
          name: functionCall!.name,
          args: functionCall!.args ?? {},
        })),
      };
    },
    addToolResults(results) {
      contents.push({
        role: "user",
        parts: results.map(({ call, result }) => ({
          functionResponse: {
            id: call.id,
            name: call.name,
            response: JSON.parse(result),
          },
        })),
      });
    },
  };
}
