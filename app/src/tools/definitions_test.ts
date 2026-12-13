import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  type ToolDefinition,
  toolDefinitions,
  validateArgs,
} from "./definitions.ts";
import { executeTool } from "./executor.ts";
import { isDisplayOn } from "../services/display.ts";

test("toolDefinitions > all tools have name, description, and an object schema", () => {
  for (const tool of toolDefinitions) {
    assert.deepStrictEqual(typeof tool.name, "string");
    assert.deepStrictEqual(typeof tool.description, "string");
    assert.deepStrictEqual(tool.parameters.type, "object");
  }
});

test("toolDefinitions > exactly the allowed capabilities, and nothing about the display", () => {
  assert.deepStrictEqual(toolDefinitions.map((t) => t.name).sort(), [
    "cancel_timer",
    "get_current_time",
    "get_environment",
    "get_weather",
    "pause_audio",
    "resume_audio",
    "set_timer",
    "stop_audio",
  ]);
  assert.equal(
    toolDefinitions.some((t) => t.domain === "display"),
    false,
  );
});

test("executeTool > display tools of earlier phases are unknown, not retryable", async () => {
  for (const name of [
    "set_display",
    "set_display_power",
    "set_display_brightness",
  ]) {
    assert.deepStrictEqual(await executeTool(name, { power: false }), {
      kind: "unknown",
      tool: name,
    });
  }
});

test("executeTool > no tool call of any name or arguments turns the screen off", async () => {
  const names = [
    ...toolDefinitions.map((t) => t.name),
    "set_display",
    "set_display_power",
    "set_display_brightness",
    "display_off",
  ];
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(fc.constantFrom(...names), fc.string()),
      fc.dictionary(
        fc.constantFrom(
          "power",
          "on",
          "brightness",
          "value",
          "duration",
          "label",
          "shell",
        ),
        fc.oneof(
          fc.boolean(),
          fc.integer(),
          fc.constant("0"),
          fc.constant(false),
        ),
      ),
      async (name, args) => {
        await executeTool(name, args);
        return isDisplayOn();
      },
    ),
    { numRuns: 200 },
  );
  await executeTool("cancel_timer", {});
});

test("executeTool > an unknown tool is refused without running anything", async () => {
  assert.deepStrictEqual(await executeTool("nonexistent_tool", {}), {
    kind: "unknown",
    tool: "nonexistent_tool",
  });
});

test("executeTool > stopping with nothing playing is done but changes nothing", async () => {
  assert.deepStrictEqual(await executeTool("stop_audio", {}), {
    kind: "done",
    changed: false,
    spoken: "現在、何も再生していません。",
  });
});

test("executeTool > get_current_time reads a datetime string", async () => {
  const receipt = await executeTool("get_current_time", {});

  assert.ok(receipt.kind === "read" && receipt.tool === "get_current_time");
  assert.deepStrictEqual(typeof receipt.data.datetime, "string");
});

test("executeTool > set_timer converts the spoken duration in app code", async () => {
  try {
    const result = await executeTool("set_timer", {
      duration: "1時間半",
      label: "パスタ",
    });

    assert.deepStrictEqual(result, {
      kind: "done",
      changed: true,
      spoken: "パスタのタイマーを1時間30分にセットしました。",
    });
  } finally {
    await executeTool("cancel_timer", {});
  }
});

test("executeTool > set_timer replaces a running timer", async () => {
  try {
    await executeTool("set_timer", { duration: "5分" });

    const result = await executeTool("set_timer", { duration: "10分" });

    assert.deepStrictEqual(result, {
      kind: "done",
      changed: true,
      spoken: "タイマーを10分に変更しました。",
    });
  } finally {
    await executeTool("cancel_timer", {});
  }
});

test("executeTool > set_timer asks back when the duration is not understood", async () => {
  const result = await executeTool("set_timer", { duration: "いちじかん" });

  assert.ok(result.kind === "invalid");
  assert.match(result.hint, /聞き返して/);
});

test("executeTool > get_environment returns error when no sensor data has been polled", async () => {
  assert.deepStrictEqual(await executeTool("get_environment", {}), {
    kind: "failed",
    reason: "環境センサーのデータが取得できませんでした。",
  });
});

test("executeTool > invalid arguments are rejected before running the tool", async () => {
  assert.deepStrictEqual(await executeTool("set_timer", { duration: 5 }), {
    kind: "invalid",
    hint: "duration は string で指定してください。",
  });
});

const timer = toolDefinitions.find((t) => t.name === "set_timer")!;
const rangeAndEnumProbe: ToolDefinition = {
  name: "probe",
  description: "test only",
  parameters: {
    type: "object",
    properties: {
      level: { type: "number", description: "", minimum: 0, maximum: 100 },
      mode: { type: "string", description: "", enum: ["a", "b"] },
    },
    required: [],
  },
};

test("validateArgs > rejects non-object arguments", () => {
  assert.deepStrictEqual(validateArgs(timer, "duration=5分").ok, false);
  assert.deepStrictEqual(validateArgs(timer, ["5分"]).ok, false);
  assert.deepStrictEqual(validateArgs(timer, null).ok, false);
});

test("validateArgs > rejects out-of-range numbers and values outside the enum", () => {
  assert.deepStrictEqual(validateArgs(rangeAndEnumProbe, { level: 150 }), {
    ok: false,
    error: "level は 0〜100 で指定してください。",
  });
  assert.deepStrictEqual(validateArgs(rangeAndEnumProbe, { mode: "c" }), {
    ok: false,
    error: "mode は a か b で指定してください。",
  });
});

test("validateArgs > requires required arguments", () => {
  assert.deepStrictEqual(validateArgs(timer, { label: "卵" }), {
    ok: false,
    error: "duration を指定してください。",
  });
});

test("validateArgs > rejects arguments that are not in the schema", () => {
  assert.deepStrictEqual(
    validateArgs(timer, { duration: "5分", power: false }),
    {
      ok: false,
      error: "power という引数はありません。",
    },
  );
});
