// The firmware upgrade page's decisions, with no page code: which steps are unlocked, which
// controls can be used, whether a serial port is the right bootloader, which USB device is the
// Maestro coming back, and what the page says. firmware-page.js puts these on the page;
// tests/firmware-steps.test.mjs checks them.

import { VENDOR_ID } from "./maestro.js";
import { MODELS } from "./models/index.js";
import { FIRMWARE_CODES, newerReleases } from "./firmware-file.js";
import { esc } from "./ui.js";

// Bootloaders' USB product IDs, measured: which firmware each takes.
export const BOOTLOADERS = { 0x008e: "usc03b" };

// The phases: prepare → bootloader → ready (the handshake worked) → installing → done, or
// failed, or left (leaving the bootloader without erasing).
// Phases in which closing the page would leave the Maestro in its bootloader, or erased.
export const UNSAFE_TO_LEAVE = ["bootloader", "ready", "installing", "failed"];

// The typed confirmation: the Maestro's name, ignoring case and spaces around it.
export const typedMatches = (typed, model) => !!model && typed.trim().toLowerCase() === model.name.toLowerCase();

// Each step's mark ("locked", "current" or "done") and whether each control can be used.
// s: the page's state (phase, model, recovery, saved, file, maestro, portReady, busy).
// form: what's in the form (safeLoad, safeUsb: the two boxes; typed: the name; modelChosen:
// a model is chosen in the recovery list).
export function stepStates(s, form) {
  const prepare = s.phase === "prepare";
  const ok = [!!s.model, s.recovery || s.saved, !!s.file && !s.file.check.errors.length,
              form.safeLoad && form.safeUsb];
  const upTo = (n) => ok.slice(0, n).every(Boolean);
  const mark = (reached, current) => !reached ? "locked" : current ? "current" : "done";
  const steps = {
    "step-connect": mark(true, prepare && !ok[0]),
    "step-save": mark(upTo(1), prepare && !ok[1]),
    "step-file": mark(upTo(2), prepare && !ok[2]),
    "step-safe": mark(upTo(3), prepare && !ok[3]),
    "step-confirm": mark(upTo(4), prepare),
    "step-port": mark(!prepare, s.phase === "bootloader" || s.phase === "ready"),
    "step-install": mark(["installing", "done", "failed"].includes(s.phase), s.phase === "installing"),
    "step-done": mark(["done", "failed", "left"].includes(s.phase), true),
  };
  const on = (can) => can && !s.busy;
  const enabled = {
    "fw-connect": on(prepare),
    "fw-model": on(prepare),
    "fw-recover": on(prepare && form.modelChosen),
    "fw-save": on(prepare && upTo(1) && !!s.maestro),
    "fw-file": on(prepare && upTo(2)),
    "fw-reinstall": on(prepare && upTo(2)),
    "fw-safe-load": on(prepare && upTo(3)),
    "fw-safe-usb": on(prepare && upTo(3)),
    "fw-typed": on(prepare && upTo(4)),
    "fw-start": on(prepare && upTo(4) && typedMatches(form.typed, s.model)),
    "fw-port": on(s.phase === "bootloader" && s.portReady),
    "fw-install": on(s.phase === "ready"),
    "fw-cancel": on(s.phase === "ready"),
  };
  return { steps, enabled, readyShown: s.phase === "ready", guardUnload: UNSAFE_TO_LEAVE.includes(s.phase) };
}

// Why a chosen serial port isn't the bootloader for this model, or null if it may be. A port
// with a Maestro's own product ID is that Maestro's Command or TTL Port. Bootloaders not in
// BOOTLOADERS aren't refused: the handshake shows whether they are one.
export function bootloaderPortProblem(usbProductId, model) {
  const maestro = MODELS.find(m => m.productId === usbProductId);
  if (maestro) return `that's the ${maestro.name}'s own serial port, not its bootloader's. Wait for the ` +
    "green LED to double-blink and choose again. If it never does, unplug the Maestro, plug it back in and start over.";
  const known = BOOTLOADERS[usbProductId];
  if (known && known !== model.firmware.code) return `that's the ${FIRMWARE_CODES[known]}'s bootloader, not the ${model.name}'s`;
  return null;
}

// Whether a USB device is this Maestro back as itself. A Maestro that was in its bootloader from
// the start has no serial number to match, so any Maestro of its model will do.
export const isTheMaestro = (device, model, serialNumber) => device.vendorId === VENDOR_ID &&
  device.productId === model.productId && (!serialNumber || device.serialNumber === serialNumber);

