// Write the v2 tool set and prompt (phase 3 final, commit 65e16b3 semantics) to t3.json so the
// t3 variant stays fixed while the app's tools change. Run once, before changing the tools.
// Usage (from app/): node ../scripts/llm-bench/eval/snapshot-t2.ts
import { writeFileSync } from "node:fs";
import { toolDefinitions } from "../../../app/src/tools/definitions.ts";
import { SYSTEM_PROMPT } from "../../../app/src/services/llm.ts";

writeFileSync(
  new URL("t3.json", import.meta.url),
  JSON.stringify({ system: SYSTEM_PROMPT, tools: toolDefinitions }, null, 2) + "\n",
);
