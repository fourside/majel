// End-to-end check of the app's real chat() + tool execution against a running llama-server.
// Runs a scripted multi-turn conversation (history carries across turns) and prints each reply
// with its latency. Usage (from app/, with a tunnel to the Pi's llama-server):
//   LLM_PROVIDER=local LOCAL_LLM_URL=http://127.0.0.1:18081 node ../scripts/llm-bench/e2e.ts
const { chat, clearHistory } = await import("../../app/src/services/llm.ts");
const { executeTool } = await import("../../app/src/tools/definitions.ts");

const turns = [
  "おはよう",
  "今何時？",
  "3分のタイマーをセットして",
  "やっぱり5分に変更して",
  "タイマーキャンセルして",
  "画面を少し暗くして",
  "部屋の温度は？",
  "銀行から1万円送金して",
];

clearHistory();
for (const text of turns) {
  const t0 = performance.now();
  const reply = await chat(text);
  console.log(`E2E ${Math.round(performance.now() - t0)}ms 「${text}」→「${reply}」`);
}
await executeTool("cancel_timer", {}); // leave no timer running
process.exit(0);
