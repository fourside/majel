import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const USAGE = `usage (from repo root): node scripts/llm-bench/eval/sample.ts --out FILE --split NAME --seed N CLASS=COUNT... -- CASEFILE...
Draw a stratified random sample of whole cases (by the expected behavior of the case's first turn)
and write them as one case file whose split is NAME, for eval.ts --cases FILE --split NAME.`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: "boolean", default: false },
    out: { type: "string" },
    split: { type: "string" },
    seed: { type: "string", default: "1" },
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

let seed = Number(o.seed);
const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const picked: Case[] = [];
for (const [cls, n] of quotas) {
  const pool = cases.filter((c) => c.turns[0]!.expect.behavior === cls).sort((a, b) => a.id.localeCompare(b.id));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  if (pool.length < n) throw new Error(`only ${pool.length} ${cls} cases, ${n} asked`);
  picked.push(...pool.slice(0, n));
}
writeFileSync(o.out, picked.map((c) => JSON.stringify({ ...c, from_split: c.split, split: o.split })).join("\n") + "\n");
console.log(`${picked.length} cases, ${picked.reduce((s, c) => s + c.turns.length, 0)} turns -> ${o.out}`);
