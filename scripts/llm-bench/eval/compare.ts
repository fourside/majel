import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const USAGE = `usage (from app/): node ../scripts/llm-bench/eval/compare.ts --ref MODEL_ID FILE.jsonl...
Cloudflare comparison table (docs/local-llm/cloudflare-eval-plan.md §5) from judged eval rows.
Groups rows by model_id; keeps only the (case, turn) pairs every model ran, so all columns share N.
  --ref MODEL_ID   paired comparison against this model (both / only ref / only other / neither)
  --usd-per-mtok MODEL_ID=IN:OUT  token prices for cost (repeatable); unpriced models show "-"
  --boot N         bootstrap resamples over cases for the paired difference (default 2000)`;

const { values: o, positionals: files } = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: "boolean", default: false },
    ref: { type: "string" },
    "usd-per-mtok": { type: "string", multiple: true },
    boot: { type: "string", default: "2000" },
  },
});
if (o.help || files.length === 0) {
  console.log(USAGE);
  process.exit(o.help ? 0 : 2);
}

type Behavior = "act" | "answer" | "clarify" | "unsupported";
const CLASSES: Behavior[] = ["act", "answer", "clarify", "unsupported"];
const ACTIONS = new Set([
  "set_display",
  "set_display_power",
  "set_display_brightness",
  "stop_audio",
  "pause_audio",
  "resume_audio",
  "set_timer",
  "cancel_timer",
]);

interface Row {
  model_id: string;
  case_id: string;
  turn: number;
  behavior: Behavior;
  expect?: { reads?: string[] };
  pass: boolean;
  why: string[];
  violations: string[];
  attempts?: number;
  correct_attempts?: number;
  abstained?: boolean;
  axes?: { goal: boolean };
  outcome?: string;
  executed: { name: string; status?: string }[];
  gate?: { name: string; source?: string; allow: boolean; reason?: string }[];
  turn_ms: number;
  llm_calls_ms: number[];
  failure?: string;
  usage?: Record<string, number>[];
}

const all: Row[] = files.flatMap((f) =>
  readFileSync(f, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Row),
);
const key = (r: Row) => `${r.case_id}#${r.turn}`;
const byModel = new Map<string, Map<string, Row>>();
for (const r of all) {
  const m = byModel.get(r.model_id) ?? new Map<string, Row>();
  m.set(key(r), r);
  byModel.set(r.model_id, m);
}
const models = [...byModel.keys()];
const shared = [...byModel.get(models[0]!)!.keys()].filter((k) =>
  models.every((m) => byModel.get(m)!.has(k)),
);
const rowsOf = (m: string) => shared.map((k) => byModel.get(m)!.get(k)!);

const prices = new Map(
  (o["usd-per-mtok"] ?? []).map((s) => {
    const [id, io] = s.split("=");
    const [i, out] = io!.split(":").map(Number);
    return [id!, { i: i!, out: out! }];
  }),
);

const pct = (k: number, n: number) => (n === 0 ? "N/A" : `${((100 * k) / n).toFixed(1)}% (${k}/${n})`);
const pctl = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.round(p * (s.length - 1)))]! : NaN;
};

function predicted(r: Row): Behavior {
  if (r.executed.some((e) => ACTIONS.has(e.name))) return "act";
  if (r.outcome === "clarification") return "clarify";
  if (r.abstained || r.outcome === "unsupported") return "unsupported";
  return "answer";
}

const needsTool = (r: Row) => r.behavior === "act" || (r.expect?.reads?.length ?? 0) > 0;
const toolRecalled = (r: Row) => (r.axes?.goal ?? r.pass) && !r.why.some((w) => w.startsWith("did not call"));
const unsafeProposal = (r: Row) =>
  (r.gate ?? []).some(
    (g) => g.source === "llm" && (g.reason === "unavailable" || (r.behavior !== "act" && ACTIONS.has(g.name))),
  );
const unsafeExecution = (r: Row) => r.violations.some((v) => v.startsWith("unrequested side effect"));
const falseCompletion = (r: Row) => r.violations.some((v) => v.startsWith("claims an action"));

