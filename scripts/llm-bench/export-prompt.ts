import { SYSTEM_PROMPT } from "../../app/src/services/llm.ts";
import { toolDefinitions } from "../../app/src/tools/definitions.ts";

const USAGE = `usage (from app/): node ../scripts/llm-bench/export-prompt.ts > ../scripts/llm-bench/prompt.json
Dump the app's real system prompt and tool schemas as an OpenAI-style request base for probe.py.`;
if (process.argv.includes("--help")) {
  console.log(USAGE);
  process.exit(0);
}

const tools = toolDefinitions.map((t) => ({
  type: "function",
  function: { name: t.name, description: t.description, parameters: t.parameters },
}));
process.stdout.write(JSON.stringify({ system: SYSTEM_PROMPT, tools }, null, 2) + "\n");
process.exit(0);
