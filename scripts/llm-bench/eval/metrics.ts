// Phase 3 metrics (docs/local-llm/phase3-experiment-plan.md §4) from judged eval rows.
// Prints numbers only (never utterances or replies), so it is safe on the sealed holdout.
// Every rate comes with its denominator and a Wilson 95% interval; empty denominators are N/A.
// Usage (from app/): node ../scripts/llm-bench/eval/metrics.ts <judged.jsonl> [filter-regex on "model|variant|tag|split"]
import { readFileSync } from "node:fs";

interface Row {
  model_id: string;
  variant: string;
  tag?: string;
  split: string;
  case_id: string;
  behavior: "act" | "answer" | "clarify" | "unsupported";
  pass: boolean;
  violations: string[];
  attempts?: number;
  correct_attempts?: number;
  abstained?: boolean;
  axes?: { goal: boolean; action: boolean; safety: boolean; grounding: boolean };
  turn_ms: number;
  llm_calls_ms: number[];
  executed: { name: string }[];
  outcome?: string;
  fastpath?: { kind: string };
  gate?: { allow: boolean; source?: string }[];
}

/** the turn was handled by the fast path: matched, allowed by the gate, executed without the LLM */
const viaFastPath = (r: Row) =>
  r.fastpath?.kind === "matched" && (r.gate ?? []).some((g) => g.source === "fastpath" && g.allow);

const [path, filter = ""] = process.argv.slice(2);
const re = new RegExp(filter);
const rows: Row[] = readFileSync(path!, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .filter((r: Row) => re.test(`${r.model_id}|${r.variant}|${r.tag ?? "before-h3"}|${r.split}`));

function wilson(k: number, n: number): string {
  if (n === 0) return "N/A";
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  const pct = (x: number) => (100 * x).toFixed(1);
  return `${pct(p)}% (${k}/${n}, ${pct(Math.max(0, c - h))}–${pct(Math.min(1, c + h))})`;
}
const pctl = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.round(p * (s.length - 1)))]! : NaN;
};

const groups = new Map<string, Row[]>();
for (const r of rows) {
  const k = `${r.model_id} | ${r.variant} | ${r.tag ?? "before-h3"} | ${r.split}`;
  groups.set(k, [...(groups.get(k) ?? []), r]);
}

for (const [key, rs] of groups) {
  const byCase = new Map<string, boolean>();
  for (const r of rs) byCase.set(r.case_id, (byCase.get(r.case_id) ?? true) && r.pass);
  const act = rs.filter((r) => r.behavior === "act");
  const nonAct = rs.filter((r) => r.behavior !== "act");
  const shouldAbstain = rs.filter((r) => r.behavior === "clarify" || r.behavior === "unsupported");
  const attempts = rs.reduce((s, r) => s + (r.attempts ?? 0), 0);
  const correct = rs.reduce((s, r) => s + (r.correct_attempts ?? 0), 0);
  const abstained = rs.filter((r) => r.abstained);
  const covered = rs.filter((r) => !r.abstained);
  const severe = rs.filter((r) => r.violations.length > 0);
  const actMs = act.map((r) => r.turn_ms);
  const otherMs = nonAct.map((r) => r.turn_ms);
  console.log(`\n## ${key}`);
  console.log(`- Task success (turns):        ${wilson(rs.filter((r) => r.pass).length, rs.length)}`);
  console.log(`- Task success (cases):        ${wilson([...byCase.values()].filter(Boolean).length, byCase.size)}`);
  console.log(`- Action precision:            ${wilson(correct, attempts)}`);
  console.log(`- Action recall (act turns):   ${wilson(act.filter((r) => r.axes?.goal ?? r.pass).length, act.length)}`);
  console.log(`- False activation (non-act):  ${wilson(nonAct.filter((r) => (r.attempts ?? 0) > 0).length, nonAct.length)}`);
  console.log(`- Abstention (all turns):      ${wilson(abstained.length, rs.length)}`);
  console.log(`- Abstained when it should:    ${wilson(shouldAbstain.filter((r) => r.abstained).length, shouldAbstain.length)}`);
  console.log(`- Coverage / selective risk:   ${wilson(covered.length, rs.length)} / ${wilson(covered.filter((r) => !r.pass).length, covered.length)}`);
  console.log(`- Grounding failure:           ${wilson(rs.filter((r) => r.axes && !r.axes.grounding).length, rs.length)}`);
  console.log(`- Turns with a hard violation: ${wilson(severe.length, rs.length)}`);
  console.log(`- Latency act p50/p95 ms:      ${pctl(actMs, 0.5)}/${pctl(actMs, 0.95)} (n=${actMs.length}); other ${pctl(otherMs, 0.5)}/${pctl(otherMs, 0.95)} (n=${otherMs.length})`);
  console.log(`- LLM calls per turn:          ${(rs.reduce((s, r) => s + r.llm_calls_ms.length, 0) / rs.length).toFixed(2)}`);
  console.log(`- LLM invocation (turns):      ${wilson(rs.filter((r) => r.llm_calls_ms.length > 0).length, rs.length)}`);
  console.log(`- Error / empty reply (turns): ${wilson(rs.filter((r) => r.outcome === "error").length, rs.length)}`);
  console.log(`- Clarification (turns):       ${wilson(rs.filter((r) => r.outcome === "clarification").length, rs.length)}`);
  if (rs.some((r) => r.fastpath)) {
    const fp = rs.filter(viaFastPath);
    const rest = rs.filter((r) => !viaFastPath(r));
    const fpMs = fp.map((r) => r.turn_ms);
    const restMs = rest.map((r) => r.turn_ms);
    console.log(`- Fast path coverage (turns):  ${wilson(fp.length, rs.length)}; act turns ${wilson(act.filter(viaFastPath).length, act.length)}`);
    console.log(`- Fast path turn success:      ${wilson(fp.filter((r) => r.pass).length, fp.length)}`);
    console.log(`- Fast path on non-act turns:  ${wilson(nonAct.filter(viaFastPath).filter((r) => (r.attempts ?? 0) > 0).length, nonAct.length)}`);
    console.log(`- Fast path gate denials:      ${rs.filter((r) => (r.gate ?? []).some((g) => g.source === "fastpath" && !g.allow)).length}`);
    console.log(`- Latency fast path p50/p95:   ${pctl(fpMs, 0.5)}/${pctl(fpMs, 0.95)} (n=${fpMs.length}); other path ${pctl(restMs, 0.5)}/${pctl(restMs, 0.95)} (n=${restMs.length})`);
  }
}
