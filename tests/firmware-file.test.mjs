// Checks web/firmware-file.js: reading Pololu's firmware files and deciding whether one may be
// sent to a Maestro. Run with:  node --test
// Pololu's own files aren't in the repository (.gitignore keeps *.pgm out), so these tests
// build files in the same layout; the last test reads Pololu's files too if they're in the
// repository root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { readFirmwareFile, checkFirmwareFor, versionNumber, newerReleases } from "../web/firmware-file.js";
import micro from "../web/models/micro-maestro-6.js";
import mini12 from "../web/models/mini-maestro-12.js";
import mini18 from "../web/models/mini-maestro-18.js";
import mini24 from "../web/models/mini-maestro-24.js";

// One Intel HEX record, checksum included.
function record(address, type, data) {
  const b = [data.length, address >> 8, address & 0xff, type, ...data];
  b.push((0x100 - (b.reduce((s, x) => s + x, 0) & 0xff)) & 0xff);
  return ":" + b.map(x => x.toString(16).padStart(2, "0")).join("");
}
const bytes16 = (seed) => Array.from({ length: 16 }, (_, i) => (seed * 31 + i * 7) & 0xff);

// A file laid out as Pololu's: the FFFF record, data from lo to end, end of file, CRLF.
function firmware(lo, end, { header = true, eof = true, lines = null } = {}) {
  const out = header ? [record(0xffff, 0, bytes16(1))] : [];
  for (let a = lo; a < end; a += 16) out.push(record(a, 0, bytes16(a)));
  if (eof) out.push(":00000001FF");
  return new TextEncoder().encode((lines ? lines(out) : out).join("\r\n") + "\r\n");
}
const MICRO = () => firmware(0x1000, 0x1100);
const MINI = () => firmware(0x2000, 0x2100);

test("a well-formed Mini 18 file", () => {
  const f = readFirmwareFile(MINI(), "usc03b_v1.03.pgm");
  assert.deepEqual(f.errors, []);
  assert.deepEqual([f.code, f.version, f.family], ["usc03b", "1.03", "usc03"]);
  assert.deepEqual([f.records, f.dataBytes, f.lo, f.end], [18, 256, 0x2000, 0x2100]);
});

test("the file name says which Maestro and version", () => {
  assert.equal(readFirmwareFile(MICRO(), "USC02A_v1.04.pgm").code, "usc02a");
  assert.equal(readFirmwareFile(MINI(), "usc03c_v1.03 (1).pgm").code, "usc03c");   // saved twice
  const renamed = readFirmwareFile(MINI(), "maestro-firmware.pgm");
  assert.equal(renamed.code, null);
  assert.match(renamed.errors[0], /isn't one of Pololu's firmware file names/);
});

test("a name for one family and addresses for the other", () => {
  const f = readFirmwareFile(MICRO(), "usc03b_v1.03.pgm");
  assert.equal(f.family, "usc02");
  assert.match(f.errors.join(), /name says Mini Maestro 18, but the file's addresses are the Micro Maestro's/);
});

