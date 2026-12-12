import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  type Command,
  commandKey,
  fromToolCall,
  toToolCall,
} from "./command.ts";

test("fromToolCall > converts and validates a tool call", () => {
  assert.deepEqual(fromToolCall("set_timer", { duration: "3分" }), {
    ok: true,
    command: { kind: "set_timer", seconds: 180 },
  });
  assert.equal(fromToolCall("set_timer", { duration: "一二分" }).ok, false);
  assert.equal(fromToolCall("set_display", { power: false }).ok, false);
  assert.equal(fromToolCall("rm_rf", {}).ok, false);
});

test("commandKey > equal meaning gives an equal key (key order, 3分 vs 180秒)", () => {
  const a = fromToolCall("set_timer", { duration: "3分", label: "卵" });
  const b = fromToolCall("set_timer", { label: "卵", duration: "180秒" });
  assert.ok(a.ok && b.ok);
  assert.equal(commandKey(a.command), commandKey(b.command));
});

test("toToolCall / fromToolCall > round-trip for every timer command", () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 24 * 3600 - 1 }), (seconds) => {
      const c: Command = { kind: "set_timer", seconds };
      const { name, args } = toToolCall(c);
      const back = fromToolCall(name, args);
      return back.ok && commandKey(back.command) === commandKey(c);
    }),
  );
});
