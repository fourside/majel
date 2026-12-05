import { test } from "node:test";
import assert from "node:assert/strict";
import { executeTool, toolDefinitions } from "./definitions.ts";

// ── toolDefinitions structure ──

test("toolDefinitions > all tools have type, name, and description", () => {
  for (const tool of toolDefinitions) {
    assert.deepStrictEqual(tool.type, "function");
    assert.deepStrictEqual(typeof tool.function.name, "string");
    assert.deepStrictEqual(typeof tool.function.description, "string");
  }
});

test("toolDefinitions > contains all expected tool names", () => {
  // Arrange
  const names = toolDefinitions.map((t) => t.function.name);
  const expected = [
    "get_weather",
    "get_current_time",
    "get_environment",
    "set_display_brightness",
    "set_display_power",
  ];

  // Assert
  for (const name of expected) {
    assert.deepStrictEqual(names.includes(name), true, `Missing tool: ${name}`);
  }
});

// ── executeTool ──

test("executeTool > unknown tool returns error", async () => {
  // Act
  const result = await executeTool("nonexistent_tool", {});

  // Assert
  const parsed = JSON.parse(result);
  assert.deepStrictEqual(parsed.error, "Unknown tool: nonexistent_tool");
});

test("executeTool > get_current_time returns datetime string", async () => {
  // Act
  const result = await executeTool("get_current_time", {});

  // Assert
  const parsed = JSON.parse(result);
  assert.deepStrictEqual(typeof parsed.datetime, "string");
});

test("executeTool > set_display_brightness returns ok", async () => {
  // Act
  const result = await executeTool("set_display_brightness", { value: 50 });

  // Assert
  assert.deepStrictEqual(JSON.parse(result), { ok: true, brightness: 50 });
});

test("executeTool > set_display_power returns ok", async () => {
  // Act
  const result = await executeTool("set_display_power", { on: false });

  // Assert
  assert.deepStrictEqual(JSON.parse(result), { ok: true, power: false });
});

test("executeTool > get_environment returns error when no sensor data", async () => {
  // Act (no sensor data has been polled)
  const result = await executeTool("get_environment", {});

  // Assert
  const parsed = JSON.parse(result);
  assert.deepStrictEqual(
    parsed.error,
    "環境センサーのデータが取得できませんでした。",
  );
});
