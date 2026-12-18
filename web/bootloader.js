// The Maestro's bootloader, over its serial port (Web Serial). No page code here.
//
// The steps are Pololu's FirmwareUpgrade.cs: a handshake ("fwbootload", echoed upper case),
// erase ("s", answered "S"), the firmware file's bytes unchanged in 1000-byte pieces (whatever
// the bootloader sends meanwhile is thrown away), "|" from the bootloader once it has the
// whole file, and "*" to leave. The handshake and leaving without erasing were tried on a Mini
// Maestro 18 (tools/maestro_bootloader_probe.py); see docs/maestro-usb-protocol.md.
//
// While it writes the file to flash the bootloader sends "." (measured on the Mini 18), and it
// still sends them after the last piece has been written to the port: a Web Serial write ends
// once the bytes are handed on, not once the bootloader has dealt with them. So after the
// upload this reads through the dots until the "|".

const ascii = (s) => new TextEncoder().encode(s);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const HANDSHAKE = "fwbootload", ERASE = "s", ERASED = "S", PROGRESS = ".", DONE = "|", LEAVE = "*";
const CHUNK = 1000;
// How long to wait for each answer. FirmwareUpgrade.cs's own timeouts aren't known; Pololu says
// erasing and loading take "a few seconds". done is how long to wait after the bootloader's last
// "." for its next byte.
export const TIMEOUTS = { handshake: 2000, erase: 15000, done: 5000 };

export class Bootloader {
  #port;
  #reader = null;
  #writer = null;
  #received = [];          // bytes read and not yet used
  #readError = null;       // why reading stopped, if it did
  #reading = null;         // the read loop
  #timeouts;

  // port: a Web Serial SerialPort, not yet opened.
  constructor(port, { log = () => {}, timeouts = TIMEOUTS } = {}) {
    this.#port = port;
    this.log = log;
    this.#timeouts = timeouts;
  }

  // Open the port and start reading. The baud rate means nothing to a USB serial port, but Web
  // Serial needs one.
  async open() {
    await this.#port.open({ baudRate: 9600 });
    this.#writer = this.#port.writable.getWriter();
    this.#reader = this.#port.readable.getReader();
    this.#reading = (async () => {
      try {
        for (;;) {
          const { value, done } = await this.#reader.read();
          if (done) break;
          this.#received.push(...value);
        }
      } catch (e) {
        this.#readError = e;
      }
      this.#readError ??= new Error("the port was closed");
    })();
  }

  // Stop reading and close the port. Safe to call more than once, and after a failure.
  async close() {
    try { await this.#reader?.cancel(); } catch { /* already gone */ }
    await this.#reading;
    try { this.#reader?.releaseLock(); } catch { /* already released */ }
    try { this.#writer?.releaseLock(); } catch { /* already released */ }
    this.#reader = this.#writer = null;
    try { await this.#port.close(); } catch { /* unplugged, or never opened */ }
  }

  async #write(bytes) { await this.#writer.write(bytes); }

  // The next n bytes received, waiting up to ms for them.
  async #read(n, ms, what) {
    const end = Date.now() + ms;
    while (this.#received.length < n) {
      if (this.#readError) throw new Error(`the serial port stopped while waiting for ${what}: ${this.#readError.message ?? this.#readError}`);
      if (Date.now() > end) throw new Error(`no answer from the bootloader within ${ms / 1000} s while waiting for ${what}`);
      await sleep(10);
    }
    return this.#received.splice(0, n);
  }

  // Check this is the bootloader: it echoes the handshake upper case. Changes nothing.
  async handshake() {
    this.#received.length = 0;
    await this.#write(ascii(HANDSHAKE));
    const got = String.fromCharCode(...await this.#read(HANDSHAKE.length, this.#timeouts.handshake, "the handshake"));
    this.log(`bootloader handshake: sent "${HANDSHAKE}", received "${got}"`);
    if (got !== HANDSHAKE.toUpperCase())
      throw new Error(`the handshake got "${got}" back, not "${HANDSHAKE.toUpperCase()}": this isn't a Maestro's bootloader`);
  }

  // Erase the Maestro's firmware. After this the Maestro has only its bootloader until a
  // firmware file is loaded.
  async erase() {
    this.#received.length = 0;
    await this.#write(ascii(ERASE));
    const [b] = await this.#read(1, this.#timeouts.erase, "the erase");
    this.log(`bootloader erase: received 0x${b.toString(16)}`);
    if (b !== ERASED.charCodeAt(0)) throw new Error(`erasing answered 0x${b.toString(16)}, not "${ERASED}"`);
  }

  // Send a firmware file's bytes, exactly as they are in the file, then check the bootloader
  // got all of it. onProgress(sent, total) after each piece.
  async upload(bytes, onProgress = () => {}) {
    for (let sent = 0; sent < bytes.length;) {
      this.#received.length = 0;   // what it sends during the upload isn't needed
      const piece = bytes.subarray(sent, sent + CHUNK);
      await this.#write(piece);
      sent += piece.length;
      onProgress(sent, bytes.length);
    }
    // Then dots until the "|": anything else is an error.
    let dots = 0;
    for (;;) {
      const [b] = await this.#read(1, this.#timeouts.done, `"${DONE}" after the upload (${dots} "${PROGRESS}" so far)`);
      if (b === DONE.charCodeAt(0)) break;
      if (b !== PROGRESS.charCodeAt(0)) throw new Error(`after the upload the bootloader sent 0x${b.toString(16)}, not "${PROGRESS}" or "${DONE}"`);
      dots++;
    }
    this.log(`bootloader: upload finished (${dots} "${PROGRESS}" after the last piece, then "${DONE}")`);
  }

  // Leave the bootloader: the Maestro restarts on its firmware and comes back as itself.
  async leave() {
    await this.#write(ascii(LEAVE));
    await sleep(200);   // as FirmwareUpgrade.cs does
    this.log("bootloader: left");
  }
}
