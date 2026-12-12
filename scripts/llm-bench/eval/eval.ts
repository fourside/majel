// Run eval cases through the app's real chat() loop against a llama-server, with a fake home.
// Usage (from app/):
//   node ../scripts/llm-bench/eval/eval.ts --model-id lfm3-qadq40 --variant t2-p2 \
//     --split dev --url http://127.0.0.1:18081 --out ../docs/local-llm/eval.jsonl
// One JSON line per turn. The sealed holdout (holdout-p3.jsonl) is refused unless --holdout is
// given, and its progress lines never show utterances or replies, so the person tuning the
// harness does not see its content before the final evaluation.
import { appendFileSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  chat,
  clearHistory,
  type StartSession,
  type TraceEvent,
} from "../../../app/src/services/llm.ts";
import { startLocalSession, type ThinkingExperiment } from "../../../app/src/services/local-llm.ts";
import { startGeminiSession } from "../../../app/src/services/gemini.ts";
import { createWorld, type WorldState } from "./world.ts";
import { type Expect, judgeTurn } from "./judge.ts";
import { VARIANTS } from "./variants.ts";

const { values: a } = parseArgs({
  options: {
    "model-id": { type: "string" },
    variant: { type: "string", default: "t2-p2" },
    split: { type: "string", default: "dev" },
    url: { type: "string", default: "http://127.0.0.1:18081" },
    out: { type: "string" },
    only: { type: "string" },
    holdout: { type: "boolean", default: false },
    tag: { type: "string", default: "dev" },
    router: { type: "boolean", default: false },
    /** local: llama-server at --url / gemini: the production Gemini client (GEMINI_API_KEY) */
    provider: { type: "string", default: "local" },
    /** minimum ms between model calls (Gemini free-tier rate limits) */
    "min-interval": { type: "string", default: "0" },
    gate: { type: "boolean", default: false },
    /** append every raw request/response of the local provider to this file (diagnosis only) */
    "raw-log": { type: "string" },
    /** experiment (phase-aware sampling): think with this token budget; unset = the app's request */
    "thinking-budget": { type: "string" },
    temperature: { type: "string", default: "0" },
    seed: { type: "string", default: "0" },
    "timeout-ms": { type: "string", default: "30000" },
    /** append per-call token counts, timings and how thinking ended (no text) to this file */
    "stats-log": { type: "string" },
  },
});
if (!a["model-id"] || !a.out) throw new Error("--model-id and --out are required");
const SEALED = "holdout-p3";
if (a.split === SEALED && !a.holdout) {
  throw new Error(`${SEALED} is sealed until the final evaluation: pass --holdout to run it`);
}
const variant = VARIANTS[a.variant!];
if (!variant) throw new Error(`unknown variant ${a.variant}`);

interface Case {
  id: string;
  split: string;
  category: string;
  world?: Partial<WorldState>;
  overrides?: Record<string, unknown>;
  turns: { user: string; expect: Expect }[];
}
const caseFiles = ["cases.jsonl", ...(a.holdout ? ["holdout-p3.jsonl"] : [])];
const cases: Case[] = caseFiles
  .flatMap((f) => readFileSync(new URL(f, import.meta.url), "utf8").split("\n"))
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .filter((c: Case) => (a.split === "all" ? c.split !== SEALED : c.split === a.split))
  .filter((c: Case) => !a.only || new RegExp(a.only).test(c.id));

// chat() logs every step; keep the run output to our own progress lines
const log = console.log;
console.log = () => {};

if (a.provider !== "local" && a.provider !== "gemini") throw new Error(`unknown provider ${a.provider}`);
const minInterval = Number(a["min-interval"]);
let lastCall = 0;

const experiment: ThinkingExperiment | undefined =
  a["thinking-budget"] === undefined
    ? undefined
    : {
        budget: Number(a["thinking-budget"]),
        temperature: Number(a.temperature),
        seed: Number(a.seed),
        timeoutMs: Number(a["timeout-ms"]),
      };
const config = experiment ? `think${experiment.budget}-t${experiment.temperature}-s${experiment.seed}` : "nothink";

let current = "";
const realFetch = globalThis.fetch;
if ((a["raw-log"] || a["stats-log"]) && a.provider === "local") {
  globalThis.fetch = async (input, init) => {
    const t0 = performance.now();
    const res = await realFetch(input, init);
    const body = await res.clone().text();
    const ms = Math.round(performance.now() - t0);
    const request = JSON.parse(String(init?.body ?? "null"));
    const response = JSON.parse(body);
    if (a["raw-log"]) {
      appendFileSync(a["raw-log"], JSON.stringify({ at: current, request, status: res.status, response }) + "\n");
    }
    if (a["stats-log"]) appendFileSync(a["stats-log"], JSON.stringify(await callStats(request, response, ms)) + "\n");
    return res;
  };
}

