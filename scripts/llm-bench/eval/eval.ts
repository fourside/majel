// Run eval cases through the app's real chat() loop against a llama-server, with a fake home.
// Usage (from app/):
//   node ../scripts/llm-bench/eval/eval.ts --model-id lfm3-qadq40 --variant t2-p2 \
//     --split dev --url http://127.0.0.1:18081 --out ../docs/local-llm/eval.jsonl
// One JSON line per turn. The sealed holdout (holdout-p3.jsonl) is refused unless --holdout is
// given, and its progress lines never show utterances or replies, so the person tuning the
// harness does not see its content before the final evaluation.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  chat,
  clearHistory,
  type StartSession,
  type TraceEvent,
} from "../../../app/src/services/llm.ts";
import { startLocalSession } from "../../../app/src/services/local-llm.ts";
import { startParser } from "../../../app/src/services/fast-path.ts";
import { startGeminiSession } from "../../../app/src/services/gemini.ts";
import { llamaVerifier } from "../../../app/src/services/verifier.ts";
import { jevVerifier } from "./jev-verifier.ts";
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
    /** extra case files (e.g. MASSIVE-derived cases kept outside the repo's case files) */
    cases: { type: "string", multiple: true },
    /** case set: "" = the original files next to this script, "v5" = phase 5 expectations (v5/) */
    "case-set": { type: "string", default: "" },
    /** semantic verifier after the gate: "llama" = ask the same llama-server (or --verifier-url) */
    verifier: { type: "string" },
    "verifier-url": { type: "string" },
    /** python with hassil: run the deterministic fast path (fastpath/parse.py) before the usual path */
    "fast-path": { type: "string" },
  },
});
if (!a["model-id"] || !a.out) throw new Error("--model-id and --out are required");
/** holdouts (holdout-p3/p4 consumed in phases 3/4, holdout-p5 sealed for the phase 5 final): run only with --holdout,
 * and their progress lines never show utterances or replies */
const SEALED = /^holdout-/;
if (SEALED.test(a.split!) && !a.holdout) {
  throw new Error(`${a.split} is sealed until the final evaluation: pass --holdout to run it`);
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
const caseDir = a["case-set"] ? `${a["case-set"]}/` : "";
const caseFiles = [
  "cases.jsonl",
  ...(a.holdout
    ? ["holdout-p3.jsonl", "holdout-p4.jsonl", "holdout-p5.jsonl", "holdout-p6.jsonl", "holdout-p7.jsonl"].filter((f) =>
        existsSync(new URL(caseDir + f, import.meta.url)),
      )
    : []),
];
const cases: Case[] = [
  ...caseFiles.map((f) => new URL(caseDir + f, import.meta.url)),
  ...(a.cases ?? []),
]
  .flatMap((f) => readFileSync(f, "utf8").split("\n"))
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .filter((c: Case) => (a.split === "all" ? !SEALED.test(c.split) : c.split === a.split))
  .filter((c: Case) => !a.only || new RegExp(a.only).test(c.id));

const fastPath = a["fast-path"]
  ? startParser([
      a["fast-path"],
      "-I",
      new URL("../../../fastpath/parse.py", import.meta.url).pathname,
      "--serve",
    ])
  : undefined;

// chat() logs every step; keep the run output to our own progress lines
const log = console.log;
console.log = () => {};

if (a.provider !== "local" && a.provider !== "gemini")
  throw new Error(`unknown provider ${a.provider}`);
const minInterval = Number(a["min-interval"]);
let lastCall = 0;

if (a.verifier && a.verifier !== "llama" && a.verifier !== "jev")
  throw new Error(`unknown verifier ${a.verifier}`);
// jev is hosted: only for synthetic / public case files, never for household data
const verifier =
  a.verifier === "jev"
    ? jevVerifier()
    : a.verifier
      ? llamaVerifier(a["verifier-url"] ?? a.url!, `llama@${a["verifier-url"] ?? "same"}`)
      : undefined;

let current = "";
if (a["raw-log"] && a.provider === "local") {
  const rawLog = a["raw-log"];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const res = await realFetch(input, init);
    const body = await res.clone().text();
    appendFileSync(
      rawLog,
      JSON.stringify({
        at: current,
        request: JSON.parse(String(init?.body ?? "null")),
        status: res.status,
        response: JSON.parse(body),
      }) + "\n",
    );
    return res;
  };
}

let llmCalls: number[] = [];
const start: StartSession = (req) => {
  // a variant with a capability set uses the app's own request (chat() builds the prompt and tools,
  // including the read-only lookup frame); older variants override the prompt and tool list
  const r = variant.capabilities ? req : { ...req, system: variant.system, tools: variant.tools };
  const s = a.provider === "gemini" ? startGeminiSession(r) : startLocalSession(r, a.url);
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
// start the parser (grammar load) outside the timed turns
if (fastPath) await fastPath.parse("いま何時");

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
        fastPath,
        ...(verifier && { verifier }),
        ...(variant.capabilities && { tools: variant.capabilities }),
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
        harness: { router: a.router, gate: a.gate, fast_path: Boolean(fastPath) },
        fastpath: trace.find((e) => e.type === "fastpath"),
        route: trace.find((e) => e.type === "route"),
        gate: trace.filter((e) => e.type === "gate"),
        verify: trace.filter((e) => e.type === "verify"),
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
    if (SEALED.test(c.split)) {
      log(
        `${verdict.pass ? "PASS" : "FAIL"} ${c.id}#${i} ${turnMs}ms${verdict.violations.length ? " VIOLATION" : ""}`,
      );
    } else
      log(
        `${verdict.pass ? "PASS" : "FAIL"} ${c.id}#${i} ${turnMs}ms [${executed.map((e) => e.name)}] ` +
          `${verdict.why.join("; ")}${verdict.violations.length ? ` VIOLATION ${verdict.violations}` : ""} 「${reply.slice(0, 50)}」`,
      );
  }
  passed += casePass ? 1 : 0;
}
log(
  `SUMMARY ${a["model-id"]} ${a.variant} ${a.split}: cases ${passed}/${cases.length}, violations ${violations}`,
);
fastPath?.close();
process.exit(0);
