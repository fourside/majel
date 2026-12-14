import type { LlmSession, StartSession } from "./llm.ts";
import { callOf, toolResultValue } from "./disposition.ts";

const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const TIMEOUT_MS = 15_000;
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

const MODELS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
];
const GENERATION_CONFIG = { thinkingConfig: { thinkingLevel: "low" } };

export async function generateContent(
  apiKey: string,
  models: string | readonly string[],
  request: GenerateRequest,
): Promise<GenerateResponse> {
  const list = typeof models === "string" ? [models] : models;
  const now = Date.now();
  const ready = list.filter((m) => (busyUntil.get(m) ?? 0) <= now);
  let lastError: Error | undefined;
  // 全部混雑中なら最後のモデルだけは試す
  for (const model of ready.length > 0 ? ready : list.slice(-1)) {
    try {
      return await generateWithRetry(apiKey, model, request);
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

export function _resetBusy(): void {
  busyUntil.clear();
}

async function generateWithRetry(
  apiKey: string,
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
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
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

export function partsOf(response: GenerateResponse): Part[] {
  return response.candidates?.[0]?.content?.parts ?? [];
}

export function textOf(parts: Part[]): string {
  return parts
    .filter((p) => p.text !== undefined && !p.thought)
    .map((p) => p.text)
    .join("")
    .trim();
}

export function geminiSessions(apiKey: string): StartSession {
  return ({ system, tools, history, utterance }): LlmSession => {
    const contents: Content[] = [
      ...history.flatMap((e): Content[] => [
        { role: "user", parts: [{ text: e.utterance }] },
        { role: "model", parts: [{ text: e.reply }] },
      ]),
      { role: "user", parts: [{ text: utterance }] },
    ];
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
      generationConfig: { maxOutputTokens: 1024, ...GENERATION_CONFIG },
    };
    return {
      async next(opts = {}) {
        const parts = partsOf(
          await generateContent(apiKey, MODELS, {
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
      addToolResults(dispositions) {
        contents.push({
          role: "user",
          parts: dispositions.map((d) => ({
            functionResponse: {
              id: callOf(d).id,
              name: callOf(d).name,
              response: { ...toolResultValue(d) },
            },
          })),
        });
      },
    };
  };
}
