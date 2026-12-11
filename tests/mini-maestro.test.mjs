// Checks the Mini Maestro code in web/maestro.js and web/models/ against a fake Mini Maestro
// (fake-maestro.mjs: an 18, and a 24 for pull-ups) whose replies have the lengths and layout
// measured on a real Mini 18 (firmware 1.02): GET_VARIABLES 8 bytes, GET_SERVO_SETTINGS 7 per
// channel, empty stacks 0 bytes. Also covers the PWM output and the Mini 24's pull-ups.
// Run from the repository root with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { settingsFromMaestro, settingsToMaestro } from "../web/settings-file.js";
import { modelFor, isKnownModel } from "../web/models/index.js";
import { fakeMini, connect } from "./fake-maestro.mjs";

const CHANNELS = 18;

test("the Mini models are known and supported", () => {
  for (const [id, channels, pwm] of [[0x8a, 12, 8], [0x8b, 18, 12], [0x8c, 24, 12]]) {
    const m = modelFor(id);
    assert.equal(isKnownModel(m), true);
    assert.equal(m.channels, channels);
    assert.equal(m.pwmChannel, pwm);
    assert.equal(m.analogInputs, 12);
  }
  assert.equal(modelFor(0x8b).tested, true);
  assert.equal(isKnownModel(modelFor(0x1234)), false);
  assert.deepEqual(modelFor(0x8c).deviceParams.map((p) => p.key), ["enablePullups"]);
  assert.deepEqual(modelFor(0x8b).deviceParams, []);
});

test("status takes four requests and decodes the stacks and channels", async () => {
  const device = fakeMini({ stack: [5, -2], callStack: [0x0123], flags: 0b101 });
  device.targets[3] = 6000;
  const maestro = connect(device);
  const v = await maestro.getVariables();
  assert.deepEqual(device.requests, [0x83, 0x87, 0x88, 0x89]);
  assert.equal(v.bytes, 8 + 126 + 4 + 2);
  assert.equal(v.errors, 0x40);
  assert.equal(v.programCounter, 7);
  assert.equal(v.scriptDone, true);
  assert.equal(v.performanceFlags, 0b101);
  assert.deepEqual(v.stack, [5, -2]);
  assert.deepEqual(v.callStack, [0x0123]);
  assert.equal(v.channels.length, CHANNELS);
  assert.deepEqual(v.channels[3], { position: 6000, target: 6000, speed: 0, accel: 0 });
});

test("a short GET_SERVO_SETTINGS reply is an error, not a wrong table", async () => {
  const device = fakeMini();
  const inner = device.controlTransferIn;
  device.controlTransferIn = async (setup, length) => {
    const r = await inner(setup, length);
    return setup.request === 0x87 ? { status: "ok", data: new DataView(r.data.buffer, 0, 120) } : r;
  };
  await assert.rejects(connect(device).getVariables(), /GET_SERVO_SETTINGS: 120 bytes, expected 126/);
});

test("factory settings read as the board's: 20 ms period, multiplier 1, all Servo", async () => {
  const maestro = connect(fakeMini());
  const s = await maestro.readSettings();
  assert.deepEqual(s.device.timing, { miniMaestroServoPeriod: 80000, servoMultiplier: 1 });
  assert.equal(maestro.model.timing.periodMs(s.device.timing), 20);
  assert.equal(s.device.enablePullups, undefined);
  assert.equal(s.channels.length, CHANNELS);
  assert.ok(s.channels.every((c) => c.mode === "Servo" && c.min === 62 && c.max === 125 && c.neutral === 6000));
});

test("modes are written two bits per channel, and Servo Multiplied keeps its target", async () => {
  const device = fakeMini();
  const maestro = connect(device);
  await maestro.readSettings();
  // REINITIALIZE turns targets off (the fake does too); the save sends back the servo's
  // target, and leaves off the channel whose mode changed.
  device.targets[2] = 6000;
  device.targets[13] = 7000;
  await maestro.saveMode(13, "Input");
  // Channel 13 is the second channel of CHANNEL_MODES_12_15 (parameter 15): Input = 3.
  assert.equal(device.param(15), 3 << 2);
  assert.equal(device.targets[2], 6000);
  assert.equal(device.targets[13], 0);
  await maestro.readSettings();
  await maestro.saveMode(1, "Servo Multiplied");
  assert.equal(device.param(12), 1 << 2);
  const s = await maestro.readSettings();
  assert.equal(s.channels[1].mode, "Servo Multiplied");
  assert.equal(s.channels[13].mode, "Input");
  // A Servo Multiplied channel is a servo: a later save sends its target back. An Input's
  // reading is never sent as a target.
  device.targets[1] = 5000;
  device.targets[13] = 512;
  await maestro.saveDeviceSettings(s.device);
  assert.equal(device.targets[1], 5000);
  assert.equal(device.targets[13], 0);
  assert.ok(!device.log.some(([r, , ch]) => r === 0x85 && ch === 13), "nothing sent to the Input");
  // After REINITIALIZE the variables are read once to clear stale performance flags.
  const i = device.requests.lastIndexOf(0x90);
  assert.equal(device.requests[i + 1], 0x83);
});

test("servo period and multiplier round-trip through their parameters", async () => {
  const device = fakeMini();
  const maestro = connect(device);
  const s = await maestro.readSettings();
  await maestro.saveDeviceSettings({ ...s.device, timing: { miniMaestroServoPeriod: 0x123456, servoMultiplier: 4 } });
  const t = (await maestro.readSettings()).device.timing;
  assert.deepEqual(t, { miniMaestroServoPeriod: 0x123456, servoMultiplier: 4 });
  assert.equal(device.param(26), 3);
});

test("a Mini 24 reads and writes ENABLE_PULLUPS, and settings files carry it", async () => {
  const device = fakeMini({ channels: 24, productId: 0x008c });
  const maestro = connect(device);
  const s = await maestro.readSettings();
  assert.equal(s.device.enablePullups, 0);
  await maestro.saveDeviceSettings({ ...s.device, enablePullups: 1 });
  assert.equal(device.param(21), 1);
  const file = settingsFromMaestro(await maestro.readSettings());
  assert.equal(file.enablePullups, true);
  assert.equal(settingsToMaestro(file, maestro.model).device.enablePullups, 1);
  assert.equal(settingsToMaestro({ ...file, enablePullups: undefined }, maestro.model).device.enablePullups, 0);
});

test("PWM: SET_PWM sends on time and period; off is target 0 on the PWM channel", async () => {
  const device = fakeMini(), sent = device.log;
  const maestro = connect(device);
  await maestro.setPwmSoon(2040, 4080);
  assert.deepEqual(sent, [[0x8a, 2040, 4080]]);
  // Only the latest of several quick changes is sent, and turning off cancels a queued one.
  sent.length = 0;
  const a = maestro.setPwmSoon(100, 4080), b = maestro.setPwmSoon(200, 4080);
  await Promise.all([a, b]);
  assert.deepEqual(sent, [[0x8a, 200, 4080]]);
  sent.length = 0;
  const c = maestro.setPwmSoon(300, 4080), off = maestro.disablePwm();
  await Promise.all([c, off]);
  assert.deepEqual(sent, [[0x85, 0, 12]]);
  await assert.rejects(maestro.setPwmSoon(5000, 4080), /on time must be 0–4080/);
  await assert.rejects(maestro.setPwmSoon(0, 20000), /period must be 1–16384/);
  await assert.rejects(connect({ ...device, productId: 0x0089 }).setPwmSoon(1, 4080), /has no PWM output/);
});
