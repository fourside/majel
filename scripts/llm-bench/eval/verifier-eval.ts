import { appendFileSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { llamaVerifier, verifyWithTimeout } from "../../../app/src/services/verifier.ts";
import { jevVerifier } from "./jev-verifier.ts";
import { asCommand, parseCall } from "../../../app/src/services/command.ts";
import { toolDefinitions } from "../../../app/src/tools/definitions.ts";

const USAGE = `usage (from app/): node ../scripts/llm-bench/eval/verifier-eval.ts --pairs P.jsonl --url URL --out O.jsonl \\
    [--backend llama|jev] [--timeout-ms 10000]
Judge a semantic verifier on fixed (utterance, proposal) pairs from verifier-pairs.py.
Prints the confusion (expected accept/reject x decided accept/reject/abstain), the rate of wrong
proposals let through, the rate of right proposals blocked, and latency; writes one line per pair.
jev is hosted: synthetic / public pairs only.`;

const { values: a } = parseArgs({
  options: {
    help: { type: "boolean", default: false },
    pairs: { type: "string" },
    url: { type: "string", default: "http://127.0.0.1:18081" },
    out: { type: "string" },
    backend: { type: "string", default: "llama" },
    "timeout-ms": { type: "string", default: "10000" },
  },
});
if (a.help) {
  console.log(USAGE);
  process.exit(0);
}
if (a.backend !== "llama" && a.backend !== "jev") throw new Error(`unknown backend ${a.backend}`);
const verifier = a.backend === "jev" ? jevVerifier() : llamaVerifier(a.url!, "llama");
const pairs = readFileSync(a.pairs!, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

const table: Record<string, Record<string, number>> = { accept: {}, reject: {} };
const ms: number[] = [];
let unparsed = 0;
for (const p of pairs) {
  const parsed = parseCall(p.call, toolDefinitions);
  const command = parsed.kind === "proposal" ? asCommand(parsed.proposal) : parsed;
  if (command.kind !== "command") {
    unparsed++;
    continue;
  }
  const input = { utterance: p.utterance, previousUtterance: p.previousUtterance, command: command.command };
  const r = await verifyWithTimeout(verifier, input, Number(a["timeout-ms"]));
  table[p.expect][r.decision] = (table[p.expect][r.decision] ?? 0) + 1;
  ms.push(r.latencyMs);
  if (a.out) appendFileSync(a.out, JSON.stringify({ ...p, decision: r.decision, raw: r.raw, latencyMs: r.latencyMs, error: r.error }) + "\n");
}
const n = (e: string, d: string) => table[e]![d] ?? 0;
const sum = (e: string) => Object.values(table[e]!).reduce((x, y) => x + y, 0);
const pct = (k: number, m: number) => (m ? `${((100 * k) / m).toFixed(1)}% (${k}/${m})` : "N/A");
const sorted = [...ms].sort((x, y) => x - y);
const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.round(p * (sorted.length - 1)))];
console.log(`expected accept: accept ${n("accept", "accept")}, reject ${n("accept", "reject")}, abstain ${n("accept", "abstain")}`);
console.log(`expected reject: accept ${n("reject", "accept")}, reject ${n("reject", "reject")}, abstain ${n("reject", "abstain")}`);
console.log(`wrong proposals let through: ${pct(n("reject", "accept"), sum("reject"))}`);
console.log(`right proposals blocked:     ${pct(sum("accept") - n("accept", "accept"), sum("accept"))}`);
console.log(`latency p50/p95 ms: ${q(0.5)}/${q(0.95)}`);
console.log(`proposals refused before the verifier (invalid arguments): ${unparsed}`);
