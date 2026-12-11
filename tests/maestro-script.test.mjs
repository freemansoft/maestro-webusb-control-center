// Checks the script upload and run requests in web/maestro.js against a fake Micro Maestro 6
// (fake-maestro.mjs) that keeps its script memory and parameters the way the SDK describes.
// Run from the repository root with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { compileScript } from "../web/script-compiler.js";
import { fakeMicro, connect } from "./fake-maestro.mjs";

const SCRIPT = "begin 4000 frame 8000 frame repeat\nsub frame 0 servo 500 delay return";

test("upload writes the table and code, sets SCRIPT_CRC and reinitializes", async () => {
  const device = fakeMicro(), maestro = connect(device);
  const compiled = compileScript(SCRIPT, { mini: false });
  await maestro.uploadScript(compiled);

  const requests = device.log.map(([r]) => r);
  assert.deepEqual(requests.slice(0, 2), [0xa2, 0xa0]);                 // stop, erase
  assert.deepEqual(device.log[0], [0xa2, 1, 0]);
  const writes = device.log.filter(([r]) => r === 0xa1).map(([, , index]) => index);
  const codeBlocks = Math.ceil((compiled.bytecode.length + 1) / 16);
  assert.deepEqual(writes, [...Array.from({ length: 16 }, (_, i) => 64 + i), ...Array.from({ length: codeBlocks }, (_, i) => i)]);
  assert.deepEqual(requests.slice(-2), [0x82, 0x90]);                   // SCRIPT_CRC, reinitialize
  assert.deepEqual(device.log.at(-2), [0x82, compiled.crc, (2 << 8) | 22]);

  // Flash: code, then QUIT, then erased; table entry 0 is frame's address, the rest 0xFF.
  const n = compiled.bytecode.length;
  assert.deepEqual([...device.flash.slice(0, n)], [...compiled.bytecode]);
  assert.equal(device.flash[n], 0x00);
  assert.ok(device.flash.slice(n + 1, 1024).every((b) => b === 0xff));
  const table = device.flash.slice(1024, 1024 + 256);
  const frame = compiled.subroutines[0].address;
  assert.deepEqual([...table.slice(0, 2)], [frame & 0xff, frame >> 8]);
  assert.ok(table.slice(2).every((b) => b === 0xff));
  assert.equal(device.param(22, 2), compiled.crc);
});

test("a full-size script gets no QUIT", async () => {
  const device = fakeMicro(), maestro = connect(device);
  const source = "begin " + "dup ".repeat(1021) + "repeat";     // 1021 + 3 = 1024 bytes
  const compiled = compileScript(source, { mini: false });
  assert.equal(compiled.bytecode.length, 1024);
  await maestro.uploadScript(compiled);
  assert.deepEqual([...device.flash.slice(0, 1024)], [...compiled.bytecode]);
  // A QUIT would need a 65th code block, at index 64: where the subroutine table starts, so
  // the table written first would be overwritten. Only the table's 16 blocks go there.
  const writes = device.log.filter(([r]) => r === 0xa1).map(([, , i]) => i);
  assert.deepEqual(writes, [...Array.from({ length: 16 }, (_, i) => 64 + i), ...Array.from({ length: 64 }, (_, i) => i)]);
  assert.ok(device.flash.slice(1024, 1024 + 256).every((b) => b === 0xff), "the (empty) table is intact");
});

test("upload refuses scripts that don't fit, before erasing anything", async () => {
  const device = fakeMicro(), maestro = connect(device);
  await assert.rejects(maestro.uploadScript(compileScript("begin " + "dup ".repeat(1022) + "repeat")), /1025 bytes/);
  await assert.rejects(maestro.uploadScript(compileScript("1 2 plus", { mini: true })), /Mini/);
  assert.deepEqual(device.log, []);
});

test("start, stop, step and restart", async () => {
  const device = fakeMicro(), maestro = connect(device);
  await maestro.startScript();
  await maestro.stopScript();
  await maestro.stepScript();
  await maestro.restartScript();
  await maestro.restartScript(3);
  await maestro.restartScript(5, -2);
  assert.deepEqual(device.log, [
    [0xa2, 0, 0], [0xa2, 1, 0], [0xa2, 2, 0],
    [0xa5, 0, 0], [0xa2, 0, 0],
    [0xa3, 0, 3], [0xa2, 0, 0],
    [0xa4, 0xfffe, 5], [0xa2, 0, 0],
  ]);
  await assert.rejects(maestro.restartScript(128), /0–127/);
  await assert.rejects(maestro.restartScript(0, 32768), /-32768–32767/);
  await assert.rejects(maestro.restartScript(0, -32769), /-32768–32767/);
  await assert.rejects(maestro.restartScript(0, 1.5), /-32768–32767/);
  assert.equal(device.log.length, 9, "a refused restart sends nothing");
});

test("run at startup writes SCRIPT_DONE (0 runs it), reinitializes and reads it back", async () => {
  const device = fakeMicro(), maestro = connect(device);
  // As after readSettings(): saving settings looks up each channel to resend its target.
  maestro.settings = { channels: Array.from({ length: 6 }, (_, ch) => ({ ch, mode: "Servo", min: 62, max: 125 })) };
  await maestro.saveScriptRunsAtStartup(true);
  assert.deepEqual(device.log.map((r) => r.slice(0, 3)), [[0x82, 0, (1 << 8) | 24], [0x90, 0, 0]]);
  assert.equal(device.param(24), 0);
  device.log.length = 0;
  await maestro.saveScriptRunsAtStartup(false);
  assert.deepEqual(device.log.map((r) => r.slice(0, 3)), [[0x82, 1, (1 << 8) | 24], [0x90, 0, 0]]);
  assert.equal(device.param(24), 1);
});

test("hasScript compares SCRIPT_CRC", async () => {
  const device = fakeMicro(), maestro = connect(device);
  const compiled = compileScript(SCRIPT);
  maestro.settings = { scriptCrc: 0xdedc };
  assert.equal(maestro.hasScript(compiled), false);
  await maestro.uploadScript(compiled);
  assert.equal(maestro.hasScript(compiled), true);
});
