// Re-judge stored eval turns with the current judge, without new inference.
// Each case is replayed through the fake home (it is deterministic), so per-call effects are
// rebuilt even for rows recorded before effects were logged. Turns whose utterance no longer
// matches the case files are dropped, so changed cases must be re-run.
// Usage (from app/): node ../scripts/llm-bench/eval/rejudge.ts <eval.jsonl> > <out.jsonl>
import { existsSync, readFileSync } from "node:fs";
import { judgeTurn } from "./judge.ts";
import { createWorld } from "./world.ts";
import { VARIANTS } from "./variants.ts";

// CASE_SET=v5 judges against the phase 5 expectations (v5/), keeping the original files untouched
const caseDir = process.env.CASE_SET ? `${process.env.CASE_SET}/` : "";
const caseFiles = [
  "cases.jsonl",
  "holdout-p3.jsonl",
  "holdout-p4.jsonl",
  "holdout-p5.jsonl",
  "holdout-p6.jsonl",
  "holdout-p7.jsonl",
]
  .map((f) => new URL(caseDir + f, import.meta.url))
  .filter((u) => existsSync(u));
const cases = new Map(
  caseFiles
    .flatMap((u) => readFileSync(u, "utf8").split("\n").filter(Boolean))
    .map((l) => JSON.parse(l))
    .map((c) => [c.id, c]),
);

const rows = readFileSync(process.argv[2]!, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l));

// one replay per (run, case): rows of a case are consecutive turns of one conversation
const runs = new Map<string, any[]>();
for (const r of rows) {
  const key = `${r.model_id}|${r.variant}|${r.tag ?? ""}|${r.case_id}`;
  runs.set(key, [...(runs.get(key) ?? []), r]);
}

for (const turns of runs.values()) {
  const c = cases.get(turns[0].case_id);
  if (!c) continue;
  const world = createWorld(VARIANTS[turns[0].variant]!.tools, c.world ?? {}, c.overrides);
  for (const r of turns.sort((a, b) => a.turn - b.turn)) {
    const turn = c.turns[r.turn];
    if (!turn || turn.user !== r.user) break;
    const before = { ...world.state };
    const from = world.executed.length;
    for (const e of r.executed) await world.runTool(e.name, e.args);
    const executed = world.executed.slice(from);
    // the fake home's semantics changed since this row was recorded (e.g. set_timer now
    // replaces a running timer): keep the verdict made under the old semantics
    if (JSON.stringify(world.state) !== JSON.stringify(r.after)) {
      process.stdout.write(JSON.stringify({ ...r, split: c.split, replay_mismatch: true }) + "\n");
      break;
    }
    if (r.why.some((w: string) => w.startsWith("error"))) {
      process.stdout.write(
        JSON.stringify({ ...r, executed, before, after: { ...world.state } }) + "\n",
      );
      continue;
    }
    const v = judgeTurn(turn.expect, before, { ...world.state }, executed, r.reply, {
      gateDenied: (r.gate ?? []).filter((g: { allow: boolean }) => !g.allow).length,
    });
    process.stdout.write(
      JSON.stringify({ ...r, split: c.split, executed, before, after: { ...world.state }, ...v }) +
        "\n",
    );
  }
}
