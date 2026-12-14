const USAGE = `usage (from app/, with a tunnel to the Pi's llama-server):
  LLM_PROVIDER=local LOCAL_LLM_URL=http://127.0.0.1:18081 node ../scripts/llm-bench/e2e.ts
Run a scripted multi-turn conversation through the app's real chat() and tool execution and
print each reply with its latency.`;
if (process.argv.includes("--help")) {
  console.log(USAGE);
  process.exit(0);
}
const { chat, chatOptionsFor, providerFor } = await import("../../app/src/services/llm.ts");
const { parseConfig } = await import("../../app/src/config.ts");
const { NEW_CONVERSATION, record } = await import("../../app/src/services/conversation.ts");
const { capabilitiesFor } = await import("../../app/src/tools/executor.ts");
const { alarmTimer } = await import("../../app/src/services/timer.ts");
const { createWeather } = await import("../../app/src/services/weather.ts");
const config = parseConfig(process.env);
const provider = providerFor(config.llm);
const chatOptions = chatOptionsFor(config);
const timer = alarmTimer(() => {});
const capabilities = capabilitiesFor("full", {
  sensors: () => ({ reading: null, lightHistory: [] }),
  timer,
  weather: createWeather(),
});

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
  const turn = await chat(conversation, text, capabilities, provider, chatOptions());
  conversation = record(conversation, turn.kept);
  const reply = turn.reply;
  console.log(`E2E ${Math.round(performance.now() - t0)}ms 「${text}」→「${reply}」`);
}
timer.cancel();
process.exit(0);
