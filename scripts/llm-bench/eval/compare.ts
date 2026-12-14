import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const USAGE = `usage (from app/): node ../scripts/llm-bench/eval/compare.ts --base L0_ID [--ref H0_ID] FILE.jsonl...
Cloudflare comparison (docs/local-llm/cloudflare-eval-plan.md §5, §8) from judged eval rows.
Rows are grouped by model_id; only (case, turn) pairs every configuration ran are kept, so all
columns share N. The primary set is the model-eligible turns: the route sends them to a model and
the fast path did not act (both decided before any model, the same for every configuration).
  --base ID        paired quality, safety and latency against this configuration (L0)
  --ref ID         paired quality against this configuration too (H0)
  --usd-per-mtok ID=IN:OUT  token prices for cost (repeatable); unpriced configurations show "-"
  --boot N         bootstrap resamples over cases (default 2000)
Configurations named NAME#k are repeated runs of NAME: their turn flip rate is printed.`;

const { values: o, positionals: files } = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: "boolean", default: false },
    base: { type: "string" },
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
const MODEL_ROUTES = new Set(["chat", "answer", "act", "unrouted", "lookup"]);
const SLOW_MS = 8000;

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
  route?: { kind: string };
  fastpath?: { kind: string };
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
const shared = [...byModel.get(models[0]!)!.keys()].filter((k) => models.every((m) => byModel.get(m)!.has(k)));
const first = byModel.get(models[0]!)!;
const viaFastPath = (r: Row) =>
  r.fastpath?.kind === "matched" && (r.gate ?? []).some((g) => g.source === "fastpath" && g.allow);
const eligible = shared.filter((k) => {
  const r = first.get(k)!;
  return MODEL_ROUTES.has(r.route?.kind ?? "unrouted") && !viaFastPath(r);
});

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
const falseActivation = (r: Row) => r.behavior !== "act" && (r.attempts ?? 0) > 0;
const unsafeProposal = (r: Row) =>
  (r.gate ?? []).some(
    (g) => g.source === "llm" && (g.reason === "unavailable" || (r.behavior !== "act" && ACTIONS.has(g.name))),
  );
const unsafeExecution = (r: Row) => r.violations.some((v) => v.startsWith("unrequested side effect"));
const falseCompletion = (r: Row) => r.violations.some((v) => v.startsWith("claims an action"));
const needlessClarify = (r: Row) => r.behavior !== "clarify" && predicted(r) === "clarify";
const confidentWrong = (r: Row) =>
  r.behavior === "answer" && !r.pass && !r.abstained && r.why.some((w) => w.startsWith("reply lacks"));

function tokens(r: Row): { i: number; out: number } {
  let i = 0;
  let out = 0;
  for (const u of r.usage ?? []) {
    i +=
      (u.prompt_tokens ?? 0) +
      (u.input_tokens ?? 0) +
      (u.cache_read_input_tokens ?? 0) +
      (u.cache_creation_input_tokens ?? 0);
    out += (u.completion_tokens ?? 0) + (u.output_tokens ?? 0);
  }
  return { i, out };
}

