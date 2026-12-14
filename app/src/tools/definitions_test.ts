import { test } from "node:test";
import assert from "node:assert/strict";
import { type ToolSpec, toolDefinitions, validateArgs } from "./definitions.ts";
import { capabilitiesFor } from "./executor.ts";
import { asCommand, parseCall, type Parsed } from "../services/command.ts";
import { admitWithoutGate } from "../services/gate.ts";
import { receiptValue, type Settled } from "./receipt.ts";
import {
  createSensorFeed,
  READING_MAX_AGE_MS,
  roomAt,
} from "../services/sensors.ts";
import { alarmTimer } from "../services/timer.ts";
import { createWeather } from "../services/weather.ts";

let roomFile = "";
const room = createSensorFeed({
  readText: async () => roomFile,
  pollIntervalMs: 30_000,
  onReport: () => {},
});
const LAST_READING_MS = Date.parse("2026-12-14T10:01:00+09:00");
let clock = 0;
const kitchenTimer = alarmTimer(() => {});
const full = capabilitiesFor("full", {
  room: () => roomAt(room.current(), clock),
  timer: kitchenTimer,
  weather: createWeather({ fetch: () => Promise.reject(new Error("offline")) }),
});

async function roomReads(
  file: object,
  at: number = LAST_READING_MS,
): Promise<string> {
  clock = at;
  roomFile = JSON.stringify(file);
  await room.poll();
  return JSON.stringify(
    receiptValue(
      await full.run(
        admitWithoutGate({ kind: "get_environment", fields: "default" }, full)!,
      ),
    ),
  );
}

async function propose(
  name: string,
  args: unknown,
): Promise<Settled | Parsed | ReturnType<typeof asCommand>> {
  const parsed = parseCall({ name, args }, full.tools);
  if (parsed.kind !== "proposal") return parsed;
  const command = asCommand(parsed.proposal);
  if (command.kind === "invalid") return command;
  const authorized = admitWithoutGate(command.command, full);
  assert.ok(authorized);
  return full.run(authorized);
}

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
    toolDefinitions.map((t): string => t.domain).includes("display"),
    false,
  );
});

test("parseCall > display tools of earlier phases and unknown names are not capabilities", () => {
  for (const name of [
    "set_display",
    "set_display_power",
    "set_display_brightness",
    "nonexistent_tool",
  ]) {
    assert.deepStrictEqual(
      parseCall({ name, args: { power: false } }, full.tools),
      { kind: "unavailable" },
    );
  }
});

test("executor > stopping with nothing playing is done but changes nothing", async () => {
  assert.deepStrictEqual(await propose("stop_audio", {}), {
    kind: "done",
    changed: false,
    spoken: "現在、何も再生していません。",
  });
});

test("executor > get_current_time reads a datetime string", async () => {
  const receipt = await propose("get_current_time", {});

  assert.ok(receipt.kind === "read" && receipt.of === "time");
  assert.deepStrictEqual(typeof receipt.data.datetime, "string");
});

test("executor > set_timer converts the spoken duration in app code", async () => {
  try {
    const result = await propose("set_timer", {
      duration: "1時間半",
      label: "パスタ",
    });

    assert.deepStrictEqual(result, {
      kind: "done",
      changed: true,
      spoken: "パスタのタイマーを1時間30分にセットしました。",
    });
  } finally {
    await propose("cancel_timer", {});
  }
});

test("executor > set_timer replaces a running timer", async () => {
  try {
    await propose("set_timer", { duration: "5分" });

    const result = await propose("set_timer", { duration: "10分" });

    assert.deepStrictEqual(result, {
      kind: "done",
      changed: true,
      spoken: "タイマーを10分に変更しました。",
    });
  } finally {
    await propose("cancel_timer", {});
  }
});

test("parseCall > a timer whose duration is not understood is refused with a hint to ask back", async () => {
  const result = await propose("set_timer", { duration: "いちじかん" });

  assert.ok(result.kind === "invalid");
  assert.match(result.hint, /聞き返して/);
});

test("executor > get_environment returns error when no sensor data has been polled", async () => {
  assert.deepStrictEqual(await propose("get_environment", {}), {
    kind: "failed",
    reason: "環境センサーのデータが取得できませんでした。",
  });
});

test("executor > a healthy room reading reaches the model byte for byte as the sensor file wrote it", async () => {
  assert.equal(
    await roomReads({
      temperature: 22.5,
      humidity: 48.1,
      pressure: 1013.25,
      light: 320.4,
      timestamp: "2026-12-14T10:00:00.123456+09:00",
    }),
    '{"temperature":22.5,"humidity":48.1,"pressure":1013.25,"light":320.4,"timestamp":"2026-12-14T10:00:00.123456+09:00"}',
  );
});

test("executor > a sensor that failed this time reaches the model as null next to the ones that worked", async () => {
  assert.equal(
    await roomReads({
      temperature: 22.5,
      humidity: null,
      pressure: 1013.25,
      light: null,
      timestamp: "2026-12-14T10:00:30+09:00",
    }),
    '{"temperature":22.5,"humidity":null,"pressure":1013.25,"light":null,"timestamp":"2026-12-14T10:00:30+09:00"}',
  );
});

test("executor > a reading in which every sensor failed is a failure, not a read", async () => {
  assert.equal(
    await roomReads({
      temperature: null,
      humidity: null,
      pressure: null,
      light: null,
      timestamp: "2026-12-14T10:01:00+09:00",
    }),
    '{"error":"環境センサーのデータが取得できませんでした。"}',
  );
});

test("executor > a reading more than five minutes away from the clock is reported as not updated, not read out", async () => {
  const file = {
    temperature: 22.5,
    humidity: 48.1,
    pressure: 1013.25,
    light: 320.4,
    timestamp: "2026-12-14T10:01:00+09:00",
  };
  const notUpdated =
    '{"error":"環境センサーの値がしばらく更新されていません。"}';
  assert.match(
    await roomReads(file, LAST_READING_MS + READING_MAX_AGE_MS),
    /"temperature":22.5/,
  );
  assert.equal(
    await roomReads(file, LAST_READING_MS + READING_MAX_AGE_MS + 1),
    notUpdated,
  );
  assert.match(
    await roomReads(file, LAST_READING_MS - READING_MAX_AGE_MS),
    /"temperature":22.5/,
  );
  assert.equal(
    await roomReads(file, LAST_READING_MS - READING_MAX_AGE_MS - 1),
    notUpdated,
  );
});

test("parseCall > invalid arguments are rejected before anything runs", async () => {
  assert.deepStrictEqual(await propose("set_timer", { duration: 5 }), {
    kind: "invalid",
    tool: "set_timer",
    hint: "duration は string で指定してください。",
  });
});

const timer = toolDefinitions.find((t) => t.name === "set_timer")!;
const rangeAndEnumProbe: ToolSpec = {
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
