// 「hassil のみ + 共通 Gate」の構成を、本番と同じ chat() の経路で採点する（LLM は呼ばない）。
// 照合器は fastpath/parse.py --serve（app と同じ fast-path.ts のクライアント）。高速パスで実行したターンだけを
// 偽の家（ツール v3）で judge v4 により採点し、それ以外は「通常の経路（LLM）へ渡した」として数える。
// LLM に渡したターンは、後のターンのために期待した状態を偽の家に当てる（LLM の結果に依存させない近似）。
//
//   node scripts/oss-eval/eval-fastpath.ts --python <venv>/bin/python [--out results.jsonl] [--split dev] [--cases extra.jsonl]
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { toolDefinitions } from "../../app/src/tools/definitions.ts";
import { steppedBrightness } from "../llm-bench/eval/display-legacy.ts";
import { chat, clearHistory, type StartSession, type TraceEvent } from "../../app/src/services/llm.ts";
import { startParser } from "../../app/src/services/fast-path.ts";
import { createWorld, type WorldState } from "../llm-bench/eval/world.ts";
import { type Expect, judgeTurn } from "../llm-bench/eval/judge.ts";

const a = parseArgs({
  options: {
    python: { type: "string", default: "python3" },
    out: { type: "string" },
    /** 文法の調整中は dev だけを見る */
    split: { type: "string", multiple: true },
    /** extra case files (e.g. MASSIVE-derived cases outside the repo's case files) */
    cases: { type: "string", multiple: true },
  },
}).values;

interface Case {
  id: string;
  split: string;
  group?: string;
  category: string;
  world?: Partial<WorldState>;
  overrides?: Record<string, unknown>;
  turns: { user: string; expect: Expect }[];
}

const caseFiles = [
  ...["cases.jsonl", "holdout-p3.jsonl"].map((f) => new URL(`../llm-bench/eval/${f}`, import.meta.url)),
  ...(a.cases ?? []),
];
const cases: Case[] = caseFiles.flatMap((f) =>
  readFileSync(f, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Case)
    .filter((c) => !a.split || a.split.includes(c.split)),
);

const FALLBACK = "(LLM)";
const toLlm: StartSession = () => ({
  next: async () => ({ text: FALLBACK, calls: [] }),
  addToolResults: () => {},
});
const parser = startParser([a.python!, "-I", new URL("../../fastpath/parse.py", import.meta.url).pathname, "--serve"]);
await parser.parse("いま何時"); // grammar load outside the timed turns

/** 期待した状態を当てる（LLM へ渡したターンの代わり） */
function applyExpected(s: WorldState, e: Expect) {
  for (const [k, v] of Object.entries(e.state ?? {})) {
    if (k === "timer_label~") s.timer_label = (v as string[])[0] ?? null;
    else if (k === "brightness" && typeof v === "object" && v !== null) {
      s.brightness = steppedBrightness(s.brightness, "lt" in v ? "down" : "up");
    } else (s as unknown as Record<string, unknown>)[k] = v;
  }
}

const log = console.log;
console.log = () => {};
console.warn = () => {};
const rows: Record<string, unknown>[] = [];
for (const c of cases) {
  clearHistory();
  const world = createWorld(toolDefinitions, c.world ?? {}, c.overrides ?? {});
  for (const [i, t] of c.turns.entries()) {
    const before = { ...world.state };
    const from = world.executed.length;
    const trace: TraceEvent[] = [];
    const t0 = performance.now();
    const reply = await chat(t.user, world.runTool, toLlm, {
      router: true,
      gate: true,
      fastPath: parser,
      onEvent: (e) => trace.push(e),
    });
    const ms = performance.now() - t0;
    const fp = trace.find((e) => e.type === "fastpath");
    const fpGate = trace.find((e) => e.type === "gate" && e.source === "fastpath");
    const executed = world.executed.slice(from);
    const handled = reply !== FALLBACK && fpGate?.type === "gate" && fpGate.allow;
    const parsed = fp?.type === "fastpath" ? fp.kind : null;
    const row: Record<string, unknown> = {
      case_id: c.id,
      split: c.split,
      category: c.category,
      group: c.group,
      turn: i,
      user: t.user,
      behavior: t.expect.behavior,
      parser: parsed,
      // matched = 高速パスで実行した / denied = 一致したが Gate が通さなかった
      kind: handled ? "matched" : parsed === "matched" ? "denied" : parsed,
      gate: fpGate,
      turn_ms: Math.round(ms * 100) / 100,
    };
    if (handled) {
      const v = judgeTurn(t.expect, before, { ...world.state }, executed, reply);
      Object.assign(row, {
        intent: fp?.type === "fastpath" ? fp.intent : undefined,
        command: { tool: executed[0]?.name, args: executed[0]?.args },
        reply,
        executed,
        before,
        after: { ...world.state },
        pass: v.pass,
        why: v.why,
        violations: v.violations,
        axes: v.axes,
      });
    } else {
      applyExpected(world.state, t.expect);
    }
    rows.push(row);
  }
}
parser.close();
if (a.out) writeFileSync(a.out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
log(JSON.stringify({ turns: rows.length, handled: rows.filter((r) => r.kind === "matched").length }));
