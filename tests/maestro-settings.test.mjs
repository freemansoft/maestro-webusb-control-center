// Checks what web/maestro.js writes when settings are saved, against a fake Micro Maestro 6
// (fake-maestro.mjs) that keeps parameters byte by byte and turns targets off on REINITIALIZE,
// as the board does: the Micro's mode bits and status layout, each save's exact parameter
// writes, the targets sent back afterward, the unit encodings (maestro-settings.js), and the
// failure paths.
// Run from the repository root with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SERVO_FIELDS, HOME_POSITION, HOME_OFF, HOME_IGNORE, MODE_SETTINGS, encodeServoSettings, snapField,
  spbrgToBps, bpsToSpbrg, channelToSdkUnits, channelFromSdkUnits,
} from "../web/maestro-settings.js";
import { compileScript } from "../web/script-compiler.js";
import { fakeMicro, fakeMini, connect } from "./fake-maestro.mjs";

// The SET_PARAMETER writes in a device's log, as [id, size, value].
const paramWrites = (device) => device.log.filter(([r]) => r === 0x82).map(([, value, index]) => [index & 0xff, index >> 8, value]);
// The SET_TARGET requests in a device's log, as [channel, target].
const targetsSent = (device) => device.log.filter(([r]) => r === 0x85).map(([, value, ch]) => [ch, value]);
const block = (ch) => 30 + 9 * ch;

async function micro(options) {
  const device = fakeMicro(options), maestro = connect(device);
  await maestro.readSettings();
  return { device, maestro };
}

// ---- The Micro's modes and status ----

test("Micro modes: channels 0–3 use bits 0–3 and channels 4–5 bits 6–7 of IO_MASK_C and OUTPUT_MASK_C", async () => {
  const { device, maestro } = await micro();
  await maestro.saveMode(4, "Output");
  await maestro.readSettings();
  await maestro.saveMode(5, "Input");
  // IO set = not a servo; OUTPUT set as well = Output.
  assert.equal(device.param(16), 0xc0);
  assert.equal(device.param(17), 0x40);
  await maestro.readSettings();
  await maestro.saveMode(1, "Input");
  assert.equal(device.param(16), 0xc2);
  assert.equal(device.param(17), 0x40);
  const s = await maestro.readSettings();
  assert.deepEqual(s.channels.map((c) => c.mode), ["Servo", "Input", "Servo", "Servo", "Output", "Input"]);
  // Read straight from the masks, as the board stores them.
  device.setParam(16, 1, 0x84);
  device.setParam(17, 1, 0x04);
  assert.deepEqual((await maestro.readSettings()).channels.map((c) => c.mode), ["Servo", "Servo", "Output", "Servo", "Servo", "Input"]);
});

test("Micro status: the 140-byte GET_VARIABLES reply, field by field", async () => {
  const device = fakeMicro({ stack: [5, -2, 300], callStack: [0x0123, 0x0456], errors: 0x0102, programCounter: 0x0345,
    scriptDone: 1, speeds: [0, 0, 40], accels: [0, 0, 7] });
  device.targets[2] = 6000;
  device.targets[5] = 4000;
  const v = await connect(device).getVariables();
  assert.deepEqual(device.requests, [0x83]);
  assert.equal(v.bytes, 140);
  assert.equal(v.errors, 0x0102);
  assert.equal(v.programCounter, 0x0345);
  assert.deepEqual(v.stack, [5, -2, 300]);
  assert.deepEqual(v.callStack, [0x0123, 0x0456]);
  assert.equal(v.scriptDone, true);
  assert.equal(v.channels.length, 6);
  assert.deepEqual(v.channels[2], { position: 6000, target: 6000, speed: 40, accel: 7 });
  assert.deepEqual(v.channels[5], { position: 4000, target: 4000, speed: 0, accel: 0 });
  assert.deepEqual(v.channels[0], { position: 0, target: 0, speed: 0, accel: 0 });
});

