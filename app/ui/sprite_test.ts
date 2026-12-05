import { test } from "node:test";
import assert from "node:assert/strict";
import { pickRandom } from "./sprite.ts";

test("pickRandom > empty list returns null", () => {
  assert.equal(pickRandom([], null), null);
});

test("pickRandom > single item is always chosen", () => {
  assert.equal(pickRandom(["a.gif"], "a.gif"), "a.gif");
});

test("pickRandom > never repeats the current item", () => {
  const items = ["a.gif", "b.gif", "c.gif"];
  for (const r of [0, 0.34, 0.5, 0.99]) {
    assert.notEqual(
      pickRandom(items, "b.gif", () => r),
      "b.gif",
    );
  }
});

test("pickRandom > uses random to choose among candidates", () => {
  assert.equal(
    pickRandom(["a.gif", "b.gif", "c.gif"], null, () => 0),
    "a.gif",
  );
  assert.equal(
    pickRandom(["a.gif", "b.gif", "c.gif"], null, () => 0.99),
    "c.gif",
  );
});
