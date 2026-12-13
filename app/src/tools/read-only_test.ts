import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { toolDefinitions, toolsFor } from "./definitions.ts";
import { executorFor } from "./executor.ts";
import { getTimerStatus, cancelTimer } from "../services/timer.ts";
import { getPlaybackState } from "../services/audio-player.ts";

test("read-only > only time, room environment and weather", () => {
  assert.deepEqual(
    toolsFor("read-only")
      .map((t) => t.name)
      .sort(),
    ["get_current_time", "get_environment", "get_weather"],
  );
  assert.equal(toolsFor("full"), toolDefinitions);
});

test("read-only > no tool name or arguments changes the timer or the audio", async () => {
  cancelTimer();
  const run = executorFor(toolsFor("read-only"));
  const actions = toolDefinitions
    .filter((t) => t.kind === "action")
    .map((t) => t.name);
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        fc.constantFrom(...actions, "set_display", "SET_TIMER", "set_timer "),
        fc.string(),
      ),
      fc.oneof(
        fc.constant({ duration: "5分" }),
        fc.constant({ duration: "1分", label: "x" }),
        fc.dictionary(fc.string(), fc.jsonValue()),
      ),
      async (name, args) => {
        const before = [getTimerStatus(), getPlaybackState()];
        const receipt = await run(name, args);
        assert.ok(receipt.kind !== "done" && receipt.kind !== "read");
        assert.deepEqual([getTimerStatus(), getPlaybackState()], before);
      },
    ),
    { numRuns: 300 },
  );
});

test("read-only > the reads still run through the same executor", async () => {
  const run = executorFor(toolsFor("read-only"));
  const r = await run("get_current_time", {});
  assert.ok(r.kind === "read" && r.tool === "get_current_time");
  assert.equal(typeof r.data.datetime, "string");
});
