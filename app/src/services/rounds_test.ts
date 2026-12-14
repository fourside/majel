import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReadDomain } from "../tools/definitions.ts";
import type { Disposition } from "./disposition.ts";
import type { ToolChoice } from "./llm.ts";
import { firstRound, type ModelPlan, type RoundState, step } from "./rounds.ts";

const call = { name: "stop_audio", args: {} };
const denied: Disposition = { kind: "denied", call, by: "gate", reason: "no" };
const unavailable: Disposition = { kind: "denied", call, by: "capability" };
const invalid: Disposition = {
  kind: "refused",
  call,
  tool: "set_timer",
  receipt: { kind: "invalid", hint: "duration" },
};
const read: Disposition = {
  kind: "executed",
  command: { kind: "get_current_time" },
  receipt: { kind: "read", of: "time", data: { datetime: "14:05" } },
};

const chat: ModelPlan = { kind: "chat" };
const answer = (...mustRead: ReadDomain[]): ModelPlan => ({
  kind: "answer",
  allowed: new Set(),
  mustRead: new Set(mustRead),
});
const act = (...mustRead: ReadDomain[]): ModelPlan => ({
  kind: "act",
  allowed: new Set(),
  mustRead: new Set(mustRead),
});
const unrouted = (
  scope: "chat" | "answer" | "act" | "unsupported",
): ModelPlan => ({
  kind: "unrouted",
  scope:
    scope === "answer"
      ? { kind: scope, allowed: new Set() }
      : scope === "act"
        ? { kind: scope, allowed: new Set() }
        : { kind: scope },
});

type Round = { round: Disposition[]; unread?: boolean };

function choices(plan: ModelPlan, rounds: Round[]): (ToolChoice | "give up")[] {
  let state: RoundState = firstRound(plan);
  const seen: (ToolChoice | "give up")[] = [state.choice];
  for (const { round, unread = false } of rounds) {
    const next = step(state, round, unread);
    if ("giveUp" in next) return [...seen, "give up"];
    state = next.next;
    seen.push(state.choice);
  }
  return seen;
}

test("rounds > small talk is answered without tools; any other plan starts on auto, or required when a read was asked", () => {
  assert.deepEqual(choices(chat, []), ["none"]);
  assert.deepEqual(choices(answer(), []), ["auto"]);
  assert.deepEqual(choices(act(), []), ["auto"]);
  assert.deepEqual(choices(answer("weather"), []), ["required"]);
  assert.deepEqual(choices(unrouted("act"), []), ["auto"]);
});

test("rounds > a required round is required once; the model may then answer", () => {
  assert.deepEqual(choices(answer("time"), [{ round: [read] }]), [
    "required",
    "auto",
  ]);
});

test("rounds > while an asked domain is still unread, at most two more rounds are required", () => {
  const unreadRound = { round: [read], unread: true };
  assert.deepEqual(
    choices(answer("time", "weather"), [unreadRound, unreadRound, unreadRound]),
    ["required", "required", "required", "auto"],
  );
});

test("rounds > a rejected round gets one more try; a second one ends an answer without tools and gives up on an action", () => {
  for (const rejected of [denied, invalid]) {
    assert.deepEqual(
      choices(answer(), [{ round: [rejected] }, { round: [rejected] }]),
      ["auto", "auto", "none"],
    );
    assert.deepEqual(
      choices(act(), [{ round: [rejected] }, { round: [rejected] }]),
      ["auto", "auto", "give up"],
    );
  }
});

test("rounds > without the router the scope decides what a second rejection means", () => {
  const twice = [{ round: [denied] }, { round: [denied] }];
  assert.deepEqual(choices(unrouted("answer"), twice), [
    "auto",
    "auto",
    "none",
  ]);
  assert.deepEqual(choices(unrouted("act"), twice), [
    "auto",
    "auto",
    "give up",
  ]);
  assert.deepEqual(choices(unrouted("unsupported"), twice), [
    "auto",
    "auto",
    "give up",
  ]);
  assert.deepEqual(choices(unrouted("chat"), [{ round: [denied] }]), [
    "auto",
    "none",
  ]);
});

test("rounds > after a rejected required round the retry is not forced to call a tool", () => {
  assert.deepEqual(choices(answer("weather"), [{ round: [denied] }]), [
    "required",
    "auto",
  ]);
});

test("rounds > a round of tools that do not exist in this mode is not a rejection; the second such round ends without tools", () => {
  assert.deepEqual(
    choices(act(), [
      { round: [unavailable] },
      { round: [denied] },
      { round: [denied] },
    ]),
    ["auto", "auto", "auto", "give up"],
  );
  assert.deepEqual(
    choices(act(), [{ round: [unavailable] }, { round: [unavailable] }]),
    ["auto", "auto", "none"],
  );
});

test("rounds > a round with one accepted call is not a rejection", () => {
  assert.deepEqual(
    choices(act(), [
      { round: [denied, read] },
      { round: [denied] },
      { round: [denied] },
    ]),
    ["auto", "auto", "auto", "give up"],
  );
});
