import { test } from "node:test";
import assert from "node:assert/strict";
import { _conversationHistory, _trimHistory, clearHistory } from "./llm.ts";

// ── trimHistory ──

test("trimHistory > does nothing when under max", () => {
  // Arrange
  const arr = [1, 2, 3];

  // Act
  _trimHistory(arr, 5);

  // Assert
  assert.deepStrictEqual(arr.length, 3);
  assert.deepStrictEqual(arr, [1, 2, 3]);
});

test("trimHistory > does nothing at exactly max", () => {
  // Arrange
  const arr = Array.from({ length: 20 }, (_, i) => i);

  // Act
  _trimHistory(arr, 20);

  // Assert
  assert.deepStrictEqual(arr.length, 20);
  assert.deepStrictEqual(arr[0], 0);
});

test("trimHistory > trims oldest when over max", () => {
  // Arrange
  const arr = Array.from({ length: 25 }, (_, i) => i);

  // Act
  _trimHistory(arr, 20);

  // Assert
  assert.deepStrictEqual(arr.length, 20);
  assert.deepStrictEqual(arr[0], 5);
  assert.deepStrictEqual(arr[19], 24);
});

test("trimHistory > trims to max when just one over", () => {
  // Arrange
  const arr = Array.from({ length: 21 }, (_, i) => i);

  // Act
  _trimHistory(arr, 20);

  // Assert
  assert.deepStrictEqual(arr.length, 20);
  assert.deepStrictEqual(arr[0], 1);
});

// ── clearHistory ──

test("clearHistory > empties conversation history", () => {
  // Arrange
  _conversationHistory.push({ role: "user", parts: [{ text: "test1" }] });
  _conversationHistory.push({ role: "model", parts: [{ text: "test2" }] });

  // Act
  clearHistory();

  // Assert
  assert.deepStrictEqual(_conversationHistory.length, 0);
});

test("clearHistory > is idempotent on empty history", () => {
  // Arrange — ensure empty
  clearHistory();

  // Act
  clearHistory();

  // Assert
  assert.deepStrictEqual(_conversationHistory.length, 0);
});