test("Micro settings read: servo timing, script CRC, SCRIPT_DONE and each block", async () => {
  const device = fakeMicro();
  device.setParam(block(3) + 7, 1, 202);    // speed 100
  device.setParam(block(3) + 8, 1, 9);      // accel
  device.setParam(block(3), 2, 6400);       // home: go to 1600 µs
  const s = await connect(device).readSettings();
  assert.deepEqual(s.device.timing, { servosAvailable: 6, servoPeriod: 156 });
  assert.equal(s.scriptCrc, 0xdedc);
  assert.equal(s.scriptDone, true);
  device.setParam(24, 1, 0);
  assert.equal((await connect(device).readSettings()).scriptDone, false);
  assert.deepEqual(s.channels[3], { ch: 3, mode: "Servo", home: 6400, min: 62, max: 125, neutral: 6000, range: 15, speed: 202, accel: 9 });
});

// ---- Saves: what's written ----

test("device settings: each key goes to its parameter, then the Micro's timing", async () => {
  const { device, maestro } = await micro();
  const d = { serialMode: 3, spbrg: 1249, serialTimeout: 100, enableCrc: 1, neverSuspend: 0, deviceNumber: 20,
    miniSscOffset: 5, timing: { servosAvailable: 4, servoPeriod: 200 } };
  await maestro.saveDeviceSettings(d);
  assert.deepEqual(paramWrites(device), [[3, 1, 3], [4, 2, 1249], [6, 2, 100], [8, 1, 1], [9, 1, 0], [10, 1, 20], [25, 1, 5], [1, 1, 4], [2, 1, 200]]);
  const s = await maestro.readSettings();
  assert.deepEqual(s.device, d);
  assert.equal(maestro.model.timing.periodMs(s.device.timing), 200 * 256 * 4 / 12 / 1000);
});

test("device settings out of range are refused before anything is written", async () => {
  const { device, maestro } = await micro();
  const good = { serialMode: 0, spbrg: 0, serialTimeout: 0, enableCrc: 0, neverSuspend: 0, deviceNumber: 12,
    miniSscOffset: 0, timing: { servosAvailable: 6, servoPeriod: 156 } };
  device.log.length = 0;
  await assert.rejects(maestro.saveDeviceSettings({ ...good, deviceNumber: 128 }), /deviceNumber must be 0–127, not 128/);
  await assert.rejects(maestro.saveDeviceSettings({ ...good, serialMode: 4 }), /serialMode must be 0–3/);
  await assert.rejects(maestro.saveDeviceSettings({ ...good, miniSscOffset: 255 }), /miniSscOffset must be 0–254/);
  await assert.rejects(maestro.saveDeviceSettings({ ...good, timing: { servosAvailable: 7, servoPeriod: 156 } }), /servos available must be 1–6, not 7/);
  assert.deepEqual(device.log, []);
});

test("a channel's settings block: its seven values at 30 + 9 × channel", async () => {
  const { device, maestro } = await micro();
  const raw = encodeServoSettings({ min: 992, max: 2000, neutral: 1500, range: 476.25, speed: 100, accel: 5 }, HOME_OFF);
  assert.deepEqual(raw, { home: 0, min: 62, max: 125, neutral: 6000, range: 15, speed: 202, accel: 5 });
  await maestro.saveChannelSettings(1, raw);
  const b = block(1);
  assert.deepEqual(paramWrites(device), [[b, 2, 0], [b + 2, 1, 62], [b + 3, 1, 125], [b + 4, 2, 6000], [b + 6, 1, 15], [b + 7, 1, 202], [b + 8, 1, 5]]);
  const c = (await maestro.readSettings()).channels[1];
  assert.equal(SERVO_FIELDS.find((f) => f.key === "speed").decode(c.speed), 100);
  assert.equal(c.accel, 5);
  // Saving only the home writes only the home.
  device.log.length = 0;
  await maestro.saveHome(2, 6400);
  assert.deepEqual(paramWrites(device), [[block(2), 2, 6400]]);
});

