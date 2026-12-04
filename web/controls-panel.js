// Live control: a slider per Servo channel and Low/High buttons per Output channel.
// These send targets only (SET_TARGET); they never change stored settings.

import { targetLimits, clamp, isOutputHigh } from "./maestro.js";
import { $, us, table, log } from "./ui.js";

// An Output's level, as low (0) or high (1) rather than off and on: which level is "off"
// depends on what is wired to the pin.
export const outputLevel = (target) => isOutputHigh(target) ? "high (1)" : "low (0)";

let loggedFirstTarget = false;
function sendTarget(maestro, ch, quarterUs) {
  maestro.setTargetSoon(ch, quarterUs).then(() => {
    if (!loggedFirstTarget) { log(`SET_TARGET worked (channel ${ch}, ${us(quarterUs)})`); loggedFirstTarget = true; }
  }, (e) => log(`setting channel ${ch}'s target failed: ${e.message ?? e}`));
}

const channelsIn = (settings, mode) => settings.channels.filter(c => c.mode === mode);

export function render({ settings }) {
  const servos = channelsIn(settings, "Servo"), outputs = channelsIn(settings, "Output");
  const last = settings.channels.length - 1;
  let html = "<h3>Servo control</h3>";
  html += !servos.length ? "<p>No channel is in Servo mode.</p>"
    : `<p class="note">Channels are numbered as on the board, 0 to ${last}. Turning a channel on sends ` +
      "its slider's target; turning it off sends target 0, which stops the pulses so the servo goes limp. " +
      '<button id="alloff">All off</button></p>' +
      table(["Ch", "On", "Target", "", ""], servos.map((c) => {
        const [lo, hi] = targetLimits(c);
        return [c.ch,
          `<input type="checkbox" id="en${c.ch}" aria-label="Channel ${c.ch} on">`,
          `<input type="range" id="sl${c.ch}" min="${lo}" max="${hi}" step="4" value="${clamp(c.neutral, lo, hi)}" ` +
            `aria-label="Channel ${c.ch} target" disabled>`,
          `<span id="val${c.ch}"></span>`,
          `<button id="neutral${c.ch}" disabled>Neutral</button>`];
      }));
  if (outputs.length)
    html += "<h3>Outputs</h3>" + table(["Ch", "State", "", ""], outputs.map(({ ch }) => [
      ch, `<span id="ostate${ch}"></span>`,
      `<button id="olow${ch}">Low (0)</button>`, `<button id="ohigh${ch}">High (1)</button>`]));
  return html;
}

// Each control starts from the Maestro's current target, so connecting never moves a servo.
export function wire({ maestro, settings, vars }) {
  const servos = channelsIn(settings, "Servo");
  for (const c of servos) {
    const ch = c.ch, [lo, hi] = targetLimits(c);
    const en = $(`en${ch}`), sl = $(`sl${ch}`), val = $(`val${ch}`), nb = $(`neutral${ch}`);
    const show = () => { val.textContent = en.checked ? us(+sl.value) : `off (${us(+sl.value)})`; };
    const { target } = vars.channels[ch];
    if (target) { en.checked = true; sl.value = clamp(target, lo, hi); }
    sl.disabled = nb.disabled = !en.checked;
    show();
    en.onchange = () => {
      sl.disabled = nb.disabled = !en.checked;
      sendTarget(maestro, ch, en.checked ? +sl.value : 0);
      show();
    };
    sl.oninput = () => { sendTarget(maestro, ch, +sl.value); show(); };
    nb.onclick = () => { sl.value = clamp(c.neutral, lo, hi); sl.oninput(); };
  }
  if (servos.length) $("alloff").onclick = () => {
    for (const { ch } of servos) {
      const en = $(`en${ch}`);
      if (en.checked) { en.checked = false; en.onchange(); }
    }
  };

  // Low sends the channel's min (below 1500 µs), High its max.
  for (const c of channelsIn(settings, "Output")) {
    const [lo, hi] = targetLimits(c);
    $(`olow${c.ch}`).onclick = () => sendTarget(maestro, c.ch, lo);
    $(`ohigh${c.ch}`).onclick = () => sendTarget(maestro, c.ch, hi);
  }
  update({ settings, vars });
}

// Show each Output's level from the latest status read.
export function update({ settings, vars }) {
  for (const c of channelsIn(settings, "Output")) $(`ostate${c.ch}`).textContent = outputLevel(vars.channels[c.ch].target);
}
