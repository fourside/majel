import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  argsOf,
  asCommand,
  type Command,
  commandKey,
  envFields,
  parseCall,
} from "./command.ts";
import { toolDefinitions, toolsFor } from "../tools/definitions.ts";

const parse = (name: string, args: unknown) =>
  parseCall({ name, args }, toolDefinitions);

const run = (name: string, args: unknown) => {
  const p = parse(name, args);
  return p.kind === "proposal" ? asCommand(p.proposal) : p;
};

test("parseCall > a model's tool call becomes a typed proposal or an invalid result, once", () => {
  assert.deepEqual(parse("set_timer", { duration: "3ぷん" }), {
    kind: "proposal",
    proposal: {
      kind: "set_timer",
      duration: { kind: "words", words: "3ぷん" },
      label: null,
    },
  });
  assert.deepEqual(parse("get_weather", { location_name: "東京" }), {
    kind: "proposal",
    proposal: { kind: "get_weather", place: "東京" },
  });
  assert.deepEqual(parse("get_environment", {}), {
    kind: "proposal",
    proposal: { kind: "get_environment", fields: "default" },
  });
  assert.equal(parse("set_timer", { duration: true }).kind, "invalid");
  assert.equal(
    parse("set_timer", { duration: "3分", minutes: 3 }).kind,
    "invalid",
  );
  assert.equal(parse("set_display", { power: false }).kind, "unavailable");
  assert.equal(parse("rm_rf", {}).kind, "unavailable");
});

test("parseCall > a proposal with fields outside the schema is refused, never stripped and run", () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...toolDefinitions.map((t) => t.name)),
      fc.constantFrom("power", "brightness", "shell", "latitude", "force"),
      fc.oneof(fc.boolean(), fc.integer(), fc.string()),
      (name, key, value) => {
        const r = parse(name, { duration: "3分", [key]: value });
        return r.kind === "invalid" && r.hint.includes(key);
      },
    ),
  );
});

test("parseCall > a tool outside the capability set is unavailable whatever its arguments", () => {
  assert.deepEqual(
    parseCall(
      { name: "set_timer", args: { duration: "3分" } },
      toolsFor("read-only"),
    ),
    { kind: "unavailable" },
  );
});

test("asCommand > without the gate, the model's words must be a duration the executor can run", () => {
  assert.deepEqual(run("set_timer", { duration: "1時間と30分" }), {
    kind: "command",
    command: { kind: "set_timer", seconds: 5400, label: null },
  });
  assert.deepEqual(run("set_timer", { duration: "一二分" }), {
    kind: "invalid",
    tool: "set_timer",
    hint: "「一二分」を時間として解釈できませんでした。何分か聞き返してください。",
  });
});

test("commandKey > equal meaning gives an equal key (key order, 3分 vs 180秒)", () => {
  const a = run("set_timer", { duration: "3分", label: "卵" });
  const b = run("set_timer", { label: "卵", duration: "180秒" });
  assert.ok(a.kind === "command" && b.kind === "command");
  assert.equal(commandKey(a.command), commandKey(b.command));
});

test("argsOf / parseCall > every timer the executor can run reads back as the same command", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 24 * 3600 - 1 }),
      fc.option(fc.constantFrom("卵", "パスタ")),
      (seconds, label) => {
        const c: Command = { kind: "set_timer", seconds, label };
        const back = run("set_timer", argsOf(c));
        return (
          back.kind === "command" && commandKey(back.command) === commandKey(c)
        );
      },
    ),
  );
});

test("envFields > no field named means the default reading, never an empty list", () => {
  assert.equal(envFields([]), "default");
  assert.deepEqual(envFields(["humidity"]), ["humidity"]);
});
