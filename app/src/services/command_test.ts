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
  assert.equal(fromToolCall("set_display", {}).ok, false);
  assert.equal(fromToolCall("set_display", { brightness: 150 }).ok, false);
  assert.equal(fromToolCall("rm_rf", {}).ok, false);
});

test("commandKey > equal meaning gives an equal key (key order, 3分 vs 180秒)", () => {
  const a = fromToolCall("set_timer", { duration: "3分", label: "卵" });
  const b = fromToolCall("set_timer", { label: "卵", duration: "180秒" });
  assert.ok(a.ok && b.ok);
  assert.equal(commandKey(a.command), commandKey(b.command));
  const c = fromToolCall("set_display", { power: true, brightness: 50 });
  const d = fromToolCall("set_display", { brightness: 50, power: true });
  assert.ok(c.ok && d.ok);
  assert.equal(commandKey(c.command), commandKey(d.command));
});

test("toToolCall / fromToolCall > round-trip for every display command", () => {
  fc.assert(
    fc.property(
      fc.option(fc.boolean(), { nil: undefined }),
      fc.option(fc.integer({ min: 0, max: 100 }), { nil: undefined }),
      fc.option(fc.constantFrom("up" as const, "down" as const), {
        nil: undefined,
      }),
      (power, brightness, change) => {
        fc.pre(
          power !== undefined ||
            brightness !== undefined ||
            change !== undefined,
        );
        const c: Command = {
          kind: "display",
          ...(power !== undefined && { power }),
          ...(brightness !== undefined && { brightness }),
          ...(change !== undefined && { change }),
        };
        const { name, args } = toToolCall(c);
        const back = fromToolCall(name, args);
        return back.ok && commandKey(back.command) === commandKey(c);
      },
    ),
  );
});
