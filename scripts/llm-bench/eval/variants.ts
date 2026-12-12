// Harness variants for ablation: tool set (v1 = Phase 1, v2 = phase 3, v3 = current) x extra prompt rules.
// v1 tools and prompt come from prompt.json (exported from the Phase 1 app), so variant
// "t1-p1" is exactly what Phase 1 sent.
import { readFileSync } from "node:fs";
import {
  type ToolDefinition,
  toolDefinitions,
  toolsFor,
} from "../../../app/src/tools/definitions.ts";
import { SYSTEM_PROMPT, systemPromptFor } from "../../../app/src/services/llm.ts";

const phase1 = JSON.parse(readFileSync(new URL("../prompt.json", import.meta.url), "utf8")) as {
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
  /** the capability set chat() enforces (ChatOptions.tools); absent = the app default (all tools) */
  capabilities?: ToolDefinition[];
}

const v1Tools = phase1.tools.map((t) => t.function);

/** v3 tools and prompt as evaluated in phase 4, frozen in t3.json (snapshot-t3.ts) */
const phase4 = JSON.parse(readFileSync(new URL("t3.json", import.meta.url), "utf8")) as {
  system: string;
  tools: ToolDefinition[];
};

/** v2 tools and prompt as evaluated in phase 3, frozen in t2.json (snapshot-t2.ts) */
const phase3 = JSON.parse(readFileSync(new URL("t2.json", import.meta.url), "utf8")) as {
  system: string;
  tools: ToolDefinition[];
};

export const VARIANTS: Record<string, Variant> = {
  "t1-p1": { system: phase1.system, tools: v1Tools },
  "t1-p1rules": { system: withRules(phase1.system), tools: v1Tools },
  "t2-p2norules": { system: withoutRules(phase3.system), tools: phase3.tools },
  "t2-p2": { system: withRules(phase3.system), tools: phase3.tools },
  /** phase 4 tool contract (relative brightness, explicit resume, timer replacement wording), frozen in t3.json */
  t3: { system: phase4.system, tools: phase4.tools },
  /** phase 5: the assistant's capabilities only (no display tool) */
  t5: { system: SYSTEM_PROMPT, tools: toolDefinitions },
  /** phase 6: ASSISTANT_MODE=read-only (time, room environment, weather), enforced by chat() too */
  t6ro: {
    system: systemPromptFor(toolsFor("read-only")),
    tools: toolsFor("read-only"),
    capabilities: toolsFor("read-only"),
  },
};
