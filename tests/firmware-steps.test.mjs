// Checks web/firmware-steps.js: the firmware upgrade page's decisions and text, with no page.
// Run with:  node --test
// The page itself (firmware-page.js) only puts these on the page and talks to the devices
// (bootloader.js is checked in bootloader.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  stepStates, typedMatches, bootloaderPortProblem, isTheMaestro, identityHtml, fileCheckHtml, resultHtml,
  NOT_BACK_HTML, BOOTLOADERS, UNSAFE_TO_LEAVE,
} from "../web/firmware-steps.js";
import micro from "../web/models/micro-maestro-6.js";
import mini18 from "../web/models/mini-maestro-18.js";
import mini24 from "../web/models/mini-maestro-24.js";

const text = (html) => html.replace(/<\/?(p|li|ul|ol|div|summary|details)\b[^>]*>/g, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const GOOD_FILE = { check: { errors: [] } };
const BAD_FILE = { check: { errors: ["wrong model"] } };

// The page's state when it opens, and a form with nothing filled in.
const start = (more = {}) => ({ phase: "prepare", model: null, recovery: false, saved: false, file: null,
  maestro: null, portReady: false, busy: false, ...more });
const blank = (more = {}) => ({ safeLoad: false, safeUsb: false, typed: "", modelChosen: false, ...more });
const enabledIds = (r) => Object.keys(r.enabled).filter(id => r.enabled[id]).sort();
const marks = (r) => Object.values(r.steps).join(" ");

test("when the page opens only Connect and the recovery list can be used", () => {
  const r = stepStates(start(), blank());
  assert.deepEqual(enabledIds(r), ["fw-connect", "fw-model"]);
  assert.equal(marks(r), "current locked locked locked locked locked locked locked");
  assert.equal(r.readyShown, false);
  assert.equal(r.guardUnload, false);
});

test("the steps unlock one at a time, in order", () => {
  const maestro = {};
  // Connected: saving is next.
  let r = stepStates(start({ model: mini18, maestro }), blank());
  assert.equal(marks(r), "done current locked locked locked locked locked locked");
  assert.equal(r.enabled["fw-save"], true);
  assert.equal(r.enabled["fw-file"], false);
  // Saved: the file is next.
  r = stepStates(start({ model: mini18, maestro, saved: true }), blank());
  assert.equal(marks(r), "done done current locked locked locked locked locked");
  assert.deepEqual([r.enabled["fw-file"], r.enabled["fw-reinstall"], r.enabled["fw-safe-load"]], [true, true, false]);
  // A file that doesn't check out keeps the next step locked.
  r = stepStates(start({ model: mini18, maestro, saved: true, file: BAD_FILE }), blank());
  assert.equal(r.steps["step-safe"], "locked");
  // A good file: the two safety boxes are next.
  r = stepStates(start({ model: mini18, maestro, saved: true, file: GOOD_FILE }), blank());
  assert.equal(marks(r), "done done done current locked locked locked locked");
  assert.deepEqual([r.enabled["fw-safe-load"], r.enabled["fw-safe-usb"], r.enabled["fw-typed"]], [true, true, false]);
  // One box isn't enough.
  r = stepStates(start({ model: mini18, maestro, saved: true, file: GOOD_FILE }), blank({ safeLoad: true }));
  assert.equal(r.steps["step-confirm"], "locked");
  // Both boxes: type the name.
  r = stepStates(start({ model: mini18, maestro, saved: true, file: GOOD_FILE }), blank({ safeLoad: true, safeUsb: true }));
  assert.equal(marks(r), "done done done done current locked locked locked");
  assert.deepEqual([r.enabled["fw-typed"], r.enabled["fw-start"]], [true, false]);
  // The right name: the restart button.
  r = stepStates(start({ model: mini18, maestro, saved: true, file: GOOD_FILE }),
    blank({ safeLoad: true, safeUsb: true, typed: "Mini Maestro 18" }));
  assert.equal(r.enabled["fw-start"], true);
  assert.equal(r.guardUnload, false);
});

test("going back on an earlier step locks the later ones again", () => {
  // The file stops checking out (say, a different Maestro was connected): the boxes and name lock.
  const r = stepStates(start({ model: mini18, maestro: {}, saved: true, file: BAD_FILE }),
    blank({ safeLoad: true, safeUsb: true, typed: "Mini Maestro 18" }));
  assert.deepEqual([r.enabled["fw-safe-load"], r.enabled["fw-typed"], r.enabled["fw-start"]], [false, false, false]);
  assert.equal(r.steps["step-confirm"], "locked");
});

test("saving needs the Maestro connected; recovery skips saving", () => {
  // Already in its bootloader: no Maestro to save from, and nothing to save.
  const r = stepStates(start({ model: mini18, recovery: true }), blank({ modelChosen: true }));
  assert.equal(r.enabled["fw-save"], false);
  assert.equal(r.steps["step-save"], "done");
  assert.equal(r.steps["step-file"], "current");
  // The recovery button needs a model chosen in the list.
  assert.equal(stepStates(start(), blank({ modelChosen: true })).enabled["fw-recover"], true);
  assert.equal(stepStates(start(), blank()).enabled["fw-recover"], false);
});

test("while a step runs nothing can be used", () => {
  const r = stepStates(start({ model: mini18, maestro: {}, saved: true, file: GOOD_FILE, busy: true }),
    blank({ safeLoad: true, safeUsb: true, typed: "Mini Maestro 18" }));
  assert.deepEqual(enabledIds(r), []);
});

test("after the restart only the bootloader steps can be used, and leaving the page is guarded", () => {
  const ready = { model: mini18, saved: true, file: GOOD_FILE };
  const form = blank({ safeLoad: true, safeUsb: true, typed: "Mini Maestro 18" });
  // Waiting for the bootloader to appear.
  let r = stepStates(start({ ...ready, phase: "bootloader" }), form);
  assert.deepEqual(enabledIds(r), []);
  assert.equal(r.steps["step-port"], "current");
  assert.equal(r.steps["step-confirm"], "done");
  assert.equal(r.guardUnload, true);
  // It has had time to appear: choose its port.
  r = stepStates(start({ ...ready, phase: "bootloader", portReady: true }), form);
  assert.deepEqual(enabledIds(r), ["fw-port"]);
  // The handshake worked: install or leave.
  r = stepStates(start({ ...ready, phase: "ready" }), form);
  assert.deepEqual(enabledIds(r), ["fw-cancel", "fw-install"]);
  assert.equal(r.readyShown, true);
  // Installing: nothing, and the install step is current.
  r = stepStates(start({ ...ready, phase: "installing" }), form);
  assert.deepEqual(enabledIds(r), []);
  assert.equal(marks(r), "done done done done done done current locked");
  assert.equal(r.guardUnload, true);
});

test("the end states", () => {
  const ready = { model: mini18, saved: true, file: GOOD_FILE };
  const form = blank({ safeLoad: true, safeUsb: true, typed: "Mini Maestro 18" });
  const done = stepStates(start({ ...ready, phase: "done" }), form);
  assert.equal(marks(done), "done done done done done done done current");
  assert.equal(done.guardUnload, false);
  // Failed: the result shows, and leaving is still guarded (the Maestro may be erased).
  const failed = stepStates(start({ ...ready, phase: "failed" }), form);
  assert.equal(failed.steps["step-done"], "current");
  assert.equal(failed.guardUnload, true);
  // Left without erasing: the install step was never reached.
  const left = stepStates(start({ ...ready, phase: "left" }), form);
  assert.equal(left.steps["step-install"], "locked");
  assert.equal(left.steps["step-done"], "current");
  assert.equal(left.guardUnload, false);
  assert.deepEqual(UNSAFE_TO_LEAVE, ["bootloader", "ready", "installing", "failed"]);
});

test("the typed name must be the Maestro's, ignoring case and spaces around it", () => {
  assert.equal(typedMatches("Mini Maestro 18", mini18), true);
  assert.equal(typedMatches("  mini maestro 18 ", mini18), true);
  assert.equal(typedMatches("Mini Maestro 24", mini18), false);
  assert.equal(typedMatches("Mini Maestro", mini18), false);
  assert.equal(typedMatches("", mini18), false);
  assert.equal(typedMatches("Mini Maestro 18", null), false);
});

test("a Maestro's own serial port isn't its bootloader", () => {
  for (const model of [micro, mini18, mini24]) {
    const problem = bootloaderPortProblem(model.productId, mini18);
    assert.match(problem, new RegExp(`the ${model.name}'s own serial port`));
  }
});

test("another model's bootloader is refused; unknown ones are left to the handshake", () => {
  assert.equal(bootloaderPortProblem(0x008e, mini18), null);          // the Mini 18's, measured
  assert.match(bootloaderPortProblem(0x008e, micro), /Mini Maestro 18's bootloader, not the Micro Maestro 6's/);
  assert.equal(bootloaderPortProblem(0x1234, micro), null);
  assert.deepEqual(BOOTLOADERS, { 0x008e: "usc03b" });
});

test("the Maestro coming back is matched by vendor, model and serial number", () => {
  const device = { vendorId: 0x1ffb, productId: mini18.productId, serialNumber: "00516883" };
  assert.equal(isTheMaestro(device, mini18, "00516883"), true);
  assert.equal(isTheMaestro(device, mini18, "00012381"), false);          // another Mini 18
  assert.equal(isTheMaestro(device, micro, "00516883"), false);          // another model
  assert.equal(isTheMaestro({ ...device, vendorId: 0x1234 }, mini18, "00516883"), false);
  assert.equal(isTheMaestro(device, mini18, null), true);                // recovery: no serial number known
});

test("step 1 describes the Maestro and its firmware", () => {
  assert.equal(identityHtml({ model: null }), "");
  assert.equal(text(identityHtml({ model: mini18, installed: "1.02", serialNumber: "00516883" })),
    "Mini Maestro 18, serial number 00516883, firmware 1.02. The latest for it is 1.03. " +
    "What changed since: 1.03: The Maestro works on macOS 10.11 and later.");
  assert.match(text(identityHtml({ model: micro, installed: "1.04", serialNumber: "00012381" })),
    /firmware 1\.04\. That's the latest for it\. There's nothing to upgrade unless you need to reinstall it\.$/);
  assert.equal(text(identityHtml({ model: micro, recovery: true })),
    "Micro Maestro 6, in its bootloader: its firmware version isn't known. The latest for it is 1.04.");
});

test("step 3 describes the file and its check", () => {
  const info = { code: "usc03b", version: "1.03", records: 936, dataBytes: 14944 };
  const html = (check, installed) => text(fileCheckHtml({ name: "usc03b_v1.03.pgm", info, check, installed }));
  assert.equal(html({ errors: [], same: false }, "1.02"),
    "usc03b_v1.03.pgm: firmware 1.03 for the Mini Maestro 18, 936 records, 14,944 bytes of firmware " +
    "(encrypted: only the bootloader can read it). It replaces 1.02.");
  assert.match(html({ errors: [], same: true }, "1.03"), /It reinstalls 1\.03\.$/);
  assert.match(html({ errors: [], same: false }, null), /It can be installed\.$/);
  assert.match(html({ errors: ["For another model.", "Older."] }, "1.02"), /For another model\. Older\.$/);
  // A file that isn't Pololu's has no code to describe.
  assert.match(text(fileCheckHtml({ name: "x.pgm", info: { records: 0, dataBytes: 0 }, check: { errors: ["no"] } })),
    /^x\.pgm: 0 records/);
  // File names are escaped.
  assert.match(fileCheckHtml({ name: "<b>.pgm", info, check: { errors: [] } }), /&lt;b&gt;\.pgm/);
});

test("after an upgrade: the new version and what to do now, with the saved file named", () => {
  const { html, ok } = resultHtml({ phase: "done", modelName: "Mini Maestro 18", installed: "1.02", version: "1.03",
    fileVersion: "1.03", saved: true, serialNumber: "00516883" });
  assert.equal(ok, true);
  const t = text(html);
  assert.match(t, /^Firmware 1\.02 → 1\.03 The Mini Maestro 18 has firmware 1\.03\./);
  assert.match(t, /serial mode is UART, detect baud rate/);
  // The steps, in order: the Settings tab, reconnect, import the file.
  assert.deepEqual([...html.matchAll(/<li>/g)].length, 3);
  assert.match(t, /What to do now: Go to the control center's Settings tab\. Click Connect to Maestro there and choose the Mini Maestro 18\. It restarted, so the control center has to connect again/);
  assert.match(t, /choose maestro_00516883_settings\.xml, the file you saved in step 2, then check the changes it lists and click Apply to Maestro\.$/);
  assert.match(html, /href="\.\/#settings"/);
});

test("after a reinstall from recovery, with nothing saved", () => {
  const { html, ok } = resultHtml({ phase: "done", modelName: "Micro Maestro 6", installed: null, version: "1.04",
    fileVersion: "1.04", saved: false, serialNumber: null });
  assert.equal(ok, true);
  const t = text(html);
  assert.match(t, /^Firmware unknown → 1\.04/);
  assert.match(t, /choose a settings file you saved earlier, if you have one, then/);
  assert.match(t, /Without a saved file, set the channels, serial mode and script again by hand\.$/);
  assert.equal([...html.matchAll(/<li>/g)].length, 4);
});

test("leaving the bootloader without erasing", () => {
  const { html, ok } = resultHtml({ phase: "left", modelName: "Mini Maestro 18", installed: "1.02", version: "1.02",
    fileVersion: "1.03", saved: true, serialNumber: "00516883" });
  assert.equal(ok, true);
  const t = text(html);
  assert.match(t, /^Firmware 1\.02 → 1\.02 Nothing was erased: the Mini Maestro 18 is as it was, settings and all\./);
  assert.doesNotMatch(t, /Import settings file/);
  assert.equal([...html.matchAll(/<li>/g)].length, 2);
});

test("a version other than the one installed is an error", () => {
  const done = resultHtml({ phase: "done", modelName: "Mini Maestro 18", installed: "1.02", version: "1.02",
    fileVersion: "1.03", saved: true, serialNumber: "00516883" });
  assert.equal(done.ok, false);
  assert.equal(text(done.html), "Firmware 1.02 → 1.02 Expected 1.03, but the Maestro reports 1.02.");
  const left = resultHtml({ phase: "left", modelName: "Mini Maestro 18", installed: "1.02", version: "1.03",
    fileVersion: "1.03" });
  assert.equal(left.ok, false);
});

test("when the Maestro doesn't come back the page says to replug it, and to reset a hub", () => {
  const t = text(NOT_BACK_HTML);
  assert.match(t, /didn't come back within 15 seconds/);
  assert.match(NOT_BACK_HTML, /<button id="fw-check">Connect and check its firmware<\/button>/);
  assert.match(t, /unplug the hub from the computer and plug it back in/);
});
