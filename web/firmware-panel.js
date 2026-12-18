// The Settings tab's Firmware fold, closed until clicked, at the bottom of the tab: the
// Maestro's firmware version, the latest for its model and what the newer versions fix.
// It links to the upgrade page (firmware.html), which is experimental and full of warnings, after
// pointing to Pololu's Control Center as the proven way.

import { USER_GUIDE } from "./maestro-settings.js";
import { newerReleases } from "./firmware-file.js";
import { esc } from "./ui.js";

export function render({ maestro }) {
  const { latest } = maestro.model.firmware, installed = maestro.firmware;
  const newer = newerReleases(maestro.model, installed);
  return '<details class="help firmware-fold"><summary>Firmware' +
    (newer.length ? ` (${latest} is available)` : "") + "</summary>" +
    `<p class="note">This ${esc(maestro.model.name)} has firmware <b>${esc(installed)}</b>. ` +
    (newer.length ? `The latest for it is <b>${latest}</b>:</p><ul class="note">` +
      newer.map(r => `<li><b>${r.version}</b> (${r.date}): ${esc(r.text)}</li>`).join("") + "</ul>"
      : "That's the latest for it.</p>") +
    `<p class="note">Most people never need to upgrade. The proven way is Pololu's Control Center on Windows or ` +
    `Linux (<a href="${USER_GUIDE}#4.f" target="_blank" rel="noopener">user's guide 4.f</a>).</p>` +
    '<p class="note"><a href="firmware.html">This app\'s firmware page</a> (experimental) ' +
    (newer.length ? "upgrades" : "reinstalls") +
    " the firmware from a file you download from Pololu. It erases the firmware first and resets every setting to its default.</p>" +
    "</details>";
}

export function wire() {}
