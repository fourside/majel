import { test } from "node:test";
import assert from "node:assert/strict";
import {
  _conversationHistory,
  _trimHistory,
  chat,
  clearHistory,
  type LlmSession,
  type ModelReply,
  type SessionRequest,
  type ToolCall,
} from "./llm.ts";

// ── trimHistory ──

test("trimHistory > does nothing when under max", () => {
  // Arrange
  const arr = [1, 2, 3];

  // Act
  _trimHistory(arr, 5);

  // Assert
  assert.deepStrictEqual(arr.length, 3);
  assert.deepStrictEqual(arr, [1, 2, 3]);
});

test("trimHistory > does nothing at exactly max", () => {
  // Arrange
  const arr = Array.from({ length: 20 }, (_, i) => i);

  // Act
  _trimHistory(arr, 20);

  // Assert
  assert.deepStrictEqual(arr.length, 20);
  assert.deepStrictEqual(arr[0], 0);
});

test("trimHistory > trims oldest when over max", () => {
  // Arrange
  const arr = Array.from({ length: 25 }, (_, i) => i);

  // Act
  _trimHistory(arr, 20);

  // Assert
  assert.deepStrictEqual(arr.length, 20);
  assert.deepStrictEqual(arr[0], 5);
  assert.deepStrictEqual(arr[19], 24);
});

test("trimHistory > trims to max when just one over", () => {
  // Arrange
  const arr = Array.from({ length: 21 }, (_, i) => i);

  // Act
  _trimHistory(arr, 20);

  // Assert
  assert.deepStrictEqual(arr.length, 20);
  assert.deepStrictEqual(arr[0], 1);
});

// ── clearHistory ──

test("clearHistory > empties conversation history", () => {
  // Arrange
  _conversationHistory.push({ role: "user", text: "test1" });
  _conversationHistory.push({ role: "assistant", text: "test2" });

  // Act
  clearHistory();

  // Assert
  assert.deepStrictEqual(_conversationHistory.length, 0);
});

test("clearHistory > is idempotent on empty history", () => {
  // Arrange — ensure empty
  clearHistory();

  // Act
  clearHistory();

  // Assert
  assert.deepStrictEqual(_conversationHistory.length, 0);
});

// ── chat ──

/** 決まった応答を順に返す偽の接続先。受け取ったものを記録する */
function fakeProvider(replies: ModelReply[]) {
  const seen = {
    requests: [] as SessionRequest[],
    toolResults: [] as { call: ToolCall; result: string }[][],
  };
  const start = (req: SessionRequest): LlmSession => {
    seen.requests.push(req);
    let i = 0;
    return {
      next: async () => replies[Math.min(i++, replies.length - 1)]!,
      addToolResults: (r) => void seen.toolResults.push(r),
    };
  };
  return { start, seen };
}

const noTools = async () => {
  throw new Error("tool should not run");
};

test("chat > returns the model's text and keeps it in history", async () => {
  clearHistory();
  const { start, seen } = fakeProvider([
    { text: "おはようございます。", calls: [] },
  ]);

  const reply = await chat("おはよう", noTools, start);

  assert.equal(reply, "おはようございます。");
  assert.deepEqual(seen.requests[0]!.history, [
    { role: "user", text: "おはよう" },
  ]);
  assert.deepEqual(_conversationHistory, [
    { role: "user", text: "おはよう" },
    { role: "assistant", text: "おはようございます。" },
  ]);
});

test("chat > runs tool calls and sends the results back to the model", async () => {
  clearHistory();
  const call = { id: "c1", name: "set_timer", args: { duration: "3分" } };
  const { start, seen } = fakeProvider([
    { text: "", calls: [call] },
    { text: "3分のタイマーをセットしました。", calls: [] },
  ]);
  const ran: [string, unknown][] = [];

  const reply = await chat(
    "3分のタイマー",
    async (name, args) => {
      ran.push([name, args]);
      return '{"result":"ok"}';
    },
    start,
  );

  assert.equal(reply, "3分のタイマーをセットしました。");
  assert.deepEqual(ran, [["set_timer", { duration: "3分" }]]);
  assert.deepEqual(seen.toolResults, [[{ call, result: '{"result":"ok"}' }]]);
  // 履歴にはツールの途中経過を残さない
  assert.deepEqual(
    _conversationHistory.map((t) => t.role),
    ["user", "assistant"],
  );
});

test("chat > keeps only the head of long tool results in history", async () => {
  clearHistory();
  const { start } = fakeProvider([
    { text: "", calls: [{ name: "get_weather", args: {} }] },
    { text: "晴れです。", calls: [] },
  ]);

  await chat("天気は？", async () => "x".repeat(1000), start);

  const last = _conversationHistory.at(-1)!;
  assert.equal(
    last.role === "assistant" && last.tools?.[0]?.result.length,
    300,
  );
});

test("chat > gives up with a fallback after too many tool rounds", async () => {
  clearHistory();
  const loop = { text: "", calls: [{ name: "get_current_time", args: {} }] };
  const { start, seen } = fakeProvider([loop]);

  const reply = await chat("今何時", async () => "{}", start);

  assert.match(reply, /複雑すぎる/);
  assert.equal(seen.toolResults.length, 5);
});

test("chat > sends earlier turns as history", async () => {
  clearHistory();
  const { start, seen } = fakeProvider([{ text: "はい。", calls: [] }]);
  await chat("一つ目", noTools, start);
  await chat("二つ目", noTools, start);

  assert.deepEqual(seen.requests[1]!.history, [
    { role: "user", text: "一つ目" },
    { role: "assistant", text: "はい。" },
    { role: "user", text: "二つ目" },
  ]);
  clearHistory();
});
