import { readFileSync } from "node:fs";
import { claimsAction } from "../../../app/src/services/claims.ts";

const USAGE = `usage (from app/): node ../scripts/llm-bench/eval/claims-scan.ts EVAL.jsonl... > OUT.tsv
Run the app's completion-claim check (claimsAction) over every distinct reply in eval logs
and print "none action task<TAB>reply" (1 = flagged when the turn asked for nothing, for an action,
or was a task request) sorted by reply. Run it before and after a change to claims.ts
and diff the two outputs to see exactly which replies the change starts or stops flagging.`;
if (process.argv.includes("--help") || process.argv.length < 3) {
  console.log(USAGE);
  process.exit(process.argv.includes("--help") ? 0 : 2);
}

const replies = new Set<string>();
for (const file of process.argv.slice(2))
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const reply = (JSON.parse(line) as { reply?: unknown }).reply;
    if (typeof reply === "string" && reply) replies.add(reply.replace(/\s+/g, " "));
  }
for (const reply of [...replies].sort())
  console.log(
    `${(["none", "action", "task"] as const).map((ask) => (claimsAction(reply, ask) ? 1 : 0)).join(" ")}\t${reply}`,
  );
