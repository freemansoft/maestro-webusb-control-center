// The firmware upgrade page (firmware.html). Its steps unlock one at a time, each needing
// something done rather than a warning clicked past: connect, save the settings to a file,
// choose a firmware file that checks out for this Maestro, say it's safe, type the Maestro's
// name. Only then can it restart the Maestro in its bootloader (WebUSB), connect to the
// bootloader's serial port (Web Serial, a second permission), and, after one more click, erase
// and install. Last it waits for the Maestro to come back and shows its new firmware version.
//
// The file checks are in firmware-file.js, the bootloader's protocol in bootloader.js, and the
// page's decisions and text in firmware-steps.js, all with no page code; tests/ checks them.

import { VENDOR_ID } from "./maestro.js";
import { MODELS } from "./models/index.js";
import { USER_GUIDE } from "./maestro-settings.js";
import { webUsbProblem, chooseMaestro, openMaestro, watchUnplug } from "./connection.js";
import { readFirmwareFile, checkFirmwareFor, FIRMWARE_RELEASES } from "./firmware-file.js";
import { stepStates, bootloaderPortProblem, isTheMaestro, identityHtml, fileCheckHtml, resultHtml, NOT_BACK_HTML } from "./firmware-steps.js";
import { Bootloader } from "./bootloader.js";
import { exportSettingsFile } from "./file-panel.js";
import { $, esc, hex, log, report, failed, filePick, table } from "./ui.js";
import { showBuild } from "./build-info.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const s = {   // the page's state: stepStates() in firmware-steps.js reads it
  maestro: null,        // the connected Maestro, until it restarts in its bootloader
  stopWatching: null,   // stops watching for it being unplugged
  model: null,          // which Maestro: from the device, or chosen when it's already in its bootloader
  installed: null,      // its firmware version before the upgrade, if known
  serialNumber: null,
  recovery: false,      // it was already in its bootloader
  saved: false,         // its settings were saved to a file
  file: null,           // {name, bytes, info, check}
  phase: "prepare",     // see firmware-steps.js
  portReady: false,     // long enough since the restart for the bootloader to have appeared
  bootloader: null,
  busy: false,          // a step is running: everything waits
};

const prepare = () => s.phase === "prepare";

// Mark each step done, current or locked, and enable only what can be used now.
function update() {
  const { steps, enabled, readyShown, guardUnload } = stepStates(s, {
    safeLoad: $("fw-safe-load").checked, safeUsb: $("fw-safe-usb").checked,
    typed: $("fw-typed").value, modelChosen: !!$("fw-model").value,
  });
  for (const [id, mark] of Object.entries(steps))
    for (const c of ["locked", "current", "done"]) $(id).classList.toggle(c, mark === c);
  for (const [id, on] of Object.entries(enabled)) $(id).disabled = !on;
  $("fw-ready").hidden = !readyShown;
  // Closing the page mid-upgrade would leave the Maestro in its bootloader, or erased.
  window.onbeforeunload = guardUnload ? (e) => e.preventDefault() : null;
}

// Run a step's action with the page locked, reporting a failure.
async function step(what, action) {
  s.busy = true;
  update();
  try {
    await action();
  } catch (e) {
    failed(what)(e);
  } finally {
    s.busy = false;
    update();
  }
}

// ---- 1. Connect ----

function showModel() {
  const m = s.model, code = m?.firmware.code ?? "…";
  $("fw-code").textContent = code;
  document.querySelectorAll(".fw-code").forEach(el => { el.textContent = code; });
  $("fw-name-hint").textContent = m?.name ?? "…";
  $("fw-typed").placeholder = m?.name ?? "";
  $("fw-start").textContent = s.recovery ? "Go on to the bootloader" : "Restart it in its bootloader";
  $("fw-identity").innerHTML = identityHtml(s);
}

async function forgetMaestro() {
  s.stopWatching?.();
  s.stopWatching = null;
  const m = s.maestro;
  s.maestro = null;
  await m?.close().catch(() => {});
}

