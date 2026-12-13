import { test } from "node:test";
import assert from "node:assert/strict";
import { _addToLightHistory, _validateReading } from "./sensors.ts";

test("validateReading > valid data returns reading", () => {
  const data = {
    temperature: 25.0,
    humidity: 60,
    pressure: 1013.25,
    light: 500,
    timestamp: "2025-01-01T00:00:00Z",
  };

  const result = _validateReading(data);

  assert.deepStrictEqual(result?.temperature, 25.0);
  assert.deepStrictEqual(result?.humidity, 60);
  assert.deepStrictEqual(result?.pressure, 1013.25);
  assert.deepStrictEqual(result?.light, 500);
});

test("validateReading > with optional co2 returns reading", () => {
  const data = {
    temperature: 25.0,
    humidity: 60,
    pressure: 1013.25,
    light: 500,
    co2: 823,
    timestamp: "2025-01-01T00:00:00Z",
  };

  const result = _validateReading(data);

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

test("addToLightHistory > adds value to empty history", () => {
  const history: number[] = [];

  _addToLightHistory(history, 100, 120);

  assert.deepStrictEqual(history, [100]);
});

test("addToLightHistory > does not trim when under max", () => {
  const history = [100, 200, 300];

  _addToLightHistory(history, 400, 120);

  assert.deepStrictEqual(history, [100, 200, 300, 400]);
});

test("addToLightHistory > trims oldest when exceeding max", () => {
  const history = Array.from({ length: 120 }, (_, i) => i);

  _addToLightHistory(history, 999, 120);

  assert.deepStrictEqual(history.length, 120);
  assert.deepStrictEqual(history[0], 1);
  assert.deepStrictEqual(history[119], 999);
});
