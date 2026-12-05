import { test } from "node:test";
import assert from "node:assert/strict";
import { _addToLightHistory, _validateReading } from "./sensors.ts";

// ── validateReading ──

test("validateReading > valid data returns reading", () => {
  // Arrange
  const data = {
    temperature: 25.0,
    humidity: 60,
    pressure: 1013.25,
    light: 500,
    timestamp: "2025-01-01T00:00:00Z",
  };

  // Act
  const result = _validateReading(data);

  // Assert
  assert.deepStrictEqual(result?.temperature, 25.0);
  assert.deepStrictEqual(result?.humidity, 60);
  assert.deepStrictEqual(result?.pressure, 1013.25);
  assert.deepStrictEqual(result?.light, 500);
});

test("validateReading > with optional co2 returns reading", () => {
  // Arrange
  const data = {
    temperature: 25.0,
    humidity: 60,
    pressure: 1013.25,
    light: 500,
    co2: 823,
    timestamp: "2025-01-01T00:00:00Z",
  };

  // Act
  const result = _validateReading(data);

  // Assert
  assert.deepStrictEqual(result?.co2, 823);
});

test("validateReading > missing temperature → null", () => {
  const data = {
    humidity: 60,
    pressure: 1013.25,
    light: 500,
    timestamp: "2025-01-01T00:00:00Z",
  };
  assert.deepStrictEqual(_validateReading(data), null);
});

test("validateReading > missing humidity → null", () => {
  const data = {
    temperature: 25.0,
    pressure: 1013.25,
    light: 500,
    timestamp: "2025-01-01T00:00:00Z",
  };
  assert.deepStrictEqual(_validateReading(data), null);
});

test("validateReading > missing timestamp → null", () => {
  const data = {
    temperature: 25.0,
    humidity: 60,
    pressure: 1013.25,
    light: 500,
  };
  assert.deepStrictEqual(_validateReading(data), null);
});

test("validateReading > string value in numeric field → null", () => {
  const data = {
    temperature: "25.0",
    humidity: 60,
    pressure: 1013.25,
    light: 500,
    timestamp: "2025-01-01T00:00:00Z",
  };
  assert.deepStrictEqual(_validateReading(data), null);
});

test("validateReading > empty object → null", () => {
  assert.deepStrictEqual(_validateReading({}), null);
});

// ── addToLightHistory ──

test("addToLightHistory > adds value to empty history", () => {
  // Arrange
  const history: number[] = [];

  // Act
  _addToLightHistory(history, 100, 120);

  // Assert
  assert.deepStrictEqual(history, [100]);
});

test("addToLightHistory > does not trim when under max", () => {
  // Arrange
  const history = [100, 200, 300];

  // Act
  _addToLightHistory(history, 400, 120);

  // Assert
  assert.deepStrictEqual(history, [100, 200, 300, 400]);
});

test("addToLightHistory > trims oldest when exceeding max", () => {
  // Arrange
  const history = Array.from({ length: 120 }, (_, i) => i);

  // Act
  _addToLightHistory(history, 999, 120);

  // Assert
  assert.deepStrictEqual(history.length, 120);
  assert.deepStrictEqual(history[0], 1);
  assert.deepStrictEqual(history[119], 999);
});
