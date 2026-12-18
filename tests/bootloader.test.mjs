// Checks web/bootloader.js against a fake bootloader on a fake Web Serial port. Run with:  node --test
// The fake answers as Pololu's FirmwareUpgrade.cs expects: the handshake echoed upper case, "S"
// after an erase, a "." per piece of firmware received, "|" after the end-of-file record, and
// "*" to leave. Like the real Mini 18, it can go on sending "." after the last piece (lateDots)
// before the "|".
import { test } from "node:test";
import assert from "node:assert/strict";
import { Bootloader } from "../web/bootloader.js";

const text = (bytes) => new TextDecoder("latin1").decode(Uint8Array.from(bytes));
const FAST = { handshake: 100, erase: 200, done: 100 };
const FIRMWARE = new TextEncoder().encode(
  Array.from({ length: 200 }, (_, i) => `:10${(0x2000 + i * 16).toString(16)}00${"ab".repeat(16)}00`).join("\r\n") +
  "\r\n:00000001FF\r\n");

// A fake SerialPort. answers: replaces any of the fake bootloader's replies, by step name.
function fakeBootloader(answers = {}) {
  let push;   // sends bytes to the page
  const port = {
    opened: null, closed: false, sent: [], firmware: [], state: "handshake", writes: 0,
    async open(options) { port.opened = options; },
    async close() { port.closed = true; },
    say: (s) => push(s),
    readable: new ReadableStream({ start(c) { push = (s) => c.enqueue(new TextEncoder().encode(s)); } }),
    writable: new WritableStream({
      write(chunk) {
        port.writes++;
        for (const b of chunk) port.sent.push(b);
        receive();
      },
    }),
  };
  const reply = (step, normal) => { const a = step in answers ? answers[step] : normal; if (a !== null) push(a); };
  function receive() {
    const all = text(port.sent);
    if (port.state === "handshake" && all.length >= 10) {
      reply("handshake", all.slice(0, 10).toUpperCase());
      port.state = "ready"; port.sent = [];
    } else if (port.state === "ready" && all.startsWith("s")) {
      port.state = "erasing"; port.sent = [];
      setTimeout(() => { reply("erase", "S"); port.state = "loading"; }, 20);
    } else if (port.state === "loading") {
      port.firmware.push(...port.sent); port.sent = [];
      reply("progress", ".");
      if (text(port.firmware).toUpperCase().endsWith(":00000001FF\r\n")) {
        port.state = "loaded";
        const late = answers.lateDots ?? 0;
        for (let i = 1; i <= late; i++) setTimeout(() => push("."), 30 * i);
        setTimeout(() => reply("done", "|"), 30 * late + 10);
      }
    } else if ((port.state === "ready" || port.state === "loaded") && all === "*") {
      port.state = "left";
    }
  }
  return port;
}

async function withBootloader(port, run) {
  const logs = [];
  const b = new Bootloader(port, { log: (m) => logs.push(m), timeouts: FAST });
  await b.open();
  try { return await run(b, logs); } finally { await b.close(); }
}

test("a whole upgrade: handshake, erase, upload, leave", async () => {
  const port = fakeBootloader();
  const progress = [];
  await withBootloader(port, async (b) => {
    await b.handshake();
    await b.erase();
    await b.upload(FIRMWARE, (sent, total) => progress.push([sent, total]));
    await b.leave();
  });
  assert.deepEqual(port.opened, { baudRate: 9600 });
  assert.deepEqual(Uint8Array.from(port.firmware), FIRMWARE, "the file is sent exactly as it is");
  assert.equal(port.state, "left");
  assert.equal(port.closed, true);
  assert.equal(progress.length, Math.ceil(FIRMWARE.length / 1000));
  assert.ok(progress.every(([sent], i) => sent === Math.min((i + 1) * 1000, FIRMWARE.length)), "1000 bytes at a time");
});

test("dots after the last piece, as the Mini 18 sends, then the end", async () => {
  const port = fakeBootloader({ lateDots: 12 });   // 360 ms of dots: past the first 100 ms wait
  const logs = await withBootloader(port, async (b, logs) => {
    await b.handshake();
    await b.erase();
    await b.upload(FIRMWARE);
    await b.leave();
    return logs;
  });
  assert.equal(port.state, "left");
  assert.match(logs.join("\n"), /upload finished \(\d+ "\." after the last piece, then "\|"\)/);
});

test("leaving straight after the handshake erases nothing", async () => {
  const port = fakeBootloader();
  await withBootloader(port, async (b) => { await b.handshake(); await b.leave(); });
  assert.equal(port.state, "left");
  assert.deepEqual(port.firmware, []);
});

test("something that isn't the bootloader", async () => {
  await withBootloader(fakeBootloader({ handshake: "fwbootload" }), async (b) => {
    await assert.rejects(b.handshake(), /got "fwbootload" back, not "FWBOOTLOAD": this isn't a Maestro's bootloader/);
  });
  await withBootloader(fakeBootloader({ handshake: null }), async (b) => {
    await assert.rejects(b.handshake(), /no answer from the bootloader within 0\.1 s while waiting for the handshake/);
  });
});

test("a failed erase", async () => {
  await withBootloader(fakeBootloader({ erase: "E" }), async (b) => {
    await b.handshake();
    await assert.rejects(b.erase(), /erasing answered 0x45, not "S"/);
  });
  await withBootloader(fakeBootloader({ erase: null }), async (b) => {
    await b.handshake();
    await assert.rejects(b.erase(), /within 0\.2 s while waiting for the erase/);
  });
});

test("an upload the bootloader doesn't finish", async () => {
  await withBootloader(fakeBootloader({ done: null }), async (b) => {
    await b.handshake();
    await b.erase();
    await assert.rejects(b.upload(FIRMWARE), /waiting for "\|" after the upload/);
  });
  // Something that's neither "." nor "|".
  await withBootloader(fakeBootloader({ done: "?" }), async (b) => {
    await b.handshake();
    await b.erase();
    await assert.rejects(b.upload(FIRMWARE), /sent 0x3f, not "\." or "\|"/);
  });
  // Dots that stop without a "|".
  await withBootloader(fakeBootloader({ lateDots: 3, done: null }), async (b) => {
    await b.handshake();
    await b.erase();
    await assert.rejects(b.upload(FIRMWARE), /waiting for "\|" after the upload \(\d+ "\." so far\)/);
  });
});

test("the port stopping mid-way", async () => {
  const port = fakeBootloader({ handshake: null });
  const b = new Bootloader(port, { timeouts: { ...FAST, handshake: 5000 } });
  await b.open();
  const waiting = b.handshake();
  await new Promise(r => setTimeout(r, 30));
  await b.close();   // the reader is cancelled, as when the Maestro is unplugged
  await assert.rejects(waiting, /the serial port stopped while waiting for the handshake: the port was closed/);
});