$("fw-connect").onclick = () => step("connect", async () => {
  await forgetMaestro();
  const maestro = await chooseMaestro(log);
  if (!maestro.known) {
    await maestro.close().catch(() => {});
    throw new Error(`${maestro.model.name} isn't a Maestro this page knows`);
  }
  Object.assign(s, { maestro, model: maestro.model, installed: maestro.firmware, serialNumber: maestro.serialNumber,
                     recovery: false, saved: false });
  s.stopWatching = watchUnplug(maestro, () => {
    if (!prepare()) return;
    s.maestro = null;
    Object.assign(s, { model: null, saved: false });
    showModel();
    checkFile();
    update();
    report("The Maestro was unplugged. Connect to it again.", { error: true });
  });
  $("fw-saved").textContent = "";
  showModel();
  checkFile();
  report(`connected to ${maestro.model.name}, serial ${maestro.serialNumber}, firmware ${maestro.firmware}`, { ok: true });
});

$("fw-model").innerHTML = '<option value="">Which Maestro is it?</option>' +
  MODELS.map((m, i) => `<option value="${i}">${esc(m.name)} (${m.firmware.code})</option>`).join("");
$("fw-model").onchange = update;
$("fw-recover").onclick = () => step("choose the Maestro", async () => {
  await forgetMaestro();
  Object.assign(s, { model: MODELS[+$("fw-model").value], installed: null, serialNumber: null, recovery: true, saved: false });
  $("fw-saved").textContent = "Its settings can't be read while it's in its bootloader, so there's nothing to save.";
  showModel();
  checkFile();
  report(`Using a ${s.model.name} that's already in its bootloader.`);
});

// ---- 2. Save its settings ----

$("fw-save").onclick = () => step("saving the settings", async () => {
  const msg = await exportSettingsFile(s.maestro);
  s.saved = true;
  $("fw-saved").textContent = "Saved: check it's in your downloads before going on.";
  report(msg, { ok: true });
});

// ---- 3. Choose the firmware file ----

$("fw-guide").href = `${USER_GUIDE}#4.f`;
$("fw-file-pick").innerHTML = filePick("fw-file", "Choose firmware file", ".pgm");

// Check the chosen file against the Maestro (again, if either changed) and show the result.
function checkFile() {
  const el = $("fw-file-result");
  if (!s.file) return void (el.innerHTML = "");
  const { info } = s.file;
  s.file.check = s.model ? checkFirmwareFor(s.model, info, s.installed, { reinstall: $("fw-reinstall").checked })
    : { errors: ["Connect to the Maestro first."] };
  el.innerHTML = fileCheckHtml({ ...s.file, installed: s.installed });
}

$("fw-file").onchange = async (event) => {
  const file = event.target.files[0];
  event.target.value = "";   // so choosing the same file again still fires
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  s.file = { name: file.name, bytes, info: readFirmwareFile(bytes, file.name) };
  checkFile();
  const { errors } = s.file.check;
  report(errors.length ? `${file.name} can't be installed: ${errors[0]}` : `${file.name} checks out.`, { error: !!errors.length, ok: !errors.length });
  update();
};
$("fw-reinstall").onchange = () => { checkFile(); update(); };

// ---- 4 and 5. Make it safe, confirm ----

$("fw-safe-load").onchange = $("fw-safe-usb").onchange = update;
$("fw-typed").oninput = update;

$("fw-start").onclick = () => step("restarting the Maestro in its bootloader", async () => {
  if (!s.recovery) {
    s.stopWatching?.();
    s.stopWatching = null;
    await s.maestro.startBootloader();
    await forgetMaestro();
    log("sent START_BOOTLOADER");
  }
  s.phase = "bootloader";
  s.portReady = s.recovery;
  report(s.recovery ? "Choose the bootloader's serial port." : "Waiting for the bootloader: the Maestro's green LED should double-blink.");
  if (!s.recovery) setTimeout(() => {
    s.portReady = true;
    update();
    report("Now choose the bootloader's serial port.");
  }, 3000);
});

// ---- 6. Connect to the bootloader ----

$("fw-port").onclick = () => step("connecting to the bootloader", async () => {
  const port = await navigator.serial.requestPort({ filters: [{ usbVendorId: VENDOR_ID }] });
  const { usbVendorId, usbProductId } = port.getInfo();
  log(`serial port chosen: USB ${hex(usbVendorId ?? 0)}:${hex(usbProductId ?? 0)}`);
  const problem = bootloaderPortProblem(usbProductId, s.model);
  if (problem) throw new Error(problem);
  const b = new Bootloader(port, { log });
  await b.open();
  try {
    await b.handshake();
  } catch (e) {
    await b.close();
    throw e;
  }
  s.bootloader = b;
  s.phase = "ready";
  report("The bootloader answered. Nothing is erased yet.", { ok: true });
});

