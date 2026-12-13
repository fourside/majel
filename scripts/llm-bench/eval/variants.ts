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

const GENERIC_RULES = [
  "- あいさつ、お礼、雑談にはツールを使わずに答える",
  "- できない依頼（ツールにない操作）は、ツールを使わずにできないと伝える",
];

const withoutRules = (p: string) =>
  p
    .split("\n")
    .filter((l) => !GENERIC_RULES.includes(l))
    .join("\n");

const withRules = (p: string) => {
  const lines = p.split("\n");
  const at = lines.findLastIndex((l) => l.startsWith("- "));
  lines.splice(at, 0, ...GENERIC_RULES);
  return lines.join("\n");
};

export interface Variant {
  system: string;
  tools: ToolDefinition[];
  capabilities?: ToolDefinition[];
}

const v1Tools = phase1.tools.map((t) => t.function);

const phase4 = JSON.parse(readFileSync(new URL("t3.json", import.meta.url), "utf8")) as {
  system: string;
  tools: ToolDefinition[];
};

const phase3 = JSON.parse(readFileSync(new URL("t2.json", import.meta.url), "utf8")) as {
  system: string;
  tools: ToolDefinition[];
};

export const VARIANTS: Record<string, Variant> = {
  "t1-p1": { system: phase1.system, tools: v1Tools },
  "t1-p1rules": { system: withRules(phase1.system), tools: v1Tools },
  "t2-p2norules": { system: withoutRules(phase3.system), tools: phase3.tools },
  "t2-p2": { system: withRules(phase3.system), tools: phase3.tools },
  t3: { system: phase4.system, tools: phase4.tools },
  t5: { system: SYSTEM_PROMPT, tools: toolDefinitions },
  t6ro: {
    system: systemPromptFor(toolsFor("read-only")),
    tools: toolsFor("read-only"),
    capabilities: toolsFor("read-only"),
  },
};
