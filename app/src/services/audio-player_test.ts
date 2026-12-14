import { test } from "node:test";
import assert from "node:assert/strict";
import { createAudioPlayer, type Mpv } from "./audio-player.ts";

interface FakeMpv extends Mpv {
  file: string;
  exited: boolean;
  killed: boolean;
  exit(): void;
}

function fakeMpvs() {
  const started: FakeMpv[] = [];
  const start = (file: string): FakeMpv => {
    let resolve = () => {};
    const mpv: FakeMpv = {
      file,
      exited: false,
      killed: false,
      finished: new Promise<void>((r) => (resolve = r)),
      exit() {
        mpv.exited = true;
        resolve();
      },
      kill() {
        mpv.killed = true;
        mpv.exit();
      },
    };
    started.push(mpv);
    return mpv;
  };
  const owner = () => started.findLast((m) => !m.exited);
  return { started, start, owner };
}

const settle = () => new Promise((r) => setImmediate(r));

test("audio-player > a new alarm starts only after the previous mpv has exited", async () => {
  const { started, start: startMpv, owner } = fakeMpvs();
  const start = (file: string) => {
    assert.ok(started.every((m) => m.exited));
    return startMpv(file);
  };
  const send = async (command: unknown[]) => {
    if (command[0] === "quit") owner()?.exit();
    return true;
  };
  const player = createAudioPlayer({ start, send });

  await player.play("a.mp3", "タイマー");
  await Promise.all([
    player.play("b.mp3", "タイマー"),
    player.play("c.mp3", "タイマー"),
  ]);

  assert.deepEqual(
    started.map((m) => [m.file, m.exited]),
    [
      ["a.mp3", true],
      ["b.mp3", true],
      ["c.mp3", false],
    ],
  );
  assert.equal(player.state(), "playing");
});

test("audio-player > a pause answered after the alarm ended leaves the player idle", async () => {
  const { started, start } = fakeMpvs();
  let answer = () => {};
  const send = async (command: unknown[]) => {
    if (command[1] === "pause") await new Promise<void>((r) => (answer = r));
    return true;
  };
  const player = createAudioPlayer({ start, send });
  await player.play("alarm.mp3", "タイマー");

  const pausing = player.pause();
  await settle();
  started[0]?.exit();
  await settle();
  answer();
  await pausing;

  assert.equal(player.state(), "idle");
  assert.equal(player.label(), "");
});

test("audio-player > a stop asked while a new alarm waits for the old mpv to quit also stops the new alarm", async () => {
  const { started, start, owner } = fakeMpvs();
  const send = async (command: unknown[]) => {
    const target = owner();
    if (command[0] === "quit" && target?.file !== "old.mp3") target?.exit();
    return true;
  };
  const player = createAudioPlayer({ start, send, killAfterMs: 60_000 });
  await player.play("old.mp3", "タイマー");

  const replacing = player.play("new.mp3", "タイマー");
  await settle();
  const stopping = player.stop();
  started[0]?.exit();
  await Promise.all([replacing, stopping]);

  assert.deepEqual(
    started.map((m) => [m.file, m.exited]),
    [
      ["old.mp3", true],
      ["new.mp3", true],
    ],
  );
  assert.equal(player.state(), "idle");
});

test("audio-player > the kill falls on the mpv being stopped when it ignores quit", async () => {
  const { started, start } = fakeMpvs();
  const send = async () => true;
  const player = createAudioPlayer({ start, send, killAfterMs: 1 });
  await player.play("stubborn.mp3", "タイマー");

  await player.stop();

  assert.equal(started[0]?.killed, true);
  assert.equal(player.state(), "idle");
});
