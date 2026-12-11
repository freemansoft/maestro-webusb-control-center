// Plays back every USB transfer captured between the page and a real Mini Maestro 18
// (tests/fixtures/mini18-capture.json) through web/maestro.js: the replay device fails a test
// if the code sends anything the board wasn't sent, so these check both what the code sends
// and how it decodes the board's real replies. Also checks the fake Mini (fake-maestro.mjs)
// against the same replies.
// Run from the repository root with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileScript } from "../web/script-compiler.js";
import { replayDevice, fakeMini, connect } from "./fake-maestro.mjs";

const capture = JSON.parse(readFileSync(new URL("./fixtures/mini18-capture.json", import.meta.url), "utf8"));
const steps = (...names) => capture.transfers.filter((t) => names.includes(t.step));
const reply = (step, request) => capture.transfers.find((t) => t.step === step && t.in === request).reply;

// A Maestro whose device replays the given steps; check device.done afterwards.
function replaying(...names) {
  const device = replayDevice(steps(...names));
  return { device, maestro: connect(device) };
}

// What the status of each step during the run decodes to.
async function statusAt(step) {
  const { device, maestro } = replaying(step);
  const v = await maestro.getVariables();
  assert.ok(device.done);
  return v;
}

test("the board's settings decode as it was set up: modes, serial, timing and script", async () => {
  const { device, maestro } = replaying("connect", "readSettings");
  assert.equal(await maestro.connect(), 0);
  const s = await maestro.readSettings();
  assert.ok(device.done);
  assert.deepEqual(s.device, { serialMode: 0, spbrg: 1249, serialTimeout: 0, enableCrc: 0, neverSuspend: 0,
    deviceNumber: 12, miniSscOffset: 0, timing: { miniMaestroServoPeriod: 80000, servoMultiplier: 1 } });
  assert.equal(s.scriptCrc, 0x0e7c);
  assert.equal(s.scriptDone, true);
  // The test board: a pot on 0, an LED on 12, and a wire from Output 14 to Input 15.
  const modes = s.channels.map((c) => c.mode);
  assert.deepEqual([modes[0], modes[12], modes[14], modes[15]], ["Input", "Output", "Output", "Input"]);
  assert.equal(modes.filter((m) => m === "Servo").length, 14);
  assert.deepEqual(s.channels[0], { ch: 0, mode: "Input", home: 1, min: 0, max: 16, neutral: 1024, range: 15, speed: 0, accel: 0 });
  assert.deepEqual(s.channels[1], { ch: 1, mode: "Servo", home: 0, min: 62, max: 125, neutral: 6000, range: 15, speed: 0, accel: 0 });
});

test("status at rest: four requests, empty stacks, no errors, script stopped", async () => {
  const v = await statusAt("getVariables-idle");
  assert.equal(v.bytes, 8 + 126);
  assert.deepEqual([v.stack, v.callStack, v.errors, v.performanceFlags, v.scriptDone], [[], [], 0, 0, true]);
  assert.equal(v.channels.length, 18);
});

test("uploading and starting the script sends exactly what the board accepted", async () => {
  const compiled = compileScript(capture.script, { mini: true });
  const { device, maestro } = replaying("uploadScript", "restartScript", "stopScript", "ch3-off");
  await maestro.uploadScript(compiled);   // reads SCRIPT_CRC back from the board: 0x07EA
  await maestro.restartScript();
  await maestro.stopScript();
  await maestro.setTargetSoon(3, 0);
  assert.ok(device.done);
  assert.equal(compiled.crc, 0x07ea);
});

test("a running script's stacks, program counter and moving servo decode from the board's replies", async () => {
  const table = compileScript(capture.script, { mini: true }).subroutineTable;
  const sub = (n) => table[2 * n] | (table[2 * n + 1] << 8);   // outer is 0, inner 1

  const early = await statusAt("getVariables-running-50ms");
  assert.equal(early.scriptDone, false);
  assert.deepEqual(early.stack, []);       // in the 200 ms delay
  assert.deepEqual(early.channels[3], { position: 4000, target: 4000, speed: 0, accel: 0 });

  const v = await statusAt("getVariables-running-500ms");
  assert.equal(v.bytes, 8 + 126 + 10 + 4);
  assert.deepEqual(v.stack, [1, 2, 3, -4, 300]);
  // The return addresses: after the call to outer (the byte before outer), then after the call
  // to inner (outer's first byte). The program counter is inner's begin…repeat jump.
  assert.deepEqual(v.callStack, [sub(0), sub(0) + 1]);
  assert.equal(v.programCounter, sub(1));
  assert.equal(v.errors, 0);
  assert.deepEqual(v.channels[3], { position: 4155, target: 8000, speed: 5, accel: 0 });

  // Speed 5 is 5 quarter-µs per 10 ms: 500 a second, so 4000 to 8000 takes 8 s.
  assert.deepEqual((await statusAt("getVariables-running-2s")).channels[3].position, 4905);
  assert.deepEqual((await statusAt("getVariables-running-9s")).channels[3].position, 8000);

  const stopped = await statusAt("getVariables-stopped");
  assert.equal(stopped.scriptDone, true);
  assert.deepEqual([stopped.stack, stopped.callStack, stopped.programCounter], [v.stack, v.callStack, v.programCounter]);
});

test("the fake Mini's status replies have the real board's lengths and layout", async () => {
  const step = "getVariables-running-9s";
  const device = fakeMini({ stack: [1, 2, 3, -4, 300], callStack: [35, 36] });
  device.targets[3] = 8000;
  const replies = {};
  const inner = device.controlTransferIn;
  device.controlTransferIn = async (setup, length) => {
    const r = await inner(setup, length);
    replies[setup.request] = Array.from(new Uint8Array(r.data.buffer), (b) => b.toString(16).padStart(2, "0")).join("");
    return r;
  };
  await connect(device).getVariables();
  assert.equal(replies[0x83].length, reply(step, 0x83).length);
  assert.equal(replies[0x88], reply(step, 0x88));
  assert.equal(replies[0x89], reply(step, 0x89));
  // Channel records match except speed and acceleration, which the fake leaves 0.
  const real = reply(step, 0x87);
  assert.equal(replies[0x87].length, real.length);
  assert.equal(replies[0x87].replace(/(.{14})/g, (r) => r.slice(0, 8)), real.replace(/(.{14})/g, (r) => r.slice(0, 8)));
});

test("the replay device refuses a request the board wasn't sent", async () => {
  const { maestro } = replaying("getVariables-idle");
  await assert.rejects(maestro.restartScript(), /transfer 0 \(getVariables-idle\): sent out 0xa5 0 0 , captured in 0x83 0 0 8/);
});
