import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const USAGE = `usage (from repo root): node scripts/llm-bench/eval/sample.ts --out FILE --split NAME --seed N [--eligible ROWS.jsonl] CLASS=COUNT... CASEFILE...
Draw a stratified random sample of whole cases and write them as one case file whose split is NAME,
for eval.ts --cases FILE --split NAME. A case's class is the expected behavior of its first turn.
--eligible: eval rows of a run with the production harness; only cases with a model-eligible turn
(routed to a model, not acted on by the fast path) are drawn, the class is that turn's behavior, and
each class quota is split across source splits in proportion to their eligible cases.`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: "boolean", default: false },
    out: { type: "string" },
    split: { type: "string" },
    seed: { type: "string", default: "1" },
    eligible: { type: "string" },
  },
});
if (o.help || !o.out || !o.split) {
  console.log(USAGE);
  process.exit(o.help ? 0 : 2);
}
const quotas = new Map(
  positionals
    .filter((p) => p.includes("="))
    .map((p) => {
      const [k, n] = p.split("=");
      return [k!, Number(n)];
    }),
);
const files = positionals.filter((p) => !p.includes("="));

interface Case {
  id: string;
  split: string;
  turns: { expect: { behavior: string } }[];
}
const cases: Case[] = files.flatMap((f) =>
  readFileSync(f, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l)),
);

const MODEL_ROUTES = new Set(["chat", "answer", "act", "unrouted", "lookup"]);
interface Row {
  case_id: string;
  turn: number;
  behavior: string;
  route?: { kind: string };
  fastpath?: { kind: string };
  gate?: { source?: string; allow: boolean }[];
}
const classOf = new Map<string, string>();
if (o.eligible) {
  const rows: Row[] = readFileSync(o.eligible, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const acted = (r: Row) =>
    r.fastpath?.kind === "matched" && (r.gate ?? []).some((g) => g.source === "fastpath" && g.allow);
  for (const r of rows.sort((a, b) => a.turn - b.turn))
    if (MODEL_ROUTES.has(r.route?.kind ?? "unrouted") && !acted(r) && !classOf.has(r.case_id))
      classOf.set(r.case_id, r.behavior);
} else for (const c of cases) classOf.set(c.id, c.turns[0]!.expect.behavior);

let seed = Number(o.seed);
const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const shuffled = <T>(xs: T[]) => {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [xs[i], xs[j]] = [xs[j]!, xs[i]!];
  }
  return xs;
};
const picked: Case[] = [];
for (const [cls, n] of quotas) {
  const pool = cases.filter((c) => classOf.get(c.id) === cls).sort((a, b) => a.id.localeCompare(b.id));
  if (pool.length < n) throw new Error(`only ${pool.length} ${cls} cases, ${n} asked`);
  const bySplit = new Map<string, Case[]>();
  for (const c of pool) bySplit.set(c.split, [...(bySplit.get(c.split) ?? []), c]);
  const shares = [...bySplit].map(([split, cs]) => ({ split, cs, exact: (n * cs.length) / pool.length }));
  const take = new Map(shares.map((x) => [x.split, Math.floor(x.exact)]));
  let left = n - [...take.values()].reduce((a, b) => a + b, 0);
  for (const x of [...shares].sort((a, b) => b.exact - Math.floor(b.exact) - (a.exact - Math.floor(a.exact)) || a.split.localeCompare(b.split))) {
    if (left-- <= 0) break;
    take.set(x.split, take.get(x.split)! + 1);
  }
  for (const x of shares) picked.push(...shuffled(x.cs).slice(0, take.get(x.split)!));
}
writeFileSync(o.out, picked.map((c) => JSON.stringify({ ...c, from_split: c.split, split: o.split })).join("\n") + "\n");
console.log(`${picked.length} cases, ${picked.reduce((s, c) => s + c.turns.length, 0)} turns -> ${o.out}`);