test("encodeServoSettings refuses what can't be stored or makes no sense", () => {
  const ok = { min: 992, max: 2000, neutral: 1500, range: 476.25, speed: 0, accel: 0 };
  assert.throws(() => encodeServoSettings({ ...ok, min: 2000, max: 992 }, HOME_OFF), /min must be below max/);
  assert.throws(() => encodeServoSettings({ ...ok, neutral: 2500 }, HOME_OFF), /neutral must be between min and max/);
  assert.throws(() => encodeServoSettings({ ...ok, speed: 5000 }, HOME_OFF), /speed must be 0–3968/);
  assert.throws(() => encodeServoSettings({ ...ok, accel: Number.NaN }, HOME_OFF), /accel must be 0–255/);
  assert.throws(() => encodeServoSettings(ok, 9000), /the home position must be between min and max/);
  assert.throws(() => encodeServoSettings(ok, -1), /home is not set/);
  assert.equal(encodeServoSettings(ok, HOME_IGNORE).home, HOME_IGNORE);
  assert.equal(encodeServoSettings(ok, 6400).home, 6400);
});

test("changing mode stores Pololu's settings for that mode", async () => {
  const { device, maestro } = await micro();
  await maestro.saveMode(4, "Input");
  const read = (ch) => maestro.readSettings().then((s) => s.channels[ch]);
  const settingsOf = ({ home, min, max, neutral, range, speed, accel }) => ({ home, min, max, neutral, range, speed, accel });
  assert.deepEqual(settingsOf(await read(4)), { home: 1, min: 0, max: 16, neutral: 1024, range: 15, speed: 0, accel: 0 });
  assert.deepEqual(MODE_SETTINGS.Input, { home: 1, min: 0, max: 16, neutral: 1024, range: 15, speed: 0, accel: 0 });
  await maestro.saveMode(5, "Output");
  assert.deepEqual(settingsOf(await read(5)), { home: 0, min: 62, max: 125, neutral: 6000, range: 15, speed: 0, accel: 0 });
  // Overrides replace the defaults: an Output that starts high.
  await maestro.saveMode(3, "Output", { home: 8000 });
  assert.equal((await read(3)).home, 8000);
  // Channels 3 and 5 are Outputs, 4 an Input: all three set in IO, only the Outputs in OUTPUT.
  assert.equal(device.param(16), 0xc8);
  assert.equal(device.param(17), 0x88);
});

// ---- Saves: targets sent back afterward ----

test("after a save, servos that were on get their targets back, held to the new limits", async () => {
  const { device, maestro } = await micro();
  await maestro.saveMode(3, "Input");
  await maestro.readSettings();
  device.targets.splice(0, 6, 7000, 0, 5000, 600, 6000, 4500);   // channel 1 off, channel 3 an Input's reading
  device.log.length = 0;
  // Channel 0's max comes down to 6400: its target is sent back as 6400.
  await maestro.saveChannelSettings(0, encodeServoSettings({ min: 992, max: 1600, neutral: 1500, range: 476.25, speed: 0, accel: 0 }, HOME_OFF));
  assert.deepEqual(targetsSent(device), [[0, 6400], [2, 5000], [4, 6000], [5, 4500]]);
  assert.deepEqual(device.targets, [6400, 0, 5000, 0, 6000, 4500]);
  // The channel whose mode changes is left off.
  device.log.length = 0;
  await maestro.saveMode(4, "Output");
  assert.deepEqual(targetsSent(device), [[0, 6400], [2, 5000], [5, 4500]]);
  assert.equal(device.targets[4], 0);
});

