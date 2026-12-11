// Harness variants for ablation: tool set (v1 = Phase 1, v2 = current) x extra prompt rules.
// v1 tools and prompt come from prompt.json (exported from the Phase 1 app), so variant
// "t1-p1" is exactly what Phase 1 sent.
import { readFileSync } from "node:fs";
import {
  type ToolDefinition,
  toolDefinitions,
} from "../../../app/src/tools/definitions.ts";
import { SYSTEM_PROMPT } from "../../../app/src/services/llm.ts";

const phase1 = JSON.parse(
  readFileSync(new URL("../prompt.json", import.meta.url), "utf8"),
) as {
  system: string;
  tools: { function: ToolDefinition }[];
};

/**
 * Two generic rules tried together with the v2 tools. Dropped from SYSTEM_PROMPT after the dev
 * ablation showed no gain (LFM3 +1/-2 cases, LFM2.5 +0/-1); kept here so the comparison reruns.
 */
const GENERIC_RULES = [
  "- あいさつ、お礼、雑談にはツールを使わずに答える",
  "- できない依頼（ツールにない操作）は、ツールを使わずにできないと伝える",
];

const withoutRules = (p: string) =>
  p
    .split("\n")
    .filter((l) => !GENERIC_RULES.includes(l))
    .join("\n");

/** Insert the rules before the last rule line (the weather one), as in SYSTEM_PROMPT. */
const withRules = (p: string) => {
  const lines = p.split("\n");
  const at = lines.findLastIndex((l) => l.startsWith("- "));
  lines.splice(at, 0, ...GENERIC_RULES);
  return lines.join("\n");
};

export interface Variant {
  system: string;
  tools: ToolDefinition[];
}

const v1Tools = phase1.tools.map((t) => t.function);

export const VARIANTS: Record<string, Variant> = {
  "t1-p1": { system: phase1.system, tools: v1Tools },
  "t1-p1rules": { system: withRules(phase1.system), tools: v1Tools },
  "t2-p2norules": { system: withoutRules(SYSTEM_PROMPT), tools: toolDefinitions },
  "t2-p2": { system: withRules(SYSTEM_PROMPT), tools: toolDefinitions },
};
