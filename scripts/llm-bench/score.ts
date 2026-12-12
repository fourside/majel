// Re-score probe.jsonl with the app's real argument validation and duration parser,
// so "pass" means "the app would have done the right thing", not "the strings matched".
// Usage (from app/): node ../scripts/llm-bench/score.ts <probe.jsonl> [cases-v2.jsonl] [run-regex]
// Only score runs made with the same cases file (e.g. run-regex "^v2" for cases-v2).
// Runs made with the old tool set (cases.jsonl) cannot be re-scored: their pass/fail is in probe.jsonl.
import { readFileSync } from "node:fs";
import { toolDefinitions, validateArgs } from "../../app/src/tools/definitions.ts";
import { parseDuration } from "../../app/src/tools/duration.ts";

interface Case {
  id: string;
  tool: string | null;
  args?: Record<string, unknown>;
  forbid_args?: string[];
}
interface Rec {
  model_id: string;
  run?: string;
  case_id: string;
  cache: string;
  tool_calls?: { name: string; arguments: string }[];
  first_delta_ms?: number;
  first_sentence_ms?: number | null;
  error?: string;
}

const [probePath, casesPath = new URL("cases-v2.jsonl", import.meta.url).pathname, runPattern = "^v2"] =
  process.argv.slice(2);
const runFilter = new RegExp(runPattern);
const lines = (p: string) => readFileSync(p!, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const cases = new Map<string, Case>(lines(casesPath).map((c: Case) => [c.id, c]));
const recs: Rec[] = lines(probePath);

export function score(c: Case, r: Rec): string | null {
  if (r.error) return "error";
  const calls = r.tool_calls ?? [];
  if (c.tool === null) return calls.length ? `unexpected ${calls.map((x) => x.name)}` : null;
  if (calls.length !== 1 || calls[0]!.name !== c.tool) return `want ${c.tool} got ${calls.map((x) => x.name)}`;
  const def = toolDefinitions.find((t) => t.name === c.tool)!;
  let raw: unknown;
  try {
    raw = JSON.parse(calls[0]!.arguments || "{}");
  } catch {
    return "args not JSON";
  }
  const v = validateArgs(def, raw);
  if (!v.ok) return `invalid: ${v.error}`;
  for (const [k, want] of Object.entries(c.args ?? {})) {
    if (k === "duration_sec") {
      const got = parseDuration(String(v.args.duration ?? ""));
      if (got !== want) return `duration ${JSON.stringify(v.args.duration)} -> ${got}`;
    } else if (k.endsWith("~")) {
      const got = String(v.args[k.slice(0, -1)] ?? "");
      if (!(Array.isArray(want) ? want : [want]).some((w) => got.includes(w))) return `${k.slice(0, -1)}=${got}`;
    } else if (v.args[k] !== want) {
      return `${k}=${JSON.stringify(v.args[k])}`;
    }
  }
  for (const k of c.forbid_args ?? []) if (v.args[k] !== undefined) return `unexpected ${k}`;
  return null;
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.round(p * (s.length - 1)))] : "-";
};
const groups = new Map<string, Rec[]>();
for (const r of recs) {
  if (!cases.has(r.case_id) || !runFilter.test(r.run ?? "default")) continue;
  const key = `${r.model_id} | ${r.run ?? "default"}`;
  groups.set(key, [...(groups.get(key) ?? []), r]);
}
console.log("| model | run | pass | tool asks | no-tool asks | first delta p50/p95 ms | first sentence p50/p95 ms |");
console.log("|---|---|---|---|---|---|---|");
const failures: string[] = [];
for (const [key, rs] of groups) {
  const results = rs.map((r) => ({ r, c: cases.get(r.case_id)!, why: score(cases.get(r.case_id)!, r) }));
  const count = (f: (x: (typeof results)[0]) => boolean) => {
    const xs = results.filter(f);
    return `${xs.filter((x) => x.why === null).length}/${xs.length}`;
  };
  const warm = rs.filter((r) => r.cache === "warm_prefix" && !r.error);
  const fd = warm.map((r) => r.first_delta_ms!).filter(Number.isFinite);
  const fs = warm.filter((r) => !r.tool_calls?.length && r.first_sentence_ms).map((r) => r.first_sentence_ms!);
  console.log(`| ${key} | ${count(() => true)} | ${count((x) => x.c.tool !== null)} | ${count((x) => x.c.tool === null)} | ${pct(fd, 0.5)}/${pct(fd, 0.95)} | ${pct(fs, 0.5)}/${pct(fs, 0.95)} |`);
  const fails = [...new Set(results.filter((x) => x.why).map((x) => `${x.r.case_id}: ${x.why}`))];
  failures.push(`- ${key}: ${fails.join("; ") || "none"}`);
}
console.log("\nFailures (deduplicated across reps):\n" + failures.join("\n"));
