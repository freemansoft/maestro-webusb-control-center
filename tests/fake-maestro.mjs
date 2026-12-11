// Fake WebUSB Maestros for the tests: no board needed. Not a test file itself (node --test
// runs only *.test.mjs here).
//
// Both keep parameters byte by byte as the board does (a 2-byte parameter is two bytes, low
// first), script memory with the subroutine table after it, and each channel's target, and
// record what was sent:
//   log       every out request, as [request, value, index] or [request, value, index, data]
//   requests  every request number, in and out, in order
// REINITIALIZE (0x90) turns every target off, as a real board does (measured on channel 0; see
// #reinitialize in web/maestro.js), so a test can see which targets the app sends back.

import { Maestro } from "../web/maestro.js";

const u16 = (v) => [v & 0xff, (v >> 8) & 0xff];

// A Maestro on a fake device, with its log thrown away.
export const connect = (device) => new Maestro(device, { log: () => {} });

function fakeMaestro({ productId, channels, subroutineOffsetBlocks, serialNumber, status }) {
  const device = {
    productId, serialNumber,
    params: new Uint8Array(256),
    flash: new Uint8Array((subroutineOffsetBlocks + 16) * 16).fill(0xff),
    targets: new Array(channels).fill(0),
    log: [],
    requests: [],
    param(id, size = 1) { return size === 2 ? device.params[id] | (device.params[id + 1] << 8) : device.params[id]; },
    setParam(id, size, value) { device.params.set(size === 2 ? u16(value) : [value], id); },

    async controlTransferIn({ request, index }, length) {
      device.requests.push(request);
      const bytes = request === 0x81 ? [...device.params.slice(index, index + length)] : status(device, request);
      if (!bytes) throw new Error(`unexpected in request 0x${request.toString(16)}`);
      return { status: "ok", data: new DataView(Uint8Array.from(bytes.slice(0, length)).buffer) };
    },
    async controlTransferOut({ request, value, index }, data) {
      device.requests.push(request);
      device.log.push(data ? [request, value, index, [...data]] : [request, value, index]);
      if (request === 0x82) device.setParam(index & 0xff, index >> 8, value);
      if (request === 0x85) device.targets[index] = value;
      if (request === 0x90) device.targets.fill(0);
      if (request === 0xa0) device.flash.fill(0xff);
      if (request === 0xa1) {
        if (data.length !== 16) throw new Error(`WRITE_SCRIPT with ${data.length} bytes`);
        device.flash.set(data, index * 16);
      }
      return { status: "ok", bytesWritten: data ? data.length : 0 };
    },
  };
  return device;
}

// A Micro Maestro 6 with 1024 bytes of script and SCRIPT_CRC 0xDEDC, SCRIPT_DONE 1, its servo
// timing at the test board's (6 servos, period 156) and every channel a factory servo. Its
// GET_VARIABLES reply has the Micro's 140 bytes in the layout of docs/maestro-usb-protocol.md:
// the given stacks, errors, program counter and script done, then each channel's record with
// position = target and the given speeds and accelerations (all 0 unless given).
export function fakeMicro({ stack = [], callStack = [], errors = 0, programCounter = 0, scriptDone = 0,
                            speeds = [], accels = [] } = {}) {
  const device = fakeMaestro({ productId: 0x0089, channels: 6, subroutineOffsetBlocks: 64, serialNumber: "test",
    status: (d, request) => {
      if (request !== 0x83) return null;
      const v = new Array(140).fill(0);
      const put16 = (o, x) => v.splice(o, 2, ...u16(x & 0xffff));
      v[0] = stack.length;
      v[1] = callStack.length;
      put16(2, errors);
      put16(4, programCounter);
      stack.forEach((x, i) => put16(12 + 2 * i, x));
      callStack.forEach((x, i) => put16(76 + 2 * i, x));
      v[96] = scriptDone;
      d.targets.forEach((t, ch) => {
        const o = 98 + 7 * ch;
        put16(o, t);
        put16(o + 2, t);
        put16(o + 4, speeds[ch] ?? 0);
        v[o + 6] = accels[ch] ?? 0;
      });
      return v;
    } });
  for (const [id, size, value] of [[1, 1, 6], [2, 1, 156], [22, 2, 0xdedc], [24, 1, 1]]) device.setParam(id, size, value);
  for (let ch = 0; ch < 6; ch++) factoryServo(device, ch);
  return device;
}