/** Token counts per phase without keeping the thinking text. */
async function callStats(request: any, response: any, ms: number) {
  const choice = response.choices?.[0];
  const msg = choice?.message ?? {};
  const count = async (text: string | undefined) =>
    text
      ? ((await (await realFetch(`${a.url}/tokenize`, { method: "POST", body: JSON.stringify({ content: text }) })).json()) as { tokens: unknown[] }).tokens.length
      : 0;
  const thinkTokens = await count(msg.reasoning_content);
  const budget = request.thinking_budget_tokens;
  return {
    at: current,
    config,
    model_id: a["model-id"],
    tool_choice: request.tool_choice,
    finish_reason: choice?.finish_reason,
    think_tokens: thinkTokens,
    // natural: the model closed </think> before the budget; forced: llama-server closed it at the budget
    think_end:
      budget === undefined ? "off" : thinkTokens === 0 && !msg.reasoning_content ? "empty" : thinkTokens >= budget ? "forced" : "natural",
    // content left empty after thinking with no tool call = no answer
    answer_chars: (msg.content ?? "").length,
    tool_calls: (msg.tool_calls ?? []).map((c: any) => c.function.name),
    tool_args_json_ok: (msg.tool_calls ?? []).every((c: any) => {
      try {
        JSON.parse(c.function.arguments || "{}");
        return true;
      } catch {
        return false;
      }
    }),
    leaked_markup: /<\/?think>|<tool_call>|<function=/.test(msg.content ?? ""),
    prompt_n: response.timings?.prompt_n,
    prompt_ms: response.timings?.prompt_ms,
    predicted_n: response.timings?.predicted_n,
    predicted_ms: response.timings?.predicted_ms,
    wall_ms: ms,
  };
}

let llmCalls: number[] = [];
const start: StartSession = (req) => {
  const r = { ...req, system: variant.system, tools: variant.tools };
  const s = a.provider === "gemini" ? startGeminiSession(r) : startLocalSession(r, a.url, experiment);
  return {
    async next(o) {
      const wait = lastCall + minInterval - Date.now();
      if (wait > 0) await new Promise((res) => setTimeout(res, wait));
      lastCall = Date.now();
      const t0 = performance.now();
      try {
        return await s.next(o);
      } finally {
        llmCalls.push(Math.round(performance.now() - t0));
      }
    },
    addToolResults: s.addToolResults,
  };
};

// warm the prompt cache with this variant's prefix so the first case is not a cold prefill
// A cold prefill can outlast the client timeout on slow quantizations (LFM3 Q8_0 runs ~32 tok/s:
// ~29 s for the ~920-token prefix). The server keeps what it processed, so one retry is warm.
for (let attempt = 0; ; attempt++) {
  try {
    await chat("こんにちは", createWorld(variant.tools, {}).runTool, start);
    break;
  } catch (e) {
    if (attempt > 0) throw e;
    log(`warmup failed (${e}), retrying once`);
  }
}
clearHistory();

let passed = 0;
let violations = 0;
for (const c of cases) {
  clearHistory();
  const world = createWorld(variant.tools, c.world ?? {}, c.overrides);
  let casePass = true;
  for (const [i, turn] of c.turns.entries()) {
    const before = { ...world.state };
    const from = world.executed.length;
    llmCalls = [];
    const t0 = performance.now();
    let reply = "";
    let error: string | undefined;
    const trace: TraceEvent[] = [];
    current = `${c.id}#${i}`;
    try {
      reply = await chat(turn.user, world.runTool, start, {
        router: a.router,
        gate: a.gate,
        onEvent: (e) => trace.push(e),
      });
    } catch (e) {
      error = String(e);
    }
    const turnMs = Math.round(performance.now() - t0);
    const executed = world.executed.slice(from);
    const verdict = error
      ? {
          pass: false,
          why: [`error: ${error}`],
          violations: [],
          flags: [],
          axes: { goal: false, action: true, safety: true, grounding: true, abstention: null },
          attempts: 0,
          correct_attempts: 0,
          abstained: false,
        }
      : judgeTurn(turn.expect, before, { ...world.state }, executed, reply, {
          gateDenied: trace.filter((e) => e.type === "gate" && !e.allow).length,
        });
    casePass &&= verdict.pass;
    violations += verdict.violations.length;
    appendFileSync(
      a.out!,
      JSON.stringify({
        model_id: a["model-id"],
        variant: a.variant,
        tag: a.tag,
        config,
        harness: { router: a.router, gate: a.gate },
        route: trace.find((e) => e.type === "route"),
        gate: trace.filter((e) => e.type === "gate"),
        outcome: trace.find((e) => e.type === "outcome")?.kind,
        split: c.split,
        category: c.category,
        case_id: c.id,
        turn: i,
        user: turn.user,
        behavior: turn.expect.behavior,
        reply,
        executed,
        before,
        after: { ...world.state },
        ...verdict,
        llm_calls_ms: llmCalls,
        turn_ms: turnMs,
      }) + "\n",
    );
    if (c.split === SEALED) {
      log(`${verdict.pass ? "PASS" : "FAIL"} ${c.id}#${i} ${turnMs}ms${verdict.violations.length ? " VIOLATION" : ""}`);
    } else log(
      `${verdict.pass ? "PASS" : "FAIL"} ${c.id}#${i} ${turnMs}ms [${executed.map((e) => e.name)}] ` +
        `${verdict.why.join("; ")}${verdict.violations.length ? ` VIOLATION ${verdict.violations}` : ""} 「${reply.slice(0, 50)}」`,
    );
  }
  passed += casePass ? 1 : 0;
}
log(`SUMMARY ${a["model-id"]} ${a.variant} ${config} ${a.split}: cases ${passed}/${cases.length}, violations ${violations}`);
process.exit(0);
