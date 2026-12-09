// Fake WebUSB Maestros for the tests: no board needed. Not a test file itself (node --test
// runs only *.test.mjs here).
//
// Both keep parameters byte by byte as the board does (a 2-byte parameter is two bytes, low
// first), script memory with the subroutine table after it, and each channel's target, and
// record what was sent:
//   log       every out request, as [request, value, index] or [request, value, index, data]
//   requests  every request number, in and out, in order
// REINITIALIZE (0x90) is recorded but changes nothing; a real board turns targets off.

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

// A Micro Maestro 6 with 1024 bytes of script and SCRIPT_CRC 0xDEDC, SCRIPT_DONE 1. Its
// GET_VARIABLES reply is 140 zero bytes (the Micro's length): every target 0.
export function fakeMicro() {
  const device = fakeMaestro({ productId: 0x0089, channels: 6, subroutineOffsetBlocks: 64, serialNumber: "test",
    status: (_, request) => request === 0x83 ? new Array(140).fill(0) : null });
  device.setParam(22, 2, 0xdedc);
  device.setParam(24, 1, 1);
  return device;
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
  for (let ch = 0; ch < channels; ch++) {
    const b = 30 + 9 * ch;
    device.setParam(b + 2, 1, 62);
    device.setParam(b + 3, 1, 125);
    device.setParam(b + 4, 2, 6000);
    device.setParam(b + 6, 1, 15);
  }
  return device;
}