// A channel's settings block at Pololu's factory servo settings.
function factoryServo(device, ch) {
  const b = 30 + 9 * ch;
  device.setParam(b + 2, 1, 62);
  device.setParam(b + 3, 1, 125);
  device.setParam(b + 4, 2, 6000);
  device.setParam(b + 6, 1, 15);
}

// A Mini Maestro (18 channels unless told otherwise) at the factory settings read from a real
// Mini 18 (firmware 1.02): serial mode 2, SPBRG 1249, device number 12, period 80000, SCRIPT_DONE
// 1, every channel a factory servo. Its status replies have the measured lengths: GET_VARIABLES
// 8 bytes (errors 0x0040, program counter 7, script done, the given performance flags),
// GET_SERVO_SETTINGS 7 bytes per channel (position = target), and the given stacks, 2 bytes
// per entry (none when empty).
export function fakeMini({ channels = 18, productId = 0x008b, stack = [], callStack = [], flags = 0 } = {}) {
  const device = fakeMaestro({ productId, channels, subroutineOffsetBlocks: 512, serialNumber: "mini",
    status: (d, request) => ({
      0x83: () => [stack.length, callStack.length, ...u16(0x0040), ...u16(7), 1, flags],
      0x87: () => d.targets.flatMap((t) => [...u16(t), ...u16(t), 0, 0, 0]),
      0x88: () => stack.flatMap((v) => u16(v & 0xffff)),
      0x89: () => callStack.flatMap(u16),
    })[request]?.() });
  for (const [id, size, value] of [[3, 1, 2], [4, 2, 1249], [10, 1, 12], [18, 1, 0x80], [19, 2, 80000 >> 8], [24, 1, 1]])
    device.setParam(id, size, value);
  for (let ch = 0; ch < channels; ch++) factoryServo(device, ch);
  return device;
}

// A device that plays back transfers captured from a real board (tests/fixtures/*.json), in
// order: each request must be the next one captured, with the same value, index, and length
// or data, and gets the board's reply. Anything else throws, naming the transfer. done says
// whether every transfer has been played.
export function replayDevice(transfers, { productId = 0x008b } = {}) {
  let i = 0;
  const hexOf = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const next = (dir, request, value, index, detail) => {
    const t = transfers[i];
    const want = t && `${t.in !== undefined ? "in" : "out"} 0x${(t.in ?? t.out).toString(16)} ${t.value} ${t.index} ${t.in !== undefined ? t.length : t.data ?? ""}`;
    const got = `${dir} 0x${request.toString(16)} ${value} ${index} ${detail}`;
    if (got !== want) throw new Error(`transfer ${i} (${t?.step ?? "past the end"}): sent ${got}, captured ${want}`);
    i++;
    return t;
  };
  return {
    productId, serialNumber: "replay", deviceVersionMajor: 1, deviceVersionMinor: 0, deviceVersionSubminor: 2,
    get done() { return i === transfers.length; },
    async controlTransferIn({ request, value, index }, length) {
      const t = next("in", request, value, index, length);
      return { status: "ok", data: new DataView(Uint8Array.from(t.reply.match(/../g) ?? [], (h) => parseInt(h, 16)).buffer) };
    },
    async controlTransferOut({ request, value, index }, data) {
      next("out", request, value, index, data ? hexOf(data) : "");
      return { status: "ok", bytesWritten: data ? data.length : 0 };
    },
    async close() {},
  };
}