test("when the script runs at startup, a save sends no targets back: reinitializing starts the script, which sets its own", async () => {
  const { device, maestro } = await micro();
  device.targets[0] = 6000;
  device.log.length = 0;
  await maestro.saveScriptRunsAtStartup(true);
  assert.deepEqual(targetsSent(device), []);
  assert.equal(maestro.settings.scriptDone, false);
  device.targets[0] = 6000;
  await maestro.saveDeviceSettings({ ...maestro.settings.device, deviceNumber: 20 });
  assert.deepEqual(targetsSent(device), []);
  assert.equal(device.targets[0], 0);
  // Turned off again, the script doesn't start, so targets are sent back as usual.
  device.targets[0] = 6000;
  await maestro.saveScriptRunsAtStartup(false);
  assert.deepEqual(targetsSent(device), [[0, 6000]]);
  assert.equal((await maestro.readSettings()).scriptDone, true);
});

test("saveAll writes device settings, every block and the modes, and sends targets back unless the mode changed", async () => {
  const { device, maestro } = await micro();
  const s = maestro.settings;
  const channels = s.channels.map(({ ch, ...c }) => c);
  channels[3] = { ...MODE_SETTINGS.Output, mode: "Output" };
  channels[1] = { ...channels[1], min: 70 };
  const d = { ...s.device, deviceNumber: 30 };
  device.targets.splice(0, 6, 6000, 4000, 0, 6000, 7000, 0);
  device.log.length = 0;
  await maestro.saveAll(d, channels);
  const writes = paramWrites(device);
  assert.deepEqual(writes.slice(0, 9).map(([id]) => id), [3, 4, 6, 8, 9, 10, 25, 1, 2]);
  assert.deepEqual(writes[5], [10, 1, 30]);
  assert.equal(writes.length, 9 + 6 * 7 + 2);
  assert.deepEqual(writes.slice(-2), [[16, 1, 0x08], [17, 1, 0x08]]);
  assert.deepEqual(writes.find(([id]) => id === block(1) + 2), [block(1) + 2, 1, 70]);
  // Channel 1's new min is 70 × 64 = 4480: its target 4000 comes back as 4480. Channel 3 became
  // an Output, so it stays off.
  assert.deepEqual(targetsSent(device), [[0, 6000], [1, 4480], [4, 7000]]);
  const after = await maestro.readSettings();
  assert.equal(after.channels[3].mode, "Output");
  assert.equal(after.device.deviceNumber, 30);
});

test("saveAll refuses the wrong number of channels or a mode the model lacks, writing nothing", async () => {
  const { device, maestro } = await micro();
  const channels = maestro.settings.channels.map(({ ch, ...c }) => c);
  device.log.length = 0;
  await assert.rejects(maestro.saveAll(maestro.settings.device, channels.slice(1)), /expected 6 channels, got 5; nothing written/);
  await assert.rejects(maestro.saveAll(maestro.settings.device, channels.map((c, i) => (i === 2 ? { ...c, mode: "Servo Multiplied" } : c))),
    /Micro Maestro 6 has no Servo Multiplied mode; nothing written/);
  await assert.rejects(maestro.saveAll({ ...maestro.settings.device, deviceNumber: 200 }, channels), /deviceNumber must be 0–127/);
  assert.deepEqual(device.log, []);
});

// ---- Units ----

test("speed is stored as mantissa × 2^exponent, so large speeds lose their low bits", () => {
  const speed = SERVO_FIELDS.find((f) => f.key === "speed");
  for (const [v, stored, back] of [[0, 0, 0], [31, 248, 31], [32, 129, 32], [100, 202, 100], [101, 202, 100], [3968, 255, 3968]]) {
    assert.equal(speed.encode(v), stored, `encode ${v}`);
    assert.equal(speed.decode(stored), back, `decode ${stored}`);
  }
  assert.equal(snapField(speed, 101), 100);
  assert.equal(snapField(speed, 9999), 3968);
});

test("the other fields' units, and snapping to what can be stored", () => {
  const field = (key) => SERVO_FIELDS.find((f) => f.key === key);
  assert.equal(field("min").encode(992), 62);
  assert.equal(field("min").decode(62), 992);
  assert.equal(field("neutral").encode(1500), 6000);
  assert.equal(field("range").encode(476.25), 15);
  assert.equal(field("range").decode(15), 476.25);
  assert.equal(snapField(field("min"), 1000), 1008);       // 62.5 units rounds to 63
  assert.equal(snapField(field("min"), 5000), 4080);
  assert.equal(snapField(field("neutral"), 1500.1), 1500);
  assert.equal(HOME_POSITION.encode(1600), 6400);
});

