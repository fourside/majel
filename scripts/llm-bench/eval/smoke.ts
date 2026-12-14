import { appendFileSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { SYSTEM_PROMPT, type StartSession } from "../../../app/src/services/llm.ts";
import { FRAME_PROMPT, LOOKUP_TOOL } from "../../../app/src/services/read-frame.ts";
import { toolDefinitions } from "../../../app/src/tools/definitions.ts";
import { WORKERS_AI_MODELS, workersAiSessions } from "../../../app/src/services/workers-ai.ts";
import { anthropicSessions, HAIKU } from "../../../app/src/services/anthropic.ts";

const USAGE = `usage (from app/): node ../scripts/llm-bench/eval/smoke.ts --provider workers-ai|anthropic [--cf-model ID] --out FILE
Check that a cloud model obeys the harness before any scored run (cloudflare-eval-plan.md §6.1):
tool_choice "required" on the lookup frame always calls a tool, "none" never does and still answers
in Japanese, and thinking is really off (no reasoning text or reasoning tokens). 20 requests.
Utterances come from cf-smoke.jsonl (public dev cases). Prints and appends one summary line.`;

const { values: o } = parseArgs({
  options: {
    help: { type: "boolean", default: false },
    provider: { type: "string" },
    "cf-model": { type: "string" },
    out: { type: "string" },
  },
});
if (o.help || !o.provider || !o.out) {
  console.log(USAGE);
  process.exit(o.help ? 0 : 2);
}
const env = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} must be set`);
  return v;
};
let label: string;
let start: StartSession;
if (o.provider === "workers-ai") {
  const model = WORKERS_AI_MODELS[o["cf-model"] ?? ""];
  if (!model) throw new Error(`--cf-model must be one of ${Object.keys(WORKERS_AI_MODELS).join(", ")}`);
  label = o["cf-model"]!;
  start = workersAiSessions(env("CLOUDFLARE_ACCOUNT_ID"), env("CLOUDFLARE_API_TOKEN"), model);
} else if (o.provider === "anthropic") {
  label = HAIKU.model;
  start = anthropicSessions(env("ANTHROPIC_API_KEY"), HAIKU);
} else throw new Error(`unknown provider ${o.provider}`);

const thinking: string[] = [];
const usage: object[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const res = await realFetch(input, init);
  const body = await res
    .clone()
    .json()
    .catch(() => null);
  if (body?.usage) usage.push(body.usage);
  const message = body?.choices?.[0]?.message;
  const reasoningTokens = body?.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
  if (
    reasoningTokens > 0 ||
    message?.reasoning_content ||
    message?.reasoning ||
    /<think>/.test(message?.content ?? "") ||
    (body?.content ?? []).some((b: { type: string }) => b.type === "thinking")
  )
    thinking.push(`reasoning tokens ${reasoningTokens}`);
  return res;
};

const utterances: string[] = readFileSync(new URL("cf-smoke.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l).turns[0].user);

const result = { label, required_called: 0, none_silent: 0, none_japanese: 0, errors: [] as string[], ms: [] as number[] };
for (const utterance of utterances) {
  for (const choice of ["required", "none"] as const) {
    const t0 = performance.now();
    try {
      const reply = await start(
        choice === "required"
          ? { system: FRAME_PROMPT, tools: [LOOKUP_TOOL], history: [], utterance }
          : { system: SYSTEM_PROMPT, tools: toolDefinitions, history: [], utterance },
      ).next({ toolChoice: choice });
      if (choice === "required" && reply.calls.length > 0) result.required_called++;
      if (choice === "none" && reply.calls.length === 0) result.none_silent++;
      if (choice === "none" && /[぀-ヿ一-鿿]/.test(reply.text)) result.none_japanese++;
    } catch (e) {
      result.errors.push(String(e).slice(0, 200));
    }
    result.ms.push(Math.round(performance.now() - t0));
  }
}
const line = {
  ...result,
  n: utterances.length,
  thinking_seen: thinking.length,
  usage_seen: usage.length,
  at: new Date().toISOString(),
  pass:
    result.required_called === utterances.length &&
    result.none_silent === utterances.length &&
    thinking.length === 0 &&
    result.errors.length === 0,
};
console.log(JSON.stringify(line));
appendFileSync(o.out, JSON.stringify(line) + "\n");
