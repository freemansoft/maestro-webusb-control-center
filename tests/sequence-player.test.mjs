// Checks web/sequence-player.js, which plays a sequence by sending each frame's targets and then
// waiting the frame's duration: order, looping, stopping, failures, and what it refuses. Node has
// no Worker, so the player waits with setTimeout, as a page does when it can't make a worker.
// Run from the repository root with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { SequencePlayer } from "../web/sequence-player.js";

const frames = (...durations) => durations.map((duration, i) => ({ name: `F${i}`, duration, targets: [i, i * 10] }));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A player whose sends and events are recorded; ended resolves with [reason, error]. Sends
// fail after 200, so a player that never stops ends the test instead of running for ever.
function recorder({ send } = {}) {
  const sent = [], shown = [];
  let end;
  const ended = new Promise((resolve) => { end = resolve; });
  const ends = [];
  const player = new SequencePlayer({
    send: send ?? (async (targets) => {
      if (sent.length >= 200) throw new Error("still playing after 200 frames");
      sent.push(targets);
    }),
    onFrame: (i) => shown.push(i),
    onEnd: (reason, error) => { ends.push(reason); end([reason, error]); },
  });
  return { player, sent, shown, ended, ends };
}

test("plays every frame once, in order, then ends with done", async () => {
  const r = recorder();
  r.player.play(frames(5, 5, 5));
  assert.equal(r.player.playing, true);
  assert.deepEqual(await r.ended, ["done", undefined]);
  assert.deepEqual(r.sent, [[0, 0], [1, 10], [2, 20]]);
  assert.deepEqual(r.shown, [0, 1, 2]);
  assert.equal(r.player.playing, false);
});

test("waits each frame's duration before the next", async () => {
  const r = recorder();
  const start = performance.now();
  r.player.play(frames(30, 30));
  await r.ended;
  assert.ok(performance.now() - start >= 55, "about 60 ms for two 30 ms frames");
});

test("plays the frames as they were when it started", async () => {
  const r = recorder();
  const f = frames(5, 5);
  r.player.play(f);
  f[1].targets[0] = 999;
  f.push(...frames(5));
  await r.ended;
  assert.deepEqual(r.sent, [[0, 0], [1, 10]]);
});

test("a loop goes round until stopped, then sends nothing more", async () => {
  const r = recorder();
  r.player.play(frames(2, 2), { loop: true });
  while (r.sent.length < 5) await pause(2);
  r.player.stop();
  assert.equal(r.player.playing, false);
  assert.deepEqual(await r.ended, ["stopped", undefined]);
  const count = r.sent.length;
  await pause(20);
  assert.equal(r.sent.length, count);
  assert.deepEqual(r.shown.slice(0, 5), [0, 1, 0, 1, 0]);
  r.player.stop();
  assert.deepEqual(r.ends, ["stopped"], "stopping again does nothing");
});

test("stopping while a frame is being sent ends at once and sends nothing after it", async () => {
  let release;
  const r = recorder({ send: () => new Promise((resolve) => { release = resolve; }) });
  r.player.play(frames(1, 1, 1));
  r.player.stop();
  assert.deepEqual(await r.ended, ["stopped", undefined]);
  release();
  await pause(10);
  assert.deepEqual(r.shown, [0]);
  assert.deepEqual(r.ends, ["stopped"]);
});

test("a failed send ends playback with failed and the error", async () => {
  const boom = new Error("unplugged");
  let n = 0;
  const r = recorder({ send: async () => { if (++n === 2) throw boom; } });
  r.player.play(frames(1, 1, 1), { loop: true });
  assert.deepEqual(await r.ended, ["failed", boom]);
  assert.equal(r.player.playing, false);
  assert.deepEqual(r.shown, [0, 1]);
});

test("playing again replaces what was playing, without ending it twice", async () => {
  const r = recorder();
  r.player.play(frames(50, 50));
  r.player.play([{ name: "X", duration: 1, targets: [7, 7] }]);
  await r.ended;
  await pause(120);
  assert.deepEqual(r.sent, [[0, 0], [7, 7]]);
  assert.deepEqual(r.ends, ["done"]);
});

test("refuses a sequence with no frames, or a loop that would never wait", () => {
  const r = recorder();
  assert.throws(() => r.player.play([]), /no frames/);
  assert.throws(() => r.player.play(frames(0, 0), { loop: true }), /duration of 0, so it can't loop/);
  assert.equal(r.player.playing, false);
  r.player.play(frames(0, 0));   // once is fine
});