test("broken files", () => {
  const read = (lines) => readFirmwareFile(firmware(0x2000, 0x2040, { lines }), "usc03b_v1.03.pgm").errors.join(" ");
  assert.match(read(l => l.map((x, i) => i === 2 ? x.slice(0, -2) + "00" : x)), /line 3: wrong checksum/);
  assert.match(read(l => l.map((x, i) => i === 2 ? x.slice(0, 21) : x)), /line 3: says 16 data bytes but has/);
  assert.match(read(l => l.map((x, i) => i === 2 ? "hello" : x)), /line 3 isn't an Intel HEX record/);
  assert.match(read(l => [...l.slice(0, 2), record(0, 4, [0, 1]), ...l.slice(2)]), /record type 4/);
  assert.match(read(l => [...l, record(0x2100, 0, bytes16(9))]), /after the end-of-file record/);
  assert.match(readFirmwareFile(firmware(0x2000, 0x2040, { eof: false }), "usc03b_v1.03.pgm").errors.join(), /no end-of-file record/);
  assert.match(readFirmwareFile(firmware(0x2000, 0x2040, { header: false }), "usc03b_v1.03.pgm").errors.join(), /record at address FFFF/);
  assert.match(readFirmwareFile(firmware(0x0800, 0x0900), "usc03b_v1.03.pgm").errors.join(), /neither the Micro nor the Mini/);
  assert.match(readFirmwareFile(new TextEncoder().encode("<html>not found</html>"), "usc03b_v1.03.pgm").errors.join(), /isn't an Intel HEX record/);
  assert.equal(readFirmwareFile(new Uint8Array(), "usc03b_v1.03.pgm").errors.length, 1);   // an empty file
});

test("each model takes only its own file", () => {
  const mini = (code) => readFirmwareFile(MINI(), `${code}_v1.03.pgm`);
  assert.deepEqual(checkFirmwareFor(mini18, mini("usc03b"), "1.02").errors, []);
  assert.deepEqual(checkFirmwareFor(mini12, mini("usc03a"), "1.02").errors, []);
  assert.deepEqual(checkFirmwareFor(mini24, mini("usc03c"), "1.02").errors, []);
  assert.deepEqual(checkFirmwareFor(micro, readFirmwareFile(MICRO(), "usc02a_v1.04.pgm"), "1.03").errors, []);
  const wrong = checkFirmwareFor(mini18, mini("usc03c"), "1.02").errors;
  assert.match(wrong.join(), /for the Mini Maestro 24 \(usc03c\)\. The Mini Maestro 18 needs usc03b/);
  assert.match(checkFirmwareFor(micro, mini("usc03b"), "1.02").errors.join(), /Micro Maestro 6 needs usc02a/);
});

test("newer, the same and older versions", () => {
  const f = readFirmwareFile(MINI(), "usc03b_v1.03.pgm");
  assert.deepEqual(checkFirmwareFor(mini18, f, "1.02"), { errors: [], same: false, newer: true });
  const same = checkFirmwareFor(mini18, f, "1.03");
  assert.match(same.errors.join(), /already has 1\.03/);
  assert.deepEqual(checkFirmwareFor(mini18, f, "1.03", { reinstall: true }), { errors: [], same: true, newer: false });
  assert.match(checkFirmwareFor(mini18, f, "1.04").errors.join(), /older than the 1\.04/);
  // A Maestro already in its bootloader: the installed version isn't known.
  assert.deepEqual(checkFirmwareFor(mini18, f, null), { errors: [], same: false, newer: false });
});

test("versions compare as numbers", () => {
  assert.equal(versionNumber("1.03"), 103);
  assert.ok(versionNumber("1.10") > versionNumber("1.09"));
  assert.ok(Number.isNaN(versionNumber("1.3")));
});

test("every model knows its firmware file", () => {
  assert.deepEqual([micro, mini12, mini18, mini24].map(m => m.firmware.code), ["usc02a", "usc03a", "usc03b", "usc03c"]);
});

// Pololu's latest files, if they've been copied into the repository root.
for (const [name, model] of [["usc02a_v1.04.pgm", micro], ["usc03a_v1.03.pgm", mini12],
                              ["usc03b_v1.03.pgm", mini18], ["usc03c_v1.03.pgm", mini24]]) {
  const path = new URL(`../${name}`, import.meta.url);
  test(`Pololu's ${name}`, { skip: !existsSync(path) && "not in the repository root" }, () => {
    const f = readFirmwareFile(readFileSync(path), name);
    assert.deepEqual(f.errors, []);
    assert.equal(f.version, model.firmware.latest);
    assert.deepEqual(checkFirmwareFor(model, f, "1.02").errors, []);
  });
}

test("the releases newer than a Maestro's firmware", () => {
  const versions = (model, installed) => newerReleases(model, installed).map(r => r.version);
  assert.deepEqual(versions(mini18, "1.02"), ["1.03"]);
  assert.deepEqual(versions(mini18, "1.00"), ["1.02", "1.03"]);   // 1.01 was for the Micro only
  assert.deepEqual(versions(micro, "1.02"), ["1.03", "1.04"]);
  assert.deepEqual(versions(micro, "1.04"), []);
  assert.deepEqual(versions(mini24, "1.03"), []);
});
