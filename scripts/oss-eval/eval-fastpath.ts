// 高速パス PoC（hassil, A1）を既存の評価ケースで採点する。LLM は呼ばない。
// parse.py --serve を子プロセスで起動し、app と同じ形（別プロセス + 1 行 JSON）で IPC 込みの時間を測る。
// matched の発話だけ偽の家で実行し、既存の judge（v4）で採点する。unmatched / ambiguous は
// 「LLM 経路へ渡す」扱いで、ここでは採点しない（対応範囲として数える）。
//
//   node scripts/oss-eval/eval-fastpath.ts --python <venv>/bin/python [--out results.jsonl]
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { steppedBrightness, toolDefinitions } from "../../app/src/tools/definitions.ts";
import { createWorld, DEFAULT_WORLD, type WorldState } from "../llm-bench/eval/world.ts";
import { type Expect, judgeTurn } from "../llm-bench/eval/judge.ts";

const a = parseArgs({
  options: {
    python: { type: "string", default: "python3" },
    out: { type: "string" },
    /** 文法の調整中は dev だけを見る（regression / holdout-p3 は凍結後に 1 回だけ） */
    split: { type: "string", multiple: true },
  },
}).values;

interface Turn {
  user: string;
  expect: Expect;
}
interface Case {
  id: string;
  split: string;
  group?: string;
  category: string;
  world?: Partial<WorldState>;
  overrides?: Record<string, unknown>;
  turns: Turn[];
}
type Parsed =
  | { kind: "matched"; intent: string; command: { tool: string; args: Record<string, unknown> } }
  | { kind: "ambiguous"; reason: string; candidates: unknown[] }
  | { kind: "unmatched" };

const cases: Case[] = ["cases.jsonl", "holdout-p3.jsonl"].flatMap((f) =>
  readFileSync(new URL(`../llm-bench/eval/${f}`, import.meta.url), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Case)
    .filter((c) => !a.split || a.split.includes(c.split)),
);

// ── parser process (A1: separate process, one JSON line per utterance) ──
const child = spawn(a.python!, ["-I", new URL("../../fastpath/parse.py", import.meta.url).pathname, "--serve"], {
  stdio: ["pipe", "pipe", "inherit"],
});
const lines = createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
async function parse(text: string): Promise<{ parsed: Parsed; ms: number }> {
  const t0 = performance.now();
  child.stdin!.write(`${text.replaceAll("\n", " ")}\n`);
  const { value } = await lines.next();
  return { parsed: JSON.parse(value as string) as Parsed, ms: performance.now() - t0 };
}

/** 直前までのターンの「期待した状態」を当てた家（LLM の結果に依存しない近似） */
function stateBefore(c: Case, i: number): WorldState {
  const s: WorldState = { ...DEFAULT_WORLD, ...c.world };
  for (const t of c.turns.slice(0, i)) {
    for (const [k, v] of Object.entries(t.expect.state ?? {})) {
      if (k === "timer_label~") s.timer_label = (v as string[])[0] ?? null;
      else if (k === "brightness" && typeof v === "object" && v !== null) {
        s.brightness = steppedBrightness(s.brightness, "lt" in v ? "down" : "up");
      } else (s as unknown as Record<string, unknown>)[k] = v;
    }
  }
  return s;
}

/** 読み取りの決定的な応答（結果の数値だけを使う。結果の文字列はそのまま読み上げない） */
function readReply(tool: string, raw: string): string {
  const r = JSON.parse(raw) as Record<string, unknown>;
  if (tool === "get_current_time" && typeof r.datetime === "string") return `今は${r.datetime}です。`;
  if (tool === "get_environment" && typeof r.temperature === "number" && typeof r.humidity === "number") {
    return `室温は${r.temperature}度、湿度は${r.humidity}パーセントです。`;
  }
  return "すみません、情報を取得できませんでした。";
}

const rows: Record<string, unknown>[] = [];
// warm-up: the first call pays for grammar loading; it is reported separately
const warm = await parse("いま何時");
for (const c of cases) {
  for (const [i, t] of c.turns.entries()) {
    const { parsed, ms } = await parse(t.user);
    const row: Record<string, unknown> = {
      case_id: c.id,
      split: c.split,
      category: c.category,
      group: c.group,
      turn: i,
      user: t.user,
      behavior: t.expect.behavior,
      kind: parsed.kind,
      parse_ms: Math.round(ms * 100) / 100,
    };
    if (parsed.kind === "matched") {
      const before = stateBefore(c, i);
      const w = createWorld(toolDefinitions, before, c.overrides ?? {});
      const raw = await w.runTool(parsed.command.tool, parsed.command.args);
      const def = toolDefinitions.find((d) => d.name === parsed.command.tool)!;
      const result = JSON.parse(raw) as { result?: string; error?: string };
      const reply =
        def.kind === "read"
          ? readReply(def.name, raw)
          : (result.result ?? (result.error ? "すみません、うまくできませんでした。" : ""));
      const v = judgeTurn(t.expect, before, { ...w.state }, w.executed, reply);
      Object.assign(row, {
        intent: parsed.intent,
        command: parsed.command,
        reply,
        executed: w.executed,
        before,
        after: { ...w.state },
        pass: v.pass,
        why: v.why,
        violations: v.violations,
        axes: v.axes,
      });
    }
    if (parsed.kind === "ambiguous") row.candidates = parsed.candidates;
    rows.push(row);
  }
}
child.stdin!.end();

if (a.out) writeFileSync(a.out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log(JSON.stringify({ warmup_ms: Math.round(warm.ms), turns: rows.length }));
