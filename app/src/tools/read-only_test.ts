import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { toolDefinitions, toolsFor } from "./definitions.ts";
import { capabilitiesFor } from "./executor.ts";
import { type Command, isAction, parseCall } from "../services/command.ts";
import { admitWithoutGate } from "../services/gate.ts";

const readOnly = capabilitiesFor("read-only");

test("read-only > only time, room environment and weather", () => {
  assert.deepEqual(
    toolsFor("read-only")
      .map((t) => t.name)
      .sort(),
    ["get_current_time", "get_environment", "get_weather"],
  );
  assert.equal(toolsFor("full"), toolDefinitions);
  assert.equal(readOnly.mode, "read-only");
});

test("read-only > no proposal of any name or arguments parses into an action", () => {
  const actions = toolDefinitions
    .filter((t) => t.kind === "action")
    .map((t) => t.name);
  fc.assert(
    fc.property(
      fc.oneof(
        fc.constantFrom(...actions, "set_display", "SET_TIMER", "set_timer "),
        fc.string(),
      ),
      fc.oneof(
        fc.constant({ duration: "5分" }),
        fc.constant({ duration: "1分", label: "x" }),
        fc.dictionary(fc.string(), fc.jsonValue()),
      ),
      (name, args) => {
        const parsed = parseCall({ name, args }, readOnly.tools);
        return parsed.kind !== "command" || !isAction(parsed.command);
      },
    ),
    { numRuns: 300 },
  );
});

test("read-only > the authorizer without the gate admits the reads and refuses every action", () => {
  const actions: Command[] = [
    { kind: "set_timer", seconds: 60, label: null },
    { kind: "cancel_timer" },
    { kind: "stop_audio" },
    { kind: "pause_audio" },
    { kind: "resume_audio" },
  ];
  for (const c of actions) assert.equal(admitWithoutGate(c, readOnly), null);
  const reads: Command[] = [
    { kind: "get_current_time" },
    { kind: "get_environment", fields: "default" },
    { kind: "get_weather", place: null },
  ];
  for (const c of reads) assert.ok(admitWithoutGate(c, readOnly));
});

test("read-only > the reads still run through the same executor", async () => {
  const authorized = admitWithoutGate({ kind: "get_current_time" }, readOnly);
  assert.ok(authorized);
  const r = await readOnly.run(authorized);
  assert.ok(r.kind === "read" && r.of === "time");
  assert.equal(typeof r.data.datetime, "string");
});