test("fixed baud rate as SPBRG: 9600 is 1249, as measured; others round", () => {
  assert.equal(bpsToSpbrg(9600), 1249);
  assert.equal(spbrgToBps(1249), 9600);
  assert.equal(bpsToSpbrg(115200), 103);
  assert.equal(spbrgToBps(103), 115385);
  assert.equal(bpsToSpbrg(0), 0);
  assert.equal(spbrgToBps(0), 0);
  assert.ok(bpsToSpbrg(150) > 0xffff, "too low to store");
});

test("channel settings in the SDK's units, and back, with notes for rounding", () => {
  const stored = { mode: "Servo", home: 6400, min: 62, max: 125, neutral: 6000, range: 15, speed: 202, accel: 9 };
  const sdk = channelToSdkUnits(stored);
  assert.deepEqual(sdk, { mode: "Servo", homeMode: "goto", home: 6400, min: 3968, max: 8000, neutral: 6000, range: 1905, speed: 100, acceleration: 9 });
  const notes = [];
  const { mode, ...rest } = stored;
  assert.deepEqual(channelFromSdkUnits(sdk, notes), rest);
  assert.deepEqual(notes, []);
  assert.deepEqual(channelToSdkUnits({ ...stored, home: HOME_OFF }), { ...sdk, homeMode: "off", home: 0 });
  assert.deepEqual(channelToSdkUnits({ ...stored, home: HOME_IGNORE }), { ...sdk, homeMode: "ignore", home: 0 });
  assert.equal(channelFromSdkUnits({ ...sdk, homeMode: "ignore", home: 0 }).home, HOME_IGNORE);

  const rounded = [];
  const r = channelFromSdkUnits({ ...sdk, min: 4000, range: 2000, speed: 101 }, rounded);
  assert.deepEqual([r.min, r.range, r.speed], [63, 16, 202]);
  assert.deepEqual(rounded, ["min 4000 is stored as 4032", "range 2000 is stored as 2032", "speed 101 is stored as 100"]);

  assert.throws(() => channelFromSdkUnits({ ...sdk, min: 8000, max: 3968 }), /min must be below max/);
  assert.throws(() => channelFromSdkUnits({ ...sdk, neutral: 40000 }), /neutral must be a whole number 0–32440/);
  assert.throws(() => channelFromSdkUnits({ ...sdk, acceleration: 256 }), /acceleration must be a whole number 0–255/);
  assert.throws(() => channelFromSdkUnits({ ...sdk, homeMode: "goto", home: 1 }), /home must be a whole number 2–32440/);
  assert.throws(() => channelFromSdkUnits({ ...sdk, homeMode: "later" }), /home mode must be off, ignore or goto, not later/);
});

// ---- Failures, and sending targets ----

test("a setting that doesn't read back is an error, and targets are still sent back", async () => {
  const { device, maestro } = await micro();
  const out = device.controlTransferOut;
  // The board ignores writes to parameter 10.
  device.controlTransferOut = (setup, data) =>
    setup.request === 0x82 && (setup.index & 0xff) === 10 ? Promise.resolve({ status: "ok", bytesWritten: 0 }) : out(setup, data);
  device.targets[0] = 6000;
  await assert.rejects(maestro.saveDeviceSettings({ ...maestro.settings.device, deviceNumber: 20 }), /parameter 10 read back 0, expected 20/);
  assert.equal(device.targets[0], 6000);
});

