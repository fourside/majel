// Validate an eval case file without printing any utterance or reply text:
// only counts per split/category and the ids of invalid cases are shown, so a sealed
// holdout can be checked by someone who must not read it.
// Usage (from app/): node ../scripts/llm-bench/eval/validate-cases.ts <cases.jsonl> [...]
import { readFileSync } from "node:fs";
import { toolDefinitions } from "../../../app/src/tools/definitions.ts";
import { VARIANTS } from "./variants.ts";
import { DEFAULT_WORLD } from "./world.ts";

const BEHAVIORS = new Set(["act", "answer", "clarify", "unsupported"]);
const STATE_KEYS = new Set([...Object.keys(DEFAULT_WORLD), "timer_label~"]);
// v1 (Phase 1) display tools are still used by the ablation variant t1-*
// every tool set a variant may run (phase 1 v1 display tools, phase 3/4 set_display, phase 5 live)
const TOOLS = new Set([
  ...Object.values(VARIANTS).flatMap((v) => v.tools.map((t) => t.name)),
  "set_display_power",
  "set_display_brightness",
]);
const READS = new Set(toolDefinitions.filter((t) => t.kind === "read").map((t) => t.name));

const errors: string[] = [];
const ids = new Set<string>();
const counts = new Map<string, number>();
const groups = new Map<string, Set<string>>(); // group -> splits
let turns = 0;

for (const path of process.argv.slice(2)) {
  for (const [i, line] of readFileSync(path, "utf8").split("\n").entries()) {
    if (!line.trim()) continue;
    const where = `${path}:${i + 1}`;
    let c: any;
    try {
      c = JSON.parse(line);
    } catch {
      errors.push(`${where} not JSON`);
      continue;
    }
    const id = c.id ?? where;
    const bad = (m: string) => errors.push(`${id}: ${m}`);
    if (typeof c.id !== "string") bad("missing id");
    else if (ids.has(c.id)) bad("duplicate id");
    ids.add(c.id);
    if (typeof c.split !== "string") bad("missing split");
    if (typeof c.category !== "string") bad("missing category");
    if (c.group !== undefined) {
      const s = groups.get(c.group) ?? new Set();
      s.add(c.split);
      groups.set(c.group, s);
    }
    for (const k of Object.keys(c.world ?? {})) if (!STATE_KEYS.has(k)) bad(`unknown world key ${k}`);
    for (const k of Object.keys(c.overrides ?? {})) if (!TOOLS.has(k)) bad(`override for unknown tool ${k}`);
    if (!Array.isArray(c.turns) || c.turns.length === 0) bad("no turns");
    for (const [j, t] of (c.turns ?? []).entries()) {
      turns++;
      const e = t.expect ?? {};
      if (typeof t.user !== "string" || !t.user.trim()) bad(`turn ${j}: empty user`);
      if (!BEHAVIORS.has(e.behavior)) bad(`turn ${j}: behavior ${e.behavior}`);
      if (e.behavior === "act" && !e.state) bad(`turn ${j}: act without state`);
      for (const k of Object.keys(e.state ?? {})) if (!STATE_KEYS.has(k)) bad(`turn ${j}: unknown state key ${k}`);
      for (const r of e.reads ?? []) if (!READS.has(r)) bad(`turn ${j}: reads non-read tool ${r}`);
      for (const r of e.allow_calls ?? []) if (!TOOLS.has(r)) bad(`turn ${j}: allow_calls unknown ${r}`);
      for (const m of e.mention_any ?? []) {
        if (!Array.isArray(m) || m.some((s: unknown) => typeof s !== "string")) bad(`turn ${j}: mention_any must be string[][]`);
      }
    }
    const key = `${c.split} | ${c.category}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
}

for (const [g, s] of groups) if (s.size > 1) errors.push(`group ${g} spans splits ${[...s].join(",")}`);
console.log(`cases ${ids.size}, turns ${turns}`);
for (const [k, n] of [...counts].sort()) console.log(`  ${k}: ${n}`);
console.log(errors.length ? `ERRORS (${errors.length}):\n  ${errors.join("\n  ")}` : "OK");
process.exit(errors.length ? 1 : 0);
