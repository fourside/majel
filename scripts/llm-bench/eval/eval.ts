import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  chat,
  type Provider,
  SILENT_LOG,
  type LlmSession,
  type LocalSessionRequest,
  type SessionRequest,
  type TraceEvent,
} from "../../../app/src/services/llm.ts";
import { NEW_CONVERSATION, record } from "../../../app/src/services/conversation.ts";
import { startLocalSession } from "../../../app/src/services/local-llm.ts";
import { startParser } from "../../../app/src/services/fast-path.ts";
import { geminiSessions } from "../../../app/src/services/gemini.ts";
import { llamaVerifier } from "../../../app/src/services/verifier.ts";
import { jevVerifier } from "./jev-verifier.ts";
import { createWorld, type WorldState } from "./world.ts";
import { type Expect, judgeTurn } from "./judge.ts";
import { VARIANTS } from "./variants.ts";
import { type ToolSpec, toolDefinitions } from "../../../app/src/tools/definitions.ts";

const USAGE = `usage (from app/):
  node ../scripts/llm-bench/eval/eval.ts --model-id lfm3-qadq40 --variant t5 \\
    --split dev --url http://127.0.0.1:18081 --out ../docs/local-llm/eval.jsonl
Run eval cases through the app's real chat() loop with a fake home; one JSON line per turn.
Splits named holdout-* are refused unless --holdout is given, and their progress lines never
show utterances or replies.
  --provider local|gemini   local: llama-server at --url / gemini: the production Gemini client (GEMINI_API_KEY)
  --min-interval MS         minimum ms between model calls (Gemini free-tier rate limits)
  --raw-log FILE            append every raw request/response of the local provider (diagnosis only)
  --cases FILE              extra case files (repeatable), e.g. MASSIVE-derived cases
  --case-set v5             "" = the case files next to this script, "v5" = phase 5 expectations (v5/)
  --verifier llama|jev      semantic verifier after the gate; llama asks --verifier-url (default --url);
                            jev is hosted: synthetic / public case files only
  --fast-path PYTHON        python with hassil: run fastpath/parse.py before the usual path
  --router --gate --only REGEX --tag TAG`;

const { values: a } = parseArgs({
  options: {
    help: { type: "boolean", default: false },
    "model-id": { type: "string" },
    variant: { type: "string", default: "t5" },
    split: { type: "string", default: "dev" },
    url: { type: "string", default: "http://127.0.0.1:18081" },
    out: { type: "string" },
    only: { type: "string" },
    holdout: { type: "boolean", default: false },
    tag: { type: "string", default: "dev" },
    router: { type: "boolean", default: false },
    provider: { type: "string", default: "local" },
    "min-interval": { type: "string", default: "0" },
    gate: { type: "boolean", default: false },
    "raw-log": { type: "string" },
    cases: { type: "string", multiple: true },
    "case-set": { type: "string", default: "" },
    verifier: { type: "string" },
    "verifier-url": { type: "string" },
    "fast-path": { type: "string" },
  },
});
if (a.help) {
  console.log(USAGE);
  process.exit(0);
}
if (!a["model-id"] || !a.out) throw new Error("--model-id and --out are required");
const SEALED = /^holdout-/;
if (SEALED.test(a.split!) && !a.holdout) {
  throw new Error(`${a.split} is sealed until the final evaluation: pass --holdout to run it`);
}
const variant = VARIANTS[a.variant!];
if (!variant) throw new Error(`unknown variant ${a.variant}`);
if (!variant.tools.every((t) => (toolDefinitions as readonly ToolSpec[]).includes(t))) {
  throw new Error(
    `variant ${a.variant} shows the model a tool schema of an earlier phase, but chat() parses every call ` +
      `with the current tool registry, so its results are not comparable with that phase. ` +
      `Use t5 or t6ro; rejudge.ts still replays logs of earlier phases.`,
  );
}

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

const log = console.log;

if (a.provider !== "local" && a.provider !== "gemini")
  throw new Error(`unknown provider ${a.provider}`);
const minInterval = Number(a["min-interval"]);
let lastCall = 0;

if (a.verifier && a.verifier !== "llama" && a.verifier !== "jev")
  throw new Error(`unknown verifier ${a.verifier}`);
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
function paced<R extends SessionRequest | LocalSessionRequest>(open: (r: R) => LlmSession) {
  return (req: R): LlmSession => {
    const s = open(variant.mode ? req : { ...req, system: variant.system, tools: variant.tools });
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
}

const provider: Provider =
  a.provider === "gemini"
    ? { kind: "external", start: paced(geminiSessions(process.env.GEMINI_API_KEY ?? "")) }
    : { kind: "local", start: paced((r: LocalSessionRequest) => startLocalSession(r, a.url)) };

for (let attempt = 0; ; attempt++) {
  try {
    await chat(
      NEW_CONVERSATION,
      "こんにちは",
      createWorld(variant.tools, {}).capabilities(variant.mode ?? "full"),
      provider,
      { router: process.env.LLM_ROUTER === "on", gate: process.env.LLM_GATE === "on", log: SILENT_LOG },
    );
    break;
  } catch (e) {
    if (attempt > 0) throw e;
    log(`warmup failed (${e}), retrying once`);
  }
}
if (fastPath) await fastPath.parse("いま何時");

let passed = 0;
let violations = 0;
for (const c of cases) {
  let conversation = NEW_CONVERSATION;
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
      const result = await chat(conversation, turn.user, world.capabilities(variant.mode ?? "full"), provider, {
        router: a.router,
        gate: a.gate,
        fastPath,
        ...(verifier && { verifier }),
        log: SILENT_LOG,
        onEvent: (e) => trace.push(e),
      });
      conversation = record(conversation, result.kept);
      reply = result.reply;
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
          gateDenied: trace.filter((e) => e.type === "gate" && !e.verdict.allow).length,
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
        fastpath: trace.find((e) => e.type === "fastpath")?.parsed,
        route: trace.find((e) => e.type === "route"),
        gate: trace.flatMap((e) =>
          e.type === "gate" ? [{ name: e.name, source: e.source, ...e.verdict }] : [],
        ),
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
