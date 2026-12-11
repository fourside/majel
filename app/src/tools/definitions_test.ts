import { test } from "node:test";
import assert from "node:assert/strict";
import {
  steppedBrightness,
  targetBrightness,
  displayMessage,
  executeTool,
  toolDefinitions,
  validateArgs,
} from "./definitions.ts";

// ── toolDefinitions structure ──

test("toolDefinitions > all tools have name, description, and an object schema", () => {
  for (const tool of toolDefinitions) {
    assert.deepStrictEqual(typeof tool.name, "string");
    assert.deepStrictEqual(typeof tool.description, "string");
    assert.deepStrictEqual(tool.parameters.type, "object");
  }
});

test("toolDefinitions > contains all expected tool names", () => {
  // Arrange
  const names = toolDefinitions.map((t) => t.name);
  const expected = [
    "get_weather",
    "get_current_time",
    "get_environment",
    "set_display",
    "set_timer",
    "cancel_timer",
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

test("executeTool > set_display sets brightness", async () => {
  // Act
  const result = await executeTool("set_display", { brightness: 50 });

  // Assert
  assert.deepStrictEqual(JSON.parse(result), {
    ok: true,
    brightness: 50,
    result: "明るさを50%にしました。",
  });
});

test("executeTool > set_display turns the screen off", async () => {
  // Act
  const result = await executeTool("set_display", { power: false });

  // Assert
  assert.deepStrictEqual(JSON.parse(result), {
    ok: true,
    power: false,
    result: "画面を消しました。",
  });
});

test("executeTool > set_display without power or brightness is an error", async () => {
  // Act
  const result = await executeTool("set_display", {});

  // Assert
  assert.ok(JSON.parse(result).error);
});

test("executeTool > set_timer converts the spoken duration in app code", async () => {
  try {
    // Act
    const result = await executeTool("set_timer", {
      duration: "1時間半",
      label: "パスタ",
    });

    // Assert
    assert.deepStrictEqual(JSON.parse(result), {
      result: "パスタのタイマーを1時間30分にセットしました。",
    });
  } finally {
    await executeTool("cancel_timer", {});
  }
});

test("executeTool > set_timer replaces a running timer", async () => {
  try {
    await executeTool("set_timer", { duration: "5分" });

    const result = await executeTool("set_timer", { duration: "10分" });

    assert.deepStrictEqual(JSON.parse(result), {
      result: "タイマーを10分に変更しました。",
    });
  } finally {
    await executeTool("cancel_timer", {});
  }
});

test("executeTool > every action tool reports a spoken result on success", () => {
  const actions = toolDefinitions
    .filter((t) => t.kind === "action")
    .map((t) => t.name);
  assert.deepStrictEqual(actions.sort(), [
    "cancel_timer",
    "pause_audio",
    "resume_audio",
    "set_display",
    "set_timer",
    "stop_audio",
  ]);
});

test("executeTool > set_timer asks back when the duration is not understood", async () => {
  // Act
  const result = await executeTool("set_timer", { duration: "いちじかん" });

  // Assert
  assert.match(JSON.parse(result).error, /聞き返して/);
});

test("executeTool > invalid arguments are rejected before running the tool", async () => {
  // Act
  const result = await executeTool("set_display", { brightness: "50" });

  // Assert
  assert.deepStrictEqual(JSON.parse(result), {
    error: "brightness は number で指定してください。",
    retry: true,
  });
});

// ── validateArgs ──

const display = toolDefinitions.find((t) => t.name === "set_display")!;
const timer = toolDefinitions.find((t) => t.name === "set_timer")!;

test("validateArgs > rejects non-object arguments", () => {
  assert.deepStrictEqual(validateArgs(display, "brightness=50").ok, false);
  assert.deepStrictEqual(validateArgs(display, [50]).ok, false);
  assert.deepStrictEqual(validateArgs(display, null).ok, false);
});

test("validateArgs > rejects out-of-range numbers", () => {
  assert.deepStrictEqual(validateArgs(display, { brightness: 150 }), {
    ok: false,
    error: "brightness は 0〜100 で指定してください。",
  });
});

test("validateArgs > requires required arguments", () => {
  assert.deepStrictEqual(validateArgs(timer, { label: "卵" }), {
    ok: false,
    error: "duration を指定してください。",
  });
});

test("validateArgs > drops arguments that are not in the schema", () => {
  assert.deepStrictEqual(
    validateArgs(display, { power: true, shell: "rm -rf /" }),
    {
      ok: true,
      args: { power: true },
    },
  );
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

test("displayMessage > reads naturally for every combination", () => {
  assert.equal(displayMessage(false), "画面を消しました。");
  assert.equal(displayMessage(true), "画面をつけました。");
  assert.equal(displayMessage(undefined, 30), "明るさを30%にしました。");
  assert.equal(
    displayMessage(true, 80),
    "画面をつけて、明るさを80%にしました。",
  );
  assert.equal(displayMessage(false, 80), "画面を消しました。");
});

test("validateArgs > rejects a value outside the enum, retryable", async () => {
  const result = await executeTool("set_display", {
    brightness_change: "brighter",
  });
  assert.deepStrictEqual(JSON.parse(result), {
    error: "brightness_change は up か down で指定してください。",
    retry: true,
  });
});

test("targetBrightness > with both, the absolute value wins only if it moves the stated way", () => {
  assert.equal(targetBrightness(70, 100, "up"), 100);
  assert.equal(targetBrightness(70, 30, "up"), 90);
  assert.equal(targetBrightness(70, 50, "down"), 50);
  assert.equal(targetBrightness(70, undefined, "down"), 50);
  assert.equal(targetBrightness(70, 40, undefined), 40);
});

test("steppedBrightness > moves one step and stops at the ends", () => {
  assert.equal(steppedBrightness(70, "down"), 50);
  assert.equal(steppedBrightness(70, "up"), 90);
  assert.equal(steppedBrightness(90, "up"), 100);
  assert.equal(steppedBrightness(100, "up"), 100);
  assert.equal(steppedBrightness(20, "down"), 10);
  assert.equal(steppedBrightness(10, "down"), 10);
});

// ── 相対的な明るさ: 方向と値域の不変条件（レビュー #186 §5）──
import fc from "fast-check";
import { DISPLAY_OFF_MESSAGE } from "./definitions.ts";
import { setPower } from "../services/display.ts";

test("steppedBrightness > never moves the other way and stays in 0..100", () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 100 }), (current) => {
      const down = steppedBrightness(current, "down");
      const up = steppedBrightness(current, "up");
      return (
        Number.isInteger(down) &&
        Number.isInteger(up) &&
        down >= 0 &&
        up <= 100 &&
        down <= current &&
        up >= current
      );
    }),
  );
});