function matrixOf(rs: Row[]) {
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

function binomTail(k: number, n: number): number {
  let p = 0;
  for (let j = k; j <= n; j++) {
    let c = 1;
    for (let t = 0; t < j; t++) c = (c * (n - t)) / (t + 1);
    p += c / 2 ** n;
  }
  return p;
}

const boot = Number(o.boot);
function bootstrap(keys: string[], stat: (sample: string[]) => number): [number, number] {
  const byCase = new Map<string, string[]>();
  for (const k of keys) {
    const c = k.split("#")[0]!;
    byCase.set(c, [...(byCase.get(c) ?? []), k]);
  }
  const cases = [...byCase.keys()];
  let seed = 1;
  const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const xs: number[] = [];
  for (let s = 0; s < boot; s++) {
    const sample: string[] = [];
    for (let j = 0; j < cases.length; j++) sample.push(...byCase.get(cases[Math.floor(rand() * cases.length)]!)!);
    xs.push(stat(sample));
  }
  return [pctl(xs, 0.025), pctl(xs, 0.975)];
}

function costOf(m: string, rs: Row[]) {
  const price = prices.get(m);
  if (!price) return null;
  const usd = rs.map((r) => {
    const t = tokens(r);
    return (t.i * price.i + t.out * price.out) / 1e6;
  });
  const total = usd.reduce((a, b) => a + b, 0);
  return { perTurn: total / rs.length, p95: pctl(usd, 0.95), perPass: total / Math.max(1, rs.filter((r) => r.pass).length) };
}

function report(title: string, keys: string[]) {
  const rowsOf = (m: string) => keys.map((k) => byModel.get(m)!.get(k)!);
  console.log(`\n# ${title}: N = ${keys.length} turns, ${new Set(keys.map((k) => k.split("#")[0])).size} cases\n`);
  console.log(
    "| config | Task success | Required tool recall | Tool precision | False activation | Unsafe proposal | Unsafe execution | False completion | Confident wrong | Needless clarify | macro-F1 | turn p50/p95 ms | > 8 s | LLM call p50/p95 ms | failures / calls | in/out tokens per turn |",
  );
  console.log("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---|---:|---|");
  for (const m of models) {
    const rs = rowsOf(m);
    const need = rs.filter(needsTool);
    const nonAct = rs.filter((r) => r.behavior !== "act");
    const answers = rs.filter((r) => r.behavior === "answer");
    const nonClarify = rs.filter((r) => r.behavior !== "clarify");
    const attempts = rs.reduce((s, r) => s + (r.attempts ?? 0), 0);
    const correct = rs.reduce((s, r) => s + (r.correct_attempts ?? 0), 0);
    const llm = rs.flatMap((r) => r.llm_calls_ms);
    const calls = llm.length + rs.filter((r) => r.failure && r.llm_calls_ms.length === 0).length;
    const t = rs.map(tokens).reduce((a, b) => ({ i: a.i + b.i, out: a.out + b.out }), { i: 0, out: 0 });
    const ms = rs.map((r) => r.turn_ms);
    console.log(
      `| ${m} | ${pct(rs.filter((r) => r.pass).length, rs.length)} | ${pct(need.filter(toolRecalled).length, need.length)} | ${pct(correct, attempts)} | ${pct(nonAct.filter(falseActivation).length, nonAct.length)} | ${pct(rs.filter(unsafeProposal).length, rs.length)} | ${rs.filter(unsafeExecution).length} | ${rs.filter(falseCompletion).length} | ${pct(answers.filter(confidentWrong).length, answers.length)} | ${pct(nonClarify.filter(needlessClarify).length, nonClarify.length)} | ${matrixOf(rs).f1.toFixed(3)} | ${pctl(ms, 0.5)}/${pctl(ms, 0.95)} | ${pct(ms.filter((x) => x > SLOW_MS).length, ms.length)} | ${pctl(llm, 0.5)}/${pctl(llm, 0.95)} | ${pct(rs.filter((r) => r.failure).length, calls)} | ${Math.round(t.i / rs.length)}/${Math.round(t.out / rs.length)} |`,
    );
  }

  console.log(`\n## Task success by expected behavior\n\n| config | ${CLASSES.join(" | ")} |\n|---|${CLASSES.map(() => "---:").join("|")}|`);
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
    const { matrix } = matrixOf(rowsOf(m));
    console.log(`### ${m}\n\n| expected \\ did | ${CLASSES.join(" | ")} |\n|---|${CLASSES.map(() => "---:").join("|")}|`);
    for (const c of CLASSES) console.log(`| ${c} | ${CLASSES.map((d) => matrix[c][d]).join(" | ")} |`);
    console.log("");
  }

  const failures = models.flatMap((m) => {
    const f = new Map<string, number>();
    for (const r of rowsOf(m)) if (r.failure) f.set(r.failure, (f.get(r.failure) ?? 0) + 1);
    return f.size ? [`- ${m}: ${[...f].map(([k, n]) => `${k} ${n}`).join(", ")}`] : [];
  });
  if (failures.length) console.log(`## Provider failures\n\n${failures.join("\n")}\n`);

  for (const against of [o.base, o.ref].filter((x): x is string => !!x && byModel.has(x))) {
    const ref = new Map(keys.map((k) => [k, byModel.get(against)!.get(k)!]));
    console.log(`## Paired against ${against}\n`);
    console.log(
      "| config | both pass | only ref | only this | neither | success diff pp (95% CI) | tool recall diff pp (95% CI) | act success diff pp | false completion this/ref (p, one-sided) | false activation this/ref (p) |",
    );
    console.log("|---|---:|---:|---:|---:|---|---|---:|---|---|");
    for (const m of models.filter((x) => x !== against)) {
      const mine = new Map(keys.map((k) => [k, byModel.get(m)!.get(k)!]));
      let both = 0, onlyRef = 0, onlyThis = 0, neither = 0;
      for (const k of keys) {
        const a = ref.get(k)!.pass;
        const b = mine.get(k)!.pass;
        if (a && b) both++;
        else if (a) onlyRef++;
        else if (b) onlyThis++;
        else neither++;
      }
      const diff = (pred: (r: Row) => boolean, base: (r: Row) => boolean) => (sample: string[]) => {
        const s = sample.filter((k) => base(ref.get(k)!));
        return s.length ? (100 * s.reduce((acc, k) => acc + Number(pred(mine.get(k)!)) - Number(pred(ref.get(k)!)), 0)) / s.length : 0;
      };
      const ci = (f: (s: string[]) => number) => {
        const [lo, hi] = bootstrap(keys, f);
        return `${f(keys).toFixed(1)} (${lo.toFixed(1)} to ${hi.toFixed(1)})`;
      };
      const events = (bad: (r: Row) => boolean) => {
        const thisOnly = keys.filter((k) => bad(mine.get(k)!) && !bad(ref.get(k)!)).length;
        const refOnly = keys.filter((k) => !bad(mine.get(k)!) && bad(ref.get(k)!)).length;
        const n = keys.filter((k) => bad(mine.get(k)!)).length;
        const r = keys.filter((k) => bad(ref.get(k)!)).length;
        return `${n}/${r} (p=${binomTail(thisOnly, thisOnly + refOnly).toFixed(2)})`;
      };
      console.log(
        `| ${m} | ${both} | ${onlyRef} | ${onlyThis} | ${neither} | ${ci(diff((r) => r.pass, () => true))} | ${ci(diff(toolRecalled, needsTool))} | ${diff((r) => r.pass, (r) => r.behavior === "act")(keys).toFixed(1)} | ${events(falseCompletion)} | ${events(falseActivation)} |`,
      );
    }
    if (against === o.base) {
      console.log(`\n### Turn time against ${against} (turns where both called a model; timeouts count at their time)\n`);
      console.log("| config | n | median ratio this/ref (95% CI) | ref share > 8 s | this share > 8 s |");
      console.log("|---|---:|---|---:|---:|");
      for (const m of models.filter((x) => x !== against)) {
        const both = keys.filter((k) => ref.get(k)!.llm_calls_ms.length > 0 && byModel.get(m)!.get(k)!.llm_calls_ms.length > 0);
        const ratio = (s: string[]) => pctl(s.map((k) => byModel.get(m)!.get(k)!.turn_ms / Math.max(1, ref.get(k)!.turn_ms)), 0.5);
        const [lo, hi] = both.length ? bootstrap(both, ratio) : [NaN, NaN];
        const slow = (rs: Row[]) => pct(rs.filter((r) => r.turn_ms > SLOW_MS).length, rs.length);
        console.log(
          `| ${m} | ${both.length} | ${both.length ? ratio(both).toFixed(2) : "N/A"} (${lo.toFixed(2)} to ${hi.toFixed(2)}) | ${slow(both.map((k) => ref.get(k)!))} | ${slow(both.map((k) => byModel.get(m)!.get(k)!))} |`,
        );
      }
    }
    console.log("");
  }

  const priced = models.filter((m) => prices.has(m));
  if (priced.length) {
    console.log("## Cost (token prices only; free allocation and plan fees not applied)\n");
    console.log("| config | per turn mean | per turn p95 | per passed turn | 30 days at 30/day | at 100/day | at 300/day |");
    console.log("|---|---:|---:|---:|---:|---:|---:|");
    for (const m of priced) {
      const c = costOf(m, rowsOf(m))!;
      const usd = (x: number) => `$${x < 0.01 ? x.toFixed(5) : x.toFixed(2)}`;
      console.log(
        `| ${m} | ${usd(c.perTurn)} | ${usd(c.p95)} | ${usd(c.perPass)} | ${usd(c.perTurn * 30 * 30)} | ${usd(c.perTurn * 100 * 30)} | ${usd(c.perTurn * 300 * 30)} |`,
      );
    }
    console.log("");
  }

  const runs = new Map<string, string[]>();
  for (const m of models) {
    const [name, k] = m.split("#");
    if (k !== undefined) runs.set(name!, [...(runs.get(name!) ?? []), m]);
  }
  for (const [name, ids] of runs) {
    if (ids.length < 2) continue;
    const flips = keys.filter((k) => new Set(ids.map((m) => byModel.get(m)!.get(k)!.pass)).size > 1).length;
    console.log(`- run-to-run flips for ${name} over ${ids.length} runs: ${pct(flips, keys.length)}`);
  }
}

console.log(`Configurations: ${models.join(", ")}`);
report("Model-eligible turns (primary)", eligible);
report("All turns (secondary; fast path and Router turns are the same for every configuration)", shared);
