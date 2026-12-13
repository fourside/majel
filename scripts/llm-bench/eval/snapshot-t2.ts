import { writeFileSync } from "node:fs";
import { toolDefinitions } from "../../../app/src/tools/definitions.ts";
import { SYSTEM_PROMPT } from "../../../app/src/services/llm.ts";

const USAGE = `usage (from app/): node ../scripts/llm-bench/eval/snapshot-t2.ts
Write the app's current tool set and prompt to t2.json so the t2 variants stay fixed while the app's
tools change. Run once, before changing the tools.`;
if (process.argv.includes("--help")) {
  console.log(USAGE);
  process.exit(0);
}

writeFileSync(
  new URL("t2.json", import.meta.url),
  JSON.stringify({ system: SYSTEM_PROMPT, tools: toolDefinitions }, null, 2) + "\n",
);