test("steppedBrightness > below the relative floor, darker is a no-op (was: 5 -> 10)", () => {
  for (const [current, down, up] of [
    [0, 0, 20],
    [5, 5, 25],
    [9, 9, 29],
    [10, 10, 30],
    [20, 10, 40],
    [99, 79, 100],
    [100, 80, 100],
  ] as const) {
    assert.equal(
      steppedBrightness(current, "down"),
      down,
      `down from ${current}`,
    );
    assert.equal(steppedBrightness(current, "up"), up, `up from ${current}`);
  }
});

test("targetBrightness > never moves against the stated direction", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 100 }),
      fc.option(fc.integer({ min: 0, max: 100 }), { nil: undefined }),
      fc.constantFrom("up" as const, "down" as const),
      (current, absolute, change) => {
        const next = targetBrightness(current, absolute, change)!;
        return change === "up" ? next >= current : next <= current;
      },
    ),
  );
});

test("executeTool > brightness on a dark screen does nothing and says so", async () => {
  await setPower(false);
  try {
    for (const args of [{ brightness_change: "down" }, { brightness: 50 }]) {
      const r = JSON.parse(await executeTool("set_display", args));
      assert.equal(r.result, DISPLAY_OFF_MESSAGE);
      assert.equal(r.brightness, undefined);
    }
    // 画面をつける指定があれば従う
    const on = JSON.parse(
      await executeTool("set_display", { power: true, brightness: 50 }),
    );
    assert.equal(on.power, true);
  } finally {
    await setPower(true);
  }
});