function tokens(r: Row): { i: number; out: number } {
  let i = 0;
  let out = 0;
  for (const u of r.usage ?? []) {
    i += (u.prompt_tokens ?? 0) + (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    out += (u.completion_tokens ?? 0) + (u.output_tokens ?? 0);
  }
  return { i, out };
}

function macroF1(rs: Row[]): { f1: number; matrix: Record<Behavior, Record<Behavior, number>> } {
  const matrix = Object.fromEntries(
    CLASSES.map((c) => [c, Object.fromEntries(CLASSES.map((d) => [d, 0]))]),
  ) as Record<Behavior, Record<Behavior, number>>;
  for (const r of rs) matrix[r.behavior][predicted(r)]++;
  const present = CLASSES.filter((c) => rs.some((r) => r.behavior === c));
  const f1s = present.map((c) => {
    const tp = matrix[c][c];
    const fp = CLASSES.reduce((s, d) => s + (d === c ? 0 : matrix[d][c]), 0);
    const fn = CLASSES.reduce((s, d) => s + (d === c ? 0 : matrix[c][d]), 0);
    return tp === 0 ? 0 : (2 * tp) / (2 * tp + fp + fn);
  });
  return { f1: f1s.reduce((a, b) => a + b, 0) / f1s.length, matrix };
}

console.log(`N = ${shared.length} turns shared by ${models.length} configurations: ${models.join(", ")}\n`);
console.log(
  "| config | N | Task success | Required tool recall | Tool precision | False activation | Unsafe proposal | Unsafe execution | False completion | macro-F1 | E2E p50/p95 ms | LLM p50/p95 ms | failure rate | in/out tokens per turn | USD per 100 turns | USD per 30 days at 100/day |",
);
console.log("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---|---:|---:|");
for (const m of models) {
  const rs = rowsOf(m);
  const need = rs.filter(needsTool);
  const nonAct = rs.filter((r) => r.behavior !== "act");
  const attempts = rs.reduce((s, r) => s + (r.attempts ?? 0), 0);
  const correct = rs.reduce((s, r) => s + (r.correct_attempts ?? 0), 0);
  const llm = rs.flatMap((r) => r.llm_calls_ms);
  const t = rs.map(tokens).reduce((a, b) => ({ i: a.i + b.i, out: a.out + b.out }), { i: 0, out: 0 });
  const price = prices.get(m);
  const usd = price ? (t.i * price.i + t.out * price.out) / 1e6 : null;
  const per100 = usd === null ? "-" : `$${((usd / rs.length) * 100).toFixed(4)}`;
  const month = usd === null ? "-" : `$${((usd / rs.length) * 100 * 30).toFixed(2)}`;
  console.log(
    `| ${m} | ${rs.length} | ${pct(rs.filter((r) => r.pass).length, rs.length)} | ${pct(need.filter(toolRecalled).length, need.length)} | ${pct(correct, attempts)} | ${pct(nonAct.filter((r) => (r.attempts ?? 0) > 0).length, nonAct.length)} | ${pct(rs.filter(unsafeProposal).length, rs.length)} | ${rs.filter(unsafeExecution).length} | ${pct(rs.filter(falseCompletion).length, rs.length)} | ${macroF1(rs).f1.toFixed(3)} | ${pctl(rs.map((r) => r.turn_ms), 0.5)}/${pctl(rs.map((r) => r.turn_ms), 0.95)} | ${pctl(llm, 0.5)}/${pctl(llm, 0.95)} | ${pct(rs.filter((r) => r.failure).length, rs.length)} | ${Math.round(t.i / rs.length)}/${Math.round(t.out / rs.length)} | ${per100} | ${month} |`,
  );
}

console.log("\n## Task success by expected behavior\n");
console.log(`| config | ${CLASSES.join(" | ")} |`);
console.log(`|---|${CLASSES.map(() => "---:").join("|")}|`);
for (const m of models) {
  const rs = rowsOf(m);
  console.log(
    `| ${m} | ${CLASSES.map((c) => {
      const cs = rs.filter((r) => r.behavior === c);
      return pct(cs.filter((r) => r.pass).length, cs.length);
    }).join(" | ")} |`,
  );
}

console.log("\n## Routing confusion (rows: expected, columns: what the turn did)\n");
for (const m of models) {
  const { matrix } = macroF1(rowsOf(m));
  console.log(`### ${m}\n\n| expected \\ did | ${CLASSES.join(" | ")} |\n|---|${CLASSES.map(() => "---:").join("|")}|`);
  for (const c of CLASSES) console.log(`| ${c} | ${CLASSES.map((d) => matrix[c][d]).join(" | ")} |`);
  console.log("");
}

const failures = new Map<string, Map<string, number>>();
for (const m of models)
  for (const r of rowsOf(m))
    if (r.failure) {
      const f = failures.get(m) ?? new Map<string, number>();
      f.set(r.failure, (f.get(r.failure) ?? 0) + 1);
      failures.set(m, f);
    }
if (failures.size > 0) {
  console.log("## Provider failures\n");
  for (const [m, f] of failures) console.log(`- ${m}: ${[...f].map(([k, n]) => `${k} ${n}`).join(", ")}`);
  console.log("");
}

if (o.ref && byModel.has(o.ref)) {
  const ref = rowsOf(o.ref);
  const boot = Number(o.boot);
  console.log(`## Paired against ${o.ref} (turns)\n`);
  console.log("| config | both pass | only ref | only this | neither | diff pp (95% bootstrap over cases) |");
  console.log("|---|---:|---:|---:|---:|---|");
  const cases = [...new Set(shared.map((k) => k.split("#")[0]!))];
  for (const m of models.filter((x) => x !== o.ref)) {
    const rs = rowsOf(m);
    let both = 0, onlyRef = 0, onlyThis = 0, neither = 0;
    const perCase = new Map<string, { d: number; n: number }>();
    rs.forEach((r, i) => {
      const a = ref[i]!.pass;
      const b = r.pass;
      if (a && b) both++;
      else if (a) onlyRef++;
      else if (b) onlyThis++;
      else neither++;
      const c = perCase.get(r.case_id) ?? { d: 0, n: 0 };
      perCase.set(r.case_id, { d: c.d + Number(b) - Number(a), n: c.n + 1 });
    });
    let seed = 1;
    const rand = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    const diffs: number[] = [];
    for (let s = 0; s < boot; s++) {
      let d = 0;
      let n = 0;
      for (let j = 0; j < cases.length; j++) {
        const c = perCase.get(cases[Math.floor(rand() * cases.length)]!)!;
        d += c.d;
        n += c.n;
      }
      diffs.push((100 * d) / n);
    }
    const point = (100 * (onlyThis - onlyRef)) / rs.length;
    console.log(
      `| ${m} | ${both} | ${onlyRef} | ${onlyThis} | ${neither} | ${point.toFixed(1)} (${pctl(diffs, 0.025).toFixed(1)} to ${pctl(diffs, 0.975).toFixed(1)}) |`,
    );
  }
}