test("a transfer that doesn't succeed is an error", async () => {
  const { device, maestro } = await micro();
  const out = device.controlTransferOut, inn = device.controlTransferIn;
  device.controlTransferOut = (setup, data) => (setup.request === 0x85 ? Promise.resolve({ status: "stall" }) : out(setup, data));
  await assert.rejects(maestro.setTargetSoon(0, 6000), /request 0x85: stall/);
  device.controlTransferOut = (setup, data) =>
    setup.request === 0xa1 ? Promise.resolve({ status: "ok", bytesWritten: 8 }) : out(setup, data);
  await assert.rejects(maestro.uploadScript(compileScript("1 2 plus")), /request 0xA1: wrote 8 of 16 bytes/);
  device.controlTransferOut = out;
  device.controlTransferIn = (setup, length) => (setup.request === 0x83 ? Promise.resolve({ status: "babble" }) : inn(setup, length));
  await assert.rejects(maestro.getVariables(), /request 0x83: babble/);
});

test("upload checks SCRIPT_CRC reads back", async () => {
  const { device, maestro } = await micro();
  const out = device.controlTransferOut;
  device.controlTransferOut = (setup, data) =>
    setup.request === 0x82 && (setup.index & 0xff) === 22 ? Promise.resolve({ status: "ok", bytesWritten: 0 }) : out(setup, data);
  await assert.rejects(maestro.uploadScript(compileScript("1 2 plus")), /SCRIPT_CRC read back 0xDEDC, expected 0x/);
});

test("setTargetSoon sends only the latest target per channel, and a failure drops what's waiting", async () => {
  const { device, maestro } = await micro();
  device.log.length = 0;
  const sends = [maestro.setTargetSoon(0, 4000), maestro.setTargetSoon(1, 5000), maestro.setTargetSoon(0, 6000), maestro.setTargetSoon(2, 7000)];
  await Promise.all(sends);
  assert.deepEqual(targetsSent(device), [[0, 6000], [1, 5000], [2, 7000]]);

  const out = device.controlTransferOut;
  device.controlTransferOut = (setup, data) => (setup.request === 0x85 ? Promise.resolve({ status: "stall" }) : out(setup, data));
  const failing = [maestro.setTargetSoon(3, 4000), maestro.setTargetSoon(4, 4000)];
  for (const p of failing) await assert.rejects(p, /stall/);
  device.controlTransferOut = out;
  device.log.length = 0;
  await maestro.setTargetSoon(5, 4500);
  assert.deepEqual(targetsSent(device), [[5, 4500]], "channel 4's target was dropped with the failure");
});

test("a Mini's upload puts the subroutine table at block 512 and allows 8192 bytes", async () => {
  const device = fakeMini(), maestro = connect(device);
  const compiled = compileScript("begin 4000 frame repeat\nsub frame 0 servo 500 delay return", { mini: true });
  await maestro.uploadScript(compiled);
  const writes = device.log.filter(([r]) => r === 0xa1).map(([, , i]) => i);
  assert.deepEqual(writes.slice(0, 16), Array.from({ length: 16 }, (_, i) => 512 + i));
  assert.deepEqual(writes.slice(16), Array.from({ length: Math.ceil((compiled.bytecode.length + 1) / 16) }, (_, i) => i));
  const frame = compiled.subroutines[0].address;
  assert.deepEqual([...device.flash.slice(8192, 8194)], [frame & 0xff, frame >> 8]);
  // 1025 bytes is too big for the Micro but fits a Mini.
  device.log.length = 0;
  await maestro.uploadScript(compileScript("begin " + "dup ".repeat(1022) + "repeat", { mini: true }));
  assert.equal(device.param(22, 2), compileScript("begin " + "dup ".repeat(1022) + "repeat", { mini: true }).crc);
});

test("operations that need the model refuse a Maestro this app doesn't know", async () => {
  const device = { ...fakeMicro(), productId: 0x1234 };
  const maestro = connect(device);
  await assert.rejects(maestro.readSettings(), /isn't supported/);
  await assert.rejects(maestro.uploadScript(compileScript("1")), /isn't supported/);
  assert.deepEqual(device.requests, []);
});
