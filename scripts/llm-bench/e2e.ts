const USAGE = `usage (from app/, with a tunnel to the Pi's llama-server):
  LLM_PROVIDER=local LOCAL_LLM_URL=http://127.0.0.1:18081 node ../scripts/llm-bench/e2e.ts
Run a scripted multi-turn conversation through the app's real chat() and tool execution and
print each reply with its latency.`;
if (process.argv.includes("--help")) {
  console.log(USAGE);
  process.exit(0);
}
const { chat } = await import("../../app/src/services/llm.ts");
const { NEW_CONVERSATION, record } = await import("../../app/src/services/conversation.ts");
const { capabilitiesFor } = await import("../../app/src/tools/executor.ts");
const NO_ROOM = { sensors: () => ({ reading: null, lightHistory: [] }) };
const { cancelTimer } = await import("../../app/src/services/timer.ts");
const capabilities = capabilitiesFor("full", NO_ROOM);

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

let conversation = NEW_CONVERSATION;
for (const text of turns) {
  const t0 = performance.now();
  const turn = await chat(conversation, text, capabilities);
  conversation = record(conversation, turn.kept);
  const reply = turn.reply;
  console.log(`E2E ${Math.round(performance.now() - t0)}ms 「${text}」→「${reply}」`);
}
cancelTimer();
process.exit(0);