// Step 1's description of the Maestro.
export function identityHtml({ model, recovery, installed, serialNumber }) {
  if (!model) return "";
  const latest = model.firmware.latest;
  if (recovery) return `<b>${esc(model.name)}</b>, in its bootloader: its firmware version isn't known. ` +
    `The latest for it is <b>${latest}</b>.`;
  const newer = newerReleases(model, installed);
  return `<b>${esc(model.name)}</b>, serial number ${esc(serialNumber)}, firmware <b>${esc(installed)}</b>. ` +
    (newer.length ? `The latest for it is <b>${latest}</b>. What changed since: ` +
      newer.map(r => `<b>${r.version}</b>: ${esc(r.text)}`).join(" ")
      : `That's the latest for it. There's nothing to upgrade unless you need to reinstall it.`);
}

// Step 3's description of the chosen file and its check (from checkFirmwareFor).
export function fileCheckHtml({ name, info, check, installed }) {
  const { errors, same } = check;
  return `<div class="import-preview"><p><b>${esc(name)}</b>: ` +
    (info.code ? `firmware ${info.version} for the ${FIRMWARE_CODES[info.code]}, ` : "") +
    `${info.records} records, ${info.dataBytes.toLocaleString()} bytes of firmware (encrypted: only the bootloader can read it).</p>` +
    (errors.length ? '<ul class="bad">' + errors.map(e => `<li>${esc(e)}</li>`).join("") + "</ul>"
      : `<p class="ok-text">${same ? `It reinstalls ${info.version}.` : installed ? `It replaces ${esc(installed)}.` : "It can be installed."}</p>`) +
    "</div>";
}

// What the page says when the Maestro doesn't come back as itself in time.
export const NOT_BACK_HTML = '<p class="note">The Maestro didn\'t come back within 15 seconds, or this browser ' +
  "doesn't have permission for it yet. Unplug it and plug it back in, then:</p>" +
  '<p class="button-row"><button id="fw-check">Connect and check its firmware</button></p>' +
  '<p class="note">If the computer still doesn\'t see it, and it\'s on a USB hub or dock, unplug the hub from the ' +
  "computer and plug it back in: a stuck hub looks just like a broken Maestro, with the LEDs on and nothing on USB. " +
  "Seen on macOS after a firmware upgrade on 2026-12-18.</p>";

// The result once the Maestro is back: its version beside the old one and what to do next.
// phase: "done" (installed fileVersion) or "left" (left the bootloader without erasing).
// installed: the version before, or null if it wasn't known. version: what it reports now.
// Returns {html, ok}: ok is false if it reports a version other than the one expected.
export function resultHtml({ phase, modelName, installed, version, fileVersion, saved, serialNumber }) {
  const expected = phase === "left" ? installed : fileVersion;
  const ok = !expected || version === expected;
  const name = esc(modelName);
  // What to do next. The Maestro restarted, so the control center has to connect to it again
  // before its Settings tab shows anything.
  const settingsLink = '<a href="./#settings">control center\'s Settings tab</a>';
  const reconnect = `<li>Click <b>Connect to Maestro</b> there and choose the ${name}. It restarted, ` +
    "so the control center has to connect again: until it does, the Settings tab shows nothing.</li>";
  const file = saved ? `<code>maestro_${esc(serialNumber)}_settings.xml</code>, the file you saved in step 2,`
    : "a settings file you saved earlier, if you have one,";
  const html = `<p class="fw-version">Firmware <b>${esc(installed ?? "unknown")}</b> → <b>${esc(version)}</b></p>` +
    (phase === "left"
      ? `<p class="note">Nothing was erased: the ${name} is as it was, settings and all.</p>` +
        `<p><b>What to do now:</b></p><ol class="fw-next"><li>Go to the ${settingsLink}.</li>${reconnect}</ol>`
      : ok
        ? `<p class="ok-text">The ${name} has firmware ${esc(version)}.</p>` +
          `<p class="note">Its settings are Pololu's defaults now, not yours: for example its serial mode is ` +
          "UART, detect baud rate.</p>" +
          `<p><b>What to do now:</b></p><ol class="fw-next">` +
          `<li>Go to the ${settingsLink}.</li>${reconnect}` +
          `<li>Click <b>Import settings file</b> and choose ${file} then check the changes it lists and click ` +
          "<b>Apply to Maestro</b>.</li>" +
          (saved ? "" : "<li>Without a saved file, set the channels, serial mode and script again by hand.</li>") +
          "</ol>"
        : `<p class="bad">Expected ${esc(expected)}, but the Maestro reports ${esc(version)}.</p>`);
  return { html, ok };
}
