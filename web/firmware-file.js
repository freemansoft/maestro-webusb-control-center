// Pololu's Maestro firmware files (.pgm), checked before anything is erased. No USB or page code.
//
// A file is Intel HEX text: one record per line, ":" then hex bytes (count, address, type, data,
// checksum). Pololu's start with a 16-byte record at address 0xFFFF (not flash: its purpose is
// unknown), then 16-byte data records, then the end-of-file record :00000001FF. The data is
// encrypted, and the bootloader decrypts it, so the page sends the file exactly as it is and
// can't look inside. What it can check: every record is well formed, the addresses are the ones
// the Maestro's family writes, and the file name says which Maestro and version it is.
// docs/maestro-usb-protocol.md has the details.

// The flash each family's files write, from Pololu's latest files: [first address, end].
// The bootloader sits below these (4 KB on the Micro, 8 KB on the Minis).
const FAMILIES = {
  usc02: { name: "the Micro Maestro", lo: 0x1000, end: 0x4000 },
  usc03: { name: "the Mini Maestros", lo: 0x2000, end: 0x8000 },
};
// Which Maestro each file is for (user's guide 4.f).
export const FIRMWARE_CODES = {
  usc02a: "Micro Maestro 6", usc03a: "Mini Maestro 12", usc03b: "Mini Maestro 18", usc03c: "Mini Maestro 24",
};
// Each firmware version and what it changed, from Pololu's user's guide 4.f.
export const FIRMWARE_RELEASES = [
  { version: "1.00", models: "all Maestros", date: "", text: "The original firmware." },
  { version: "1.01", models: "the Micro Maestro only", date: "2009-11-19",
    text: "Servos set to Ignore behave correctly at startup." },
  { version: "1.02", models: "all Maestros", date: "2013-06-20",
    text: "A servo with an acceleration limit always settles on its target; error handling fixes; on the " +
      "Mini Maestros the yellow LED blinks the way the Micro's does." },
  { version: "1.03", models: "all Maestros", date: "2016-05-06", text: "The Maestro works on macOS 10.11 and later." },
  { version: "1.04", models: "the Micro Maestro only", date: "2019-06-10",
    text: "Serial commands no longer make some servo updates come too soon or be skipped, and fast repeated " +
      "commands can no longer make the Maestro stop responding." },
];
// The releases after installed that this model can have, oldest first.
export const newerReleases = (model, installed) => FIRMWARE_RELEASES.filter(r =>
  versionNumber(r.version) > versionNumber(installed) && versionNumber(r.version) <= versionNumber(model.firmware.latest) &&
  (r.models === "all Maestros" || (r.models === "the Micro Maestro only") === (model.firmware.code === "usc02a")));

const HEADER_ADDRESS = 0xffff;
// Pololu's file names: usc03b_v1.03.pgm. A copy saved twice may have " (1)" before ".pgm".
const NAME = /^(usc0[23][abc])_v(\d+)\.(\d\d)(?: ?\(\d+\))?\.pgm$/i;

// A version as a number to compare: "1.03" is 103.
export const versionNumber = (v) => {
  const m = /^(\d+)\.(\d\d)$/.exec(v);
  return m ? +m[1] * 100 + +m[2] : NaN;
};

// Read a firmware file: bytes (Uint8Array) and its name. Returns what's in it, and errors: a
// file with any error must not be sent.
//   code     "usc03b" (from the name), or null
//   version  "1.03" (from the name), or null
//   family   "usc03" (from the addresses), or null
//   records, dataBytes, lo, end   counts and the flash range written
export function readFirmwareFile(bytes, fileName) {
  const errors = [];
  const name = NAME.exec(fileName);
  if (!name) errors.push(`"${fileName}" isn't one of Pololu's firmware file names, like usc03b_v1.03.pgm. ` +
    "The name is how this page tells which Maestro a file is for, so rename it back if you renamed it.");
  const result = {
    code: name ? name[1].toLowerCase() : null,
    version: name ? `${+name[2]}.${name[3]}` : null,
    family: null, records: 0, dataBytes: 0, lo: Infinity, end: 0, errors,
  };

  const text = new TextDecoder("latin1").decode(bytes);
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  let ended = false, header = false;
  for (const [i, line] of lines.entries()) {
    const where = `line ${i + 1}`;
    if (errors.length > 5) { errors.push("…and more: this isn't a firmware file."); break; }
    if (ended) { errors.push(`${where}: something after the end-of-file record.`); break; }
    if (!/^:([0-9a-f]{2})+$/i.test(line)) { errors.push(`${where} isn't an Intel HEX record.`); continue; }
    const b = Uint8Array.from(line.slice(1).match(/../g), (h) => parseInt(h, 16));
    const [count, hi, lo, type] = b;
    const address = (hi << 8) | lo;
    if (b.length !== count + 5) { errors.push(`${where}: says ${count} data bytes but has ${b.length - 5}.`); continue; }
    if (b.reduce((s, x) => s + x, 0) & 0xff) { errors.push(`${where}: wrong checksum.`); continue; }
    result.records++;
    if (type === 1) { ended = true; continue; }
    if (type !== 0) { errors.push(`${where}: record type ${type}, which Pololu's firmware files don't have.`); continue; }
    if (i === 0 && address === HEADER_ADDRESS) { header = true; continue; }
    result.dataBytes += count;
    result.lo = Math.min(result.lo, address);
    result.end = Math.max(result.end, address + count);
  }
  if (!ended && errors.length <= 5) errors.push("The file has no end-of-file record: it may be cut short.");
  if (!header && result.records) errors.push("The file doesn't start with the record at address FFFF that Pololu's firmware files have.");
  if (!result.dataBytes && result.records) errors.push("The file has no firmware data.");
  for (const [family, f] of Object.entries(FAMILIES))
    if (result.dataBytes && result.lo >= f.lo && result.end <= f.end) result.family = family;
  if (result.dataBytes && !result.family) errors.push("The file writes flash neither the Micro nor the Mini Maestro firmware writes.");
  if (result.code && result.family && !result.code.startsWith(result.family))
    errors.push(`The name says ${FIRMWARE_CODES[result.code]}, but the file's addresses are ${FAMILIES[result.family].name}'s.`);
  return result;
}

// Whether a firmware file read by readFirmwareFile may be sent to this Maestro. model: from
// web/models/ (its firmware: {code, latest}); installed: the version on the Maestro ("1.02"), or
// null if it isn't known (a Maestro already in its bootloader). Returns:
//   errors     why not (the file's own errors too)
//   same       the file is the installed version: only with reinstall: true
//   newer      the file is newer than the installed version
export function checkFirmwareFor(model, file, installed, { reinstall = false } = {}) {
  const errors = [...file.errors];
  if (file.code && file.code !== model.firmware.code)
    errors.push(`This file is for the ${FIRMWARE_CODES[file.code]} (${file.code}). The ${model.name} needs ` +
      `${model.firmware.code}. Loading another Maestro's firmware leaves it unusable until a hard bootloader ` +
      "reset (user's guide 4.f.1).");
  const v = versionNumber(file.version ?? ""), have = installed ? versionNumber(installed) : NaN;
  const same = v === have, newer = v > have;
  if (!errors.length && v < have)
    errors.push(`This file is version ${file.version}, older than the ${installed} on the Maestro. This page doesn't install older firmware.`);
  if (!errors.length && same && !reinstall)
    errors.push(`The Maestro already has ${installed}. Tick "Reinstall the same version" to install it again.`);
  return { errors, same, newer };
}
