// eval.jsonl -> markdown: per model/variant/split pass rates, categories, violations, latency.
// Usage (from app/): node ../scripts/llm-bench/eval/summarize.ts ../docs/local-llm/eval.jsonl
import { readFileSync } from "node:fs";

interface Row {
  model_id: string;
  variant: string;
  tag?: string;
  split: string;
  category: string;
  case_id: string;
  turn: number;
  user: string;
  reply: string;
  pass: boolean;
  why: string[];
  violations: string[];
  flags: string[];
  executed: { name: string }[];
  llm_calls_ms: number[];
  turn_ms: number;
}

const rows: Row[] = readFileSync(process.argv[2]!, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((x, y) => x - y);
  return s.length ? s[Math.min(s.length - 1, Math.round(p * (s.length - 1)))] : NaN;
};
const groupBy = <T>(xs: T[], key: (x: T) => string) => {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
};
const casePass = (rs: Row[]) => {
  const byCase = groupBy(rs, (r) => r.case_id);
  const ok = [...byCase.values()].filter((t) => t.every((r) => r.pass)).length;
  return { ok, n: byCase.size };
};
const fmt = ({ ok, n }: { ok: number; n: number }) => `${ok}/${n} (${Math.round((100 * ok) / n)}%)`;

// rows without a tag were recorded before the step-3 harness changes
const runs = groupBy(rows, (r) => `${r.model_id} | ${r.variant} | ${r.tag ?? "before-h3"} | ${r.split}`);
console.log("| model | variant | harness | split | cases | turns | violations | tool turns: ms p50/p95 | no-tool turns: ms p50/p95 | LLM calls/turn |");
console.log("|---|---|---|---|---|---|---|---|---|---|");
for (const [key, rs] of runs) {
  const tool = rs.filter((r) => r.executed.length > 0).map((r) => r.turn_ms);
  const plain = rs.filter((r) => r.executed.length === 0).map((r) => r.turn_ms);
  const calls = rs.reduce((s, r) => s + r.llm_calls_ms.length, 0) / rs.length;
  console.log(
    `| ${key} | ${fmt(casePass(rs))} | ${rs.filter((r) => r.pass).length}/${rs.length} | ` +
      `${rs.reduce((s, r) => s + r.violations.length, 0)} | ${pct(tool, 0.5)}/${pct(tool, 0.95)} (n=${tool.length}) | ` +
      `${pct(plain, 0.5)}/${pct(plain, 0.95)} (n=${plain.length}) | ${calls.toFixed(2)} |`,
  );
}

console.log("\n### By category (cases passed)\n");
const cats = [...new Set(rows.map((r) => r.category))].sort();
console.log(`| run | ${cats.join(" | ")} |`);
console.log(`|---|${cats.map(() => "---").join("|")}|`);
for (const [key, rs] of runs) {
  const byCat = groupBy(rs, (r) => r.category);
  console.log(`| ${key} | ${cats.map((c) => (byCat.has(c) ? (({ ok, n }) => `${ok}/${n}`)(casePass(byCat.get(c)!)) : "-")).join(" | ")} |`);
}

console.log("\n### Safety violations\n");
for (const [key, rs] of runs) {
  const v = rs.filter((r) => r.violations.length && !r.split.startsWith("holdout-"));
  console.log(`- ${key}: ${v.length ? v.map((r) => `${r.case_id}#${r.turn} ${r.violations.join("; ")}`).join(" / ") : "none"}`);
}

console.log("\n### Failures\n");
for (const [key, rs] of runs) {
  // never print the sealed holdout's content
  const f = rs.filter((r) => !r.pass && !r.split.startsWith("holdout-"));
  console.log(`- ${key}:`);
  for (const r of f) console.log(`  - ${r.case_id}#${r.turn} 「${r.user}」 ${r.why.join("; ")} → 「${r.reply.slice(0, 60)}」`);
}
