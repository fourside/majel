// Dump the app's real system prompt + tool schemas as an OpenAI-style request base,
// so the local-LLM probe uses exactly what production sends to Gemini.
// Usage (from app/): node ../scripts/llm-bench/export-prompt.ts > ../scripts/llm-bench/prompt.json
import { SYSTEM_PROMPT } from "../../app/src/services/llm.ts";
import { toolDefinitions } from "../../app/src/tools/definitions.ts";

const tools = toolDefinitions.map((t) => ({
  type: "function",
  function: { name: t.name, description: t.description, parameters: t.parameters },
}));
process.stdout.write(JSON.stringify({ system: SYSTEM_PROMPT, tools }, null, 2) + "\n");
process.exit(0);
