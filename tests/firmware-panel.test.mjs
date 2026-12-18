// Checks web/firmware-panel.js: the Settings tab's Firmware fold. Run with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { render } from "../web/firmware-panel.js";
import micro from "../web/models/micro-maestro-6.js";
import mini18 from "../web/models/mini-maestro-18.js";

const text = (html) => html.replace(/<\/?(p|li|ul|ol|div|summary|details)\b[^>]*>/g, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const fold = (model, firmware) => render({ maestro: { model, firmware } });

test("the fold starts closed", () => {
  assert.match(fold(micro, "1.04"), /^<details class="help firmware-fold"><summary>/);
  assert.doesNotMatch(fold(micro, "1.04"), /<details[^>]* open/);
});

test("on the latest firmware: says so, and offers the page for a reinstall", () => {
  const html = fold(micro, "1.04");
  const t = text(html);
  assert.match(t, /^Firmware This Micro Maestro 6 has firmware 1\.04\. That's the latest for it\./);
  assert.match(t, /This app's firmware page \(experimental\) reinstalls the firmware/);
  assert.match(html, /<a href="firmware\.html">/);
});

test("on older firmware: the summary, what's newer, and the page for an upgrade", () => {
  const html = fold(mini18, "1.02");
  const t = text(html);
  assert.match(html, /<summary>Firmware \(1\.03 is available\)<\/summary>/);
  assert.match(t, /This Mini Maestro 18 has firmware 1\.02\. The latest for it is 1\.03:/);
  assert.match(t, /1\.03 \(2016-05-06\): The Maestro works on macOS 10\.11 and later\./);
  assert.match(t, /firmware page \(experimental\) upgrades the firmware/);
});

test("the link is always there, after Pololu's Control Center as the proven way", () => {
  for (const html of [fold(micro, "1.04"), fold(mini18, "1.02"), fold(mini18, "1.03")]) {
    const t = text(html);
    assert.ok(t.indexOf("Pololu's Control Center") < t.indexOf("firmware page"));
    assert.match(html, /href="[^"]*#4\.f" target="_blank" rel="noopener">user's guide 4\.f/);
    assert.match(t, /erases the firmware first and resets every setting to its default/);
  }
});
