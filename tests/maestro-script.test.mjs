// Checks the script upload and run requests in web/maestro.js against a fake Micro Maestro 6
// that keeps its script memory and parameters the way the SDK describes (no board needed).
// Run from the repository root with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { Maestro } from "../web/maestro.js";
import { compileScript } from "../web/script-compiler.js";

// A fake WebUSB device: 1024 bytes of script, a 256-byte subroutine table at block 64, and
// a few parameters. Every out request is recorded as [request, value, index, data?].
function fakeMicro() {
  const flash = new Uint8Array((64 + 16) * 16).fill(0xff);
  const params = new Map([[22, 0xdedc], [24, 1]]);
  const log = [];
  return {
    flash, params, log,
    productId: 0x0089, serialNumber: "test",
    async controlTransferIn({ request, index }, length) {
      // GET_VARIABLES: 140 zero bytes (the Micro's length); every target 0, so nothing is resent.
      if (request === 0x83) return { status: "ok", data: new DataView(new ArrayBuffer(140)) };
      if (request !== 0x81) throw new Error(`unexpected in request 0x${request.toString(16)}`);
      const size = index === 22 ? 2 : 1, v = new DataView(new ArrayBuffer(size));
      size === 2 ? v.setUint16(0, params.get(index) ?? 0, true) : v.setUint8(0, params.get(index) ?? 0);
      return { status: "ok", data: v };
    },
    async controlTransferOut({ request, value, index }, data) {
      log.push(data ? [request, value, index, [...data]] : [request, value, index]);
      if (request === 0xa0) flash.fill(0xff);
      if (request === 0xa1) {
        assert.equal(data.length, 16);
        flash.set(data, index * 16);
      }
      if (request === 0x82) params.set(index & 0xff, value);
      return { status: "ok", bytesWritten: data ? data.length : 0 };
    },
  };
}

const SCRIPT = "begin 4000 frame 8000 frame repeat\nsub frame 0 servo 500 delay return";

test("upload writes the table and code, sets SCRIPT_CRC and reinitializes", async () => {
  const device = fakeMicro(), maestro = new Maestro(device, { log: () => {} });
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
  assert.equal(device.params.get(22), compiled.crc);
});

test("a full-size script gets no QUIT", async () => {
  const device = fakeMicro(), maestro = new Maestro(device, { log: () => {} });
  const source = "begin " + "dup ".repeat(1021) + "repeat";     // 1021 + 3 = 1024 bytes
  const compiled = compileScript(source, { mini: false });
  assert.equal(compiled.bytecode.length, 1024);
  await maestro.uploadScript(compiled);
  assert.deepEqual([...device.flash.slice(0, 1024)], [...compiled.bytecode]);
  assert.equal(device.log.filter(([r, , i]) => r === 0xa1 && i < 64).length, 64);
});

test("upload refuses scripts that don't fit, before erasing anything", async () => {
  const device = fakeMicro(), maestro = new Maestro(device, { log: () => {} });
  await assert.rejects(maestro.uploadScript(compileScript("begin " + "dup ".repeat(1022) + "repeat")), /1025 bytes/);
  await assert.rejects(maestro.uploadScript(compileScript("1 2 plus", { mini: true })), /Mini/);
  assert.deepEqual(device.log, []);
});

test("start, stop, step and restart", async () => {
  const device = fakeMicro(), maestro = new Maestro(device, { log: () => {} });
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
  const device = fakeMicro(), maestro = new Maestro(device, { log: () => {} });
  // As after readSettings(): saving settings looks up each channel to resend its target.
  maestro.settings = { channels: Array.from({ length: 6 }, (_, ch) => ({ ch, mode: "Servo", min: 62, max: 125 })) };
  await maestro.saveScriptRunsAtStartup(true);
  assert.deepEqual(device.log.map((r) => r.slice(0, 3)), [[0x82, 0, (1 << 8) | 24], [0x90, 0, 0]]);
  assert.equal(device.params.get(24), 0);
  device.log.length = 0;
  await maestro.saveScriptRunsAtStartup(false);
  assert.deepEqual(device.log.map((r) => r.slice(0, 3)), [[0x82, 1, (1 << 8) | 24], [0x90, 0, 0]]);
  assert.equal(device.params.get(24), 1);
});

test("hasScript compares SCRIPT_CRC", async () => {
  const device = fakeMicro(), maestro = new Maestro(device, { log: () => {} });
  const compiled = compileScript(SCRIPT);
  maestro.settings = { scriptCrc: 0xdedc };
  assert.equal(maestro.hasScript(compiled), false);
  await maestro.uploadScript(compiled);
  assert.equal(maestro.hasScript(compiled), true);
});
