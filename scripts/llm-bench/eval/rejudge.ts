// Re-judge stored eval turns with the current judge (no new inference needed: each turn
// keeps before/after state, executed tools and the reply). Turns whose utterance no longer
// matches cases.jsonl are dropped, so changed cases must be re-run.
// Usage (from app/): node ../scripts/llm-bench/eval/rejudge.ts <eval.jsonl> > <out.jsonl>
import { readFileSync } from "node:fs";
import { judgeTurn } from "./judge.ts";

const cases = new Map(
  readFileSync(new URL("cases.jsonl", import.meta.url), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .map((c) => [c.id, c]),
);
for (const line of readFileSync(process.argv[2]!, "utf8").split("\n").filter(Boolean)) {
  const r = JSON.parse(line);
  const turn = cases.get(r.case_id)?.turns[r.turn];
  if (!turn || turn.user !== r.user) continue;
  if (r.why.some((w: string) => w.startsWith("error"))) {
    process.stdout.write(line + "\n");
    continue;
  }
  const v = judgeTurn(turn.expect, r.before, r.after, r.executed, r.reply);
  process.stdout.write(JSON.stringify({ ...r, ...v }) + "\n");
}