// ---- 7. Install, or leave ----

$("fw-install").onclick = () => step("the upgrade", async () => {
  const b = s.bootloader;
  s.phase = "installing";
  update();
  try {
    report("Erasing the old firmware…");
    await b.erase();
    report("Installing the new firmware…");
    await b.upload(s.file.bytes, (sent, total) => {
      $("fw-progress").value = sent / total;
      $("fw-progress-text").textContent = `${sent.toLocaleString()} of ${total.toLocaleString()} bytes`;
    });
    await b.leave();
  } catch (e) {
    s.phase = "failed";
    showFailure(e);
    throw e;
  } finally {
    await b.close();
    s.bootloader = null;
  }
  s.phase = "done";
  report("Firmware installed. Waiting for the Maestro to come back…", { ok: true });
  await showNewVersion();
});

$("fw-cancel").onclick = () => step("leaving the bootloader", async () => {
  const b = s.bootloader;
  try {
    await b.leave();
  } finally {
    await b.close();
    s.bootloader = null;
  }
  s.phase = "left";
  report("Left the bootloader without erasing anything. Waiting for the Maestro to come back…");
  await showNewVersion();
});

function showFailure(e) {
  $("fw-result").innerHTML = `<p class="bad">The upgrade stopped: ${esc(e.message ?? e)}</p>` +
    '<p class="note">The Maestro\'s firmware may be erased, so it does nothing until it\'s installed again. ' +
    "Leave it plugged in and try again: the bootloader is still there. If its green LED isn't " +
    `double-blinking, see <a href="${USER_GUIDE}#4.f.1" target="_blank" rel="noopener">4.f.1 Hard Bootloader Reset</a>.</p>` +
    '<p class="button-row"><button id="fw-retry">Try again</button></p>';
  $("fw-retry").onclick = () => {
    s.phase = "bootloader";
    s.portReady = true;
    $("fw-result").innerHTML = "";
    $("fw-progress").value = 0;
    $("fw-progress-text").textContent = "";
    update();
    report("Choose the bootloader's serial port again.");
  };
}

// ---- 8. The result ----

// This Maestro, once it's back as itself: the browser already has permission for it, so it can
// be found without asking. A Maestro that was in its bootloader from the start has no serial
// number to match, so any Maestro of its model will do. Null if none comes back in time.
async function findMaestro(ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    const device = (await navigator.usb.getDevices()).find(d => isTheMaestro(d, s.model, s.serialNumber));
    if (device) return device;
  }
  return null;
}

// Read the firmware version from the Maestro that came back, and show it beside the old one.
async function showNewVersion() {
  const device = await findMaestro();
  if (!device) {
    $("fw-result").innerHTML = NOT_BACK_HTML;
    $("fw-check").onclick = () => step("connect", async () => showVersion(await chooseMaestro(log)));
    return;
  }
  await showVersion(await openMaestro(device, log));
}

async function showVersion(maestro) {
  const version = maestro.firmware;
  await maestro.close().catch(() => {});
  const { html, ok } = resultHtml({ phase: s.phase, modelName: maestro.model.name, installed: s.installed, version,
    fileVersion: s.file?.info.version, saved: s.saved, serialNumber: s.serialNumber });
  $("fw-result").innerHTML = html;
  report(`The ${maestro.model.name} is back, with firmware ${version}.`, { ok, error: !ok });
}

// Leaving the page (a link, a reload, closing the tab): close the serial port and the Maestro
// rather than leave them open.
window.addEventListener("pagehide", () => {
  s.bootloader?.close();
  s.maestro?.close().catch(() => {});
});

// ---- Start ----

$("fw-releases").innerHTML = table(["Version", "For", "Released", "What changed"],
  FIRMWARE_RELEASES.map(r => [r.version, r.models, r.date || "", esc(r.text)]));
showBuild($("build"));
const problem = webUsbProblem() ?? (!("serial" in navigator) ? "This browser has no Web Serial (navigator.serial). Use Chrome or Edge on a computer." : null);
$("support").innerHTML = problem ? `<span class="bad">${esc(problem)}</span>` : "WebUSB and Web Serial are available.";
if (problem) document.querySelectorAll("main button, main input, main select").forEach(el => { el.disabled = true; });
else update();
// For firmware.html's check that the page finished loading; a later failed load may retry again.
window.appStarted = true;
sessionStorage.removeItem("page-load-retried");
