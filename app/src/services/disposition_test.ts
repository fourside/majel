import { test } from "node:test";
import assert from "node:assert/strict";
import { type Disposition, toolResultValue } from "./disposition.ts";

const call = { id: "c", name: "set_timer", args: { duration: "5分" } };
const command = { kind: "set_timer", seconds: 300, label: null } as const;

test("toolResultValue > the model sees each kind of result as the JSON text it has always seen", () => {
  const cases: [Disposition, string][] = [
    [
      {
        kind: "executed",
        id: "c",
        command,
        receipt: { kind: "done", changed: false, spoken: "停止しました。" },
      },
      '{"result":"停止しました。"}',
    ],
    [
      {
        kind: "repeated",
        id: "c",
        command,
        receipt: { kind: "done", changed: true, spoken: "セットしました。" },
      },
      '{"result":"セットしました。"}',
    ],
    [
      {
        kind: "executed",
        id: "c",
        command,
        receipt: {
          kind: "read",
          of: "environment",
          data: {
            temperature: 22.5,
            humidity: 45,
            pressure: null,
            light: 320,
            timestamp: null,
            co2_ppm: 600,
          },
        },
      },
      '{"temperature":22.5,"humidity":45,"pressure":null,"light":320,"timestamp":null,"co2_ppm":600}',
    ],
    [
      {
        kind: "executed",
        id: "c",
        command,
        receipt: { kind: "ask", question: "どこですか？" },
      },
      '{"error":"place not resolved","ask":"どこですか？"}',
    ],
    [
      {
        kind: "refused",
        call,
        tool: "set_timer",
        receipt: { kind: "invalid", hint: "何分ですか" },
      },
      '{"error":"何分ですか","retry":true}',
    ],
    [
      {
        kind: "executed",
        id: "c",
        command,
        receipt: { kind: "failed", reason: "busy" },
      },
      '{"error":"busy"}',
    ],
    [
      { kind: "denied", call, by: "gate", reason: "合わないため" },
      '{"error":"合わないため","retry":true}',
    ],
    [
      { kind: "denied", call, by: "verifier" },
      '{"error":"依頼の内容と合っているか確かめられなかったので実行しませんでした。","retry":true}',
    ],
    [
      { kind: "denied", call, by: "capability" },
      '{"error":"このツールは今は使えません。ツールを使わずに、ほかの質問にだけ答えてください。","retry":true}',
    ],
  ];
  for (const [d, text] of cases)
    assert.equal(JSON.stringify(toolResultValue(d)), text);
});
