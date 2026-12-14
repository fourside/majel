import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JEV_URL, jevBody, jevVerifier } from "./jev-verifier.ts";

const input = {
  utterance: "5分タイマーを設定してって言われた",
  command: { kind: "set_timer" as const, seconds: 300, label: null },
};

test("jev > the request carries the utterance as untrusted state and one noul question, nothing else", () => {
  const body = JSON.parse(jevBody(input));
  assert.deepEqual(Object.keys(body).sort(), ["model", "questions", "state"]);
  assert.equal(body.state.utterance, input.utterance);
  assert.equal(body.state.proposed_operation, "タイマーを5分でセットする");
  assert.deepEqual(Object.keys(body.questions), ["requested"]);
  assert.equal(body.questions.requested.type, "noul");
  assert.doesNotMatch(JSON.stringify(body), /expect|accept|reject/);
});

test("jev > P(yes) becomes a decision; the key is sent only as a bearer header; a cap stops runaway use", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jev-"));
  writeFileSync(join(dir, "jev.env"), "JEV_API_KEY=test-key\n");
  process.env.JEV_ENV_FILE = join(dir, "jev.env");
  const seen: { url: string; auth: string; body: string }[] = [];
  let p = 0.9;
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    seen.push({
      url,
      auth: (init.headers as Record<string, string>).Authorization!,
      body: init.body as string,
    });
    return new Response(
      JSON.stringify({ model: "jev-test", answers: { requested: { type: "noul", noul: p } } }),
    );
  });
  const v = jevVerifier({ maxRequests: 3 });
  const s = AbortSignal.timeout(1000);
  assert.equal((await v.verify(input, s)).decision, "accept");
  p = 0.1;
  assert.equal((await v.verify(input, s)).decision, "reject");
  p = 0.5;
  assert.equal((await v.verify(input, s)).decision, "abstain");
  await assert.rejects(v.verify(input, s), /cap/);
  mock.restoreAll();
  assert.equal(seen[0]!.url, JEV_URL);
  assert.equal(seen[0]!.auth, "Bearer test-key");
  assert.doesNotMatch(seen[0]!.body, /test-key/);
});

test("jev > household speech never reaches the hosted verifier: nothing under app/ imports the evaluation scripts", () => {
  const appSrc = new URL("../../../app/src/", import.meta.url);
  const files = readdirSync(appSrc, { recursive: true, encoding: "utf8" }).filter((f) =>
    /\.tsx?$/.test(f),
  );
  assert.ok(files.length > 0);
  const offenders = files.filter((f) =>
    /from\s+["'][^"']*(llm-bench|jev-verifier)/.test(readFileSync(new URL(f, appSrc), "utf8")),
  );
  assert.deepEqual(offenders, []);
});
