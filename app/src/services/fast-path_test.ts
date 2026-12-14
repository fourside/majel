import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeReply, intentToProposal, startParser } from "./fast-path.ts";

test("intentToProposal > builds typed proposals and refuses unexpected shapes", () => {
  assert.deepEqual(intentToProposal("SetTimer", { seconds: 5400 }), {
    kind: "set_timer",
    duration: { kind: "seconds", seconds: 5400 },
    label: null,
  });
  assert.deepEqual(intentToProposal("GetEnvironment", { fields: [] }), {
    kind: "get_environment",
    fields: "default",
  });
  assert.equal(intentToProposal("SetTimer", { seconds: 0 }), null);
  assert.equal(intentToProposal("SetTimer", { seconds: 90000 }), null);
  assert.equal(intentToProposal("SetTimer", { seconds: "5400" }), null);
  assert.equal(intentToProposal("BrightnessSet", { brightness: 150 }), null);
  assert.equal(
    intentToProposal("BrightnessStep", { change: "sideways" }),
    null,
  );
  assert.equal(intentToProposal("GetEnvironment", { fields: ["co2"] }), null);
  assert.equal(intentToProposal("HassUnlockDoor", {}), null);
});

test("decodeReply > checks the protocol version and turns bad intents into errors", () => {
  assert.equal(decodeReply('{"v": 2, "id": 1, "kind": "unmatched"}'), null);
  assert.equal(decodeReply("not json"), null);
  assert.deepEqual(
    decodeReply('{"v": 1, "id": 1, "kind": "matched", "intent": "Nope"}')
      ?.result,
    {
      kind: "error",
      reason: "bad intent Nope",
    },
  );
});

function fake(mode: "ok" | "slow" | "crash" | "garbage") {
  const src = `
    const rl = require("node:readline").createInterface({ input: process.stdin });
    console.log(JSON.stringify({ v: 1, ready: true }));
    rl.on("line", (l) => {
      const { id, text } = JSON.parse(l);
      if (${JSON.stringify(mode)} === "slow") return;
      if (${JSON.stringify(mode)} === "crash") process.exit(3);
      if (${JSON.stringify(mode)} === "garbage") return console.log("x".repeat(10));
      console.log(JSON.stringify({ v: 1, id, kind: text === "音楽止めて" ? "matched" : "unmatched", intent: "StopAudio", slots: {} }));
    });`;
  return startParser([process.execPath, "-e", src], { timeoutMs: 200 });
}

test("startParser > round trip by id", async () => {
  const p = fake("ok");
  try {
    assert.deepEqual(await p.parse("音楽止めて"), {
      kind: "matched",
      intent: "StopAudio",
      proposal: { kind: "stop_audio" },
    });
    assert.deepEqual(await p.parse("こんにちは"), { kind: "unmatched" });
  } finally {
    p.close();
  }
});

test("startParser > timeout, crash and garbage are errors, not matches", async () => {
  for (const mode of ["slow", "crash", "garbage"] as const) {
    const p = fake(mode);
    try {
      const r = await p.parse("音楽止めて");
      assert.equal(r.kind, "error", mode);
    } finally {
      p.close();
    }
  }
});

test("startParser > restarts after the process dies", async () => {
  const src = `
    const fs = require("node:fs");
    console.log(JSON.stringify({ v: 1, ready: true }));
    require("node:readline").createInterface({ input: process.stdin }).on("line", (l) => {
      const { id, text } = JSON.parse(l);
      if (text === "die") process.exit(1);
      console.log(JSON.stringify({ v: 1, id, kind: "unmatched" }));
    });`;
  const p = startParser([process.execPath, "-e", src], { timeoutMs: 500 });
  try {
    assert.equal((await p.parse("die")).kind, "error");
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(await p.parse("こんにちは"), { kind: "unmatched" });
  } finally {
    p.close();
  }
});

test("startParser > a process that never says ready is an error, not a hang", async () => {
  const p = startParser(
    [process.execPath, "-e", "setInterval(() => {}, 1000)"],
    {
      startTimeoutMs: 300,
    },
  );
  try {
    assert.equal((await p.parse("画面消して")).kind, "error");
  } finally {
    p.close();
  }
});

const python = process.env.FASTPATH_PYTHON;
test(
  "startParser > the real hassil parser (fastpath/parse.py, only when FASTPATH_PYTHON is a Python with hassil)",
  { skip: !python },
  async () => {
    const script = new URL("../../../fastpath/parse.py", import.meta.url)
      .pathname;
    const p = startParser([python!, "-I", script, "--serve"]);
    try {
      assert.deepEqual(await p.parse("1時間半のタイマーお願い"), {
        kind: "matched",
        intent: "SetTimer",
        proposal: {
          kind: "set_timer",
          duration: { kind: "seconds", seconds: 5400 },
          label: null,
        },
      });
      assert.deepEqual(await p.parse("画面を消さないで"), {
        kind: "unmatched",
      });
      assert.deepEqual(await p.parse("一二分のタイマー"), {
        kind: "unmatched",
      });
    } finally {
      p.close();
    }
  },
);
