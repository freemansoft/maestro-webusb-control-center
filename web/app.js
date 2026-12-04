// The page: connecting, one shared status poll, and saving. Each panel draws one part:
//   device-panel.js    the Maestro's identity and device settings, with Save
//   file-panel.js      settings file export and import
//   channels-panel.js  stored channel settings, with Save
//   controls-panel.js  servo sliders and output buttons
//   status-panel.js    live status
// A panel has render(ctx) → HTML, wire(ctx), and optionally update(ctx) after each poll,
// where ctx is {maestro, settings, vars, save}.

import { webUsbProblem, chooseMaestro, watchUnplug } from "./connection.js";
import { $, esc, log, report } from "./ui.js";
import * as devicePanel from "./device-panel.js";
import * as filePanel from "./file-panel.js";
import * as channelsPanel from "./channels-panel.js";
import * as controlsPanel from "./controls-panel.js";
import * as statusPanel from "./status-panel.js";

const PANELS = [devicePanel, filePanel, channelsPanel, controlsPanel, statusPanel];
const POLL_MS = 250;

let session = null;   // {maestro, settings, stopWatching} while connected

// ---- Drawing ----

const context = (vars) => ({ maestro: session.maestro, settings: session.settings, vars, save });

// Read everything from the board, then draw and wire all panels. Reading comes first, so a
// failed read never leaves half-wired controls. drafts: unsaved row edits to put back.
async function refresh(drafts = new Map()) {
  const s = session;
  if (!s.maestro.model.supported) {
    $("out").innerHTML = `<h2>${esc(s.maestro.model.name)}</h2><p>Serial number <b>${esc(s.maestro.serialNumber)}</b></p>` +
      `<p class="bad">${esc(s.maestro.model.name)} is not decoded yet; only the Micro Maestro 6 is.</p>`;
    return;
  }
  s.settings = await s.maestro.readSettings();
  const vars = await s.maestro.getVariables();
  if (session !== s) return;          // disconnected while reading
  const ctx = context(vars);
  $("out").innerHTML = PANELS.map(p => p.render(ctx)).join("");
  for (const p of PANELS) p.wire(ctx);
  channelsPanel.restore(drafts);
  startPolling();
}

// If reading the board fails, say so and offer to try again rather than leave a dead page.
async function refreshOrOfferRetry(drafts) {
  try {
    await refresh(drafts);
  } catch (e) {
    report(`reading the Maestro failed: ${e.message ?? e}`, { error: true });
    $("out").innerHTML = '<p class="bad">Couldn\'t read the Maestro\'s settings. ' +
      '<button id="retry">Try again</button></p>';
    $("retry").onclick = () => refreshOrOfferRetry();
  }
}

// ---- Saving ----

// Run a save, then redraw from the board, keeping unsaved edits in the other channel rows
// unless keepEdits is false (a settings file replaces every row). The page, including
// Disconnect, is locked while it runs.
async function save(describe, ch, operation, { keepEdits = true } = {}) {
  const s = session;
  stopPolling();
  const drafts = keepEdits ? channelsPanel.snapshot(ch) : new Map();
  setLocked(true);
  try {
    await operation();
    report(describe, { ok: true });
  } catch (e) {
    report(`save failed: ${e.message ?? e}`, { error: true });
  }
  if (session === s) await refreshOrOfferRetry(drafts);
  setLocked(false);
}

function setLocked(locked) {
  document.querySelectorAll("#out button, #out input, #out select").forEach(el => { if (locked) el.disabled = true; });
  $("disconnect").disabled = locked || !session;
}

// ---- Polling ----

// One poll for all panels: each GET_VARIABLES result goes to every panel's update().
let polling = false, pollTimer = null;

function startPolling() {
  if (polling) return;
  polling = true;
  schedulePoll();
}

function stopPolling() {
  polling = false;
  clearTimeout(pollTimer);
  pollTimer = null;
}

function schedulePoll() {
  pollTimer = setTimeout(async () => {
    const s = session;
    if (!polling || !s) return;
    try {
      const vars = await s.maestro.getVariables();
      if (!polling || session !== s) return;
      const ctx = context(vars);
      for (const p of PANELS) p.update?.(ctx);
    } catch (e) {
      report(`reading status failed: ${e.message ?? e}`, { error: true });
      stopPolling();
      return;
    }
    schedulePoll();
  }, POLL_MS);
}

// ---- Connecting ----

// Close the device and reset the page. Safe to call more than once.
async function teardown(reason) {
  const s = session;
  stopPolling();
  session = null;
  if (s) {
    s.stopWatching();
    try {
      await s.maestro.close();
    } catch (e) {
      log(`closing failed: ${e.message ?? e}`);
    }
  }
  $("out").innerHTML = "";
  $("connect").disabled = false;
  $("disconnect").disabled = true;
  report(reason || "Not connected");
}

const problem = webUsbProblem();
$("support").innerHTML = problem ? `<span class="bad">${esc(problem)}</span>` : "WebUSB is available in this browser.";
$("connect").disabled = !!problem;

$("connect").onclick = async () => {
  $("connect").disabled = true;       // one connect at a time
  let maestro;
  try {
    maestro = await chooseMaestro(log);
  } catch (e) {
    report(`connect failed: ${e.message ?? e}`, { error: true });
    $("connect").disabled = false;
    return;
  }
  session = { maestro, settings: null, stopWatching: watchUnplug(maestro, () => teardown("The Maestro was unplugged.")) };
  $("disconnect").disabled = false;
  report(`connected to ${maestro.model.name}, serial ${maestro.serialNumber}`, { ok: true });
  await refreshOrOfferRetry();
};

// Disconnecting leaves each servo at its last target, as Pololu's Control Center does.
// Use "All off" first to stop the pulses.
$("disconnect").onclick = () => teardown("Disconnected");
