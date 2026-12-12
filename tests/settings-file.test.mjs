// Checks the parts of web/settings-file.js and web/sequence-file.js that run without a browser:
// writing settings and sequences files, converting a file's settings to what a Maestro stores,
// fitting sequences to a Maestro, and frames as Control Center's tab-separated text. Reading files needs the browser's DOMParser, which Node
// doesn't have, so parseSettingsFile and parseSequencesFile aren't tested here.
// Run from the repository root with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { serializeSettingsFile, settingsFromMaestro, settingsToMaestro } from "../web/settings-file.js";
import {
  serializeSequencesFile, fitToChannels, fitToLimits, limitServo, uniqueName, escapeXml, framesToText, framesFromText,
} from "../web/sequence-file.js";
import { modelFor } from "../web/models/index.js";
import { fakeMicro, connect } from "./fake-maestro.mjs";

const MICRO = modelFor(0x0089);

// A Micro with every device setting different from the defaults, channel 0 going to a home
// position with a speed and acceleration, and channel 4 an Input.
async function storedMicro() {
  const device = fakeMicro();
  for (const [id, size, value] of [[3, 1, 3], [4, 2, 1249], [6, 2, 100], [8, 1, 1], [9, 1, 0], [10, 1, 12], [25, 1, 5], [16, 1, 0x40]])
    device.setParam(id, size, value);
  device.setParam(30, 2, 6400);
  device.setParam(37, 1, 202);
  device.setParam(38, 1, 9);
  const input = 30 + 9 * 4;
  for (const [off, size, value] of [[0, 2, 1], [2, 1, 0], [3, 1, 16], [4, 2, 1024]]) device.setParam(input + off, size, value);
  return connect(device).readSettings();
}

const EXTRAS = {
  names: ['Arm "left" & <x>', "", "", "", "Pot", ""],
  sequences: [{ name: 'Wave & "hi"', frames: [{ name: "F<1>", duration: 500, targets: [6000, 0, 0, 0, 0, 0] }] }],
  script: "1 2 less_than # a<b & c\r\nquit",
};

test("a settings file is written in Control Center's layout, with names, sequences and script escaped", async () => {
  const stored = await storedMicro();
  const text = serializeSettingsFile(settingsFromMaestro(stored, EXTRAS), { periodMs: MICRO.timing.periodMs(stored.device.timing) });
  const servo = (i) => [`    <!--Channel ${i}-->`,
    `    <Channel name="" mode="Servo" min="3968" max="8000" homemode="Off" home="0" speed="0" acceleration="0" neutral="6000" range="1905" />`];
  assert.equal(text, [
    "<!--Pololu Maestro servo controller settings file, http://www.pololu.com/catalog/product/1350-->",
    '<UscSettings version="1">',
    "  <NeverSuspend>false</NeverSuspend>",
    "  <SerialMode>UART_FIXED_BAUD_RATE</SerialMode>",
    "  <FixedBaudRate>9600</FixedBaudRate>",
    "  <SerialTimeout>100</SerialTimeout>",
    "  <EnableCrc>true</EnableCrc>",
    "  <SerialDeviceNumber>12</SerialDeviceNumber>",
    "  <SerialMiniSscOffset>5</SerialMiniSscOffset>",
    '  <Channels ServosAvailable="6" ServoPeriod="156">',
    "    <!--Period = 19.968 ms-->",
    "    <!--Channel 0-->",
    '    <Channel name="Arm &quot;left&quot; &amp; &lt;x&gt;" mode="Servo" min="3968" max="8000" homemode="Goto" home="6400" speed="100" acceleration="9" neutral="6000" range="1905" />',
    ...servo(1), ...servo(2), ...servo(3),
    "    <!--Channel 4-->",
    '    <Channel name="Pot" mode="Input" min="0" max="1024" homemode="Ignore" home="0" speed="0" acceleration="0" neutral="1024" range="1905" />',
    ...servo(5),
    "  </Channels>",
    "  <Sequences>",
    '    <Sequence name="Wave &amp; &quot;hi&quot;">',
    '      <Frame name="F&lt;1&gt;" duration="500">6000 0 0 0 0 0</Frame>',
    "    </Sequence>",
    "  </Sequences>",
    '  <Script ScriptDone="true">1 2 less_than # a&lt;b &amp; c\r\nquit</Script>',
    "</UscSettings>",
  ].join("\r\n") + "\r\n");
});

test("a Maestro's settings, as a file's, convert back to exactly what it stores", async () => {
  const stored = await storedMicro();
  const { device, channels, notes, errors } = settingsToMaestro(settingsFromMaestro(stored, EXTRAS), MICRO);
  assert.deepEqual(errors, []);
  assert.deepEqual(notes, []);
  assert.deepEqual(device, stored.device);
  assert.deepEqual(channels, stored.channels.map(({ ch, ...c }) => c));
});

test("converting a file: what can't be stored is an error, what's rounded is a note", async () => {
  const file = settingsFromMaestro(await storedMicro());
  const convert = (changes) => settingsToMaestro({ ...file, ...changes }, MICRO);

  assert.deepEqual(convert({ fixedBaudRate: 115200 }).notes, ["Fixed baud rate 115200 is stored as 115385."]);
  assert.deepEqual(convert({ fixedBaudRate: 150 }).errors, ["Fixed baud rate 150 is too low to store."]);
  assert.deepEqual(convert({ serialDeviceNumber: 128 }).errors, ["Serial device number 128 is above 127."]);
  assert.deepEqual(convert({ miniSscOffset: 255 }).errors, ["Mini SSC offset 255 is above 254."]);
  assert.deepEqual(convert({ channels: file.channels.slice(1) }).errors, ["The file has 5 channels; the Micro Maestro 6 has 6."]);
  assert.deepEqual(convert({ timing: { miniMaestroServoPeriod: 80000, servoMultiplier: 1 } }).errors,
    ["The file has no ServosAvailable or ServoPeriod, so it isn't for a Micro Maestro 6."]);
  assert.deepEqual(convert({ timing: { servosAvailable: 7, servoPeriod: 156 } }).errors, ["Servos available 7 is outside 1–6."]);
  // Fewer servos available than servo channels: allowed, with a note (channel 4 is an Input).
  assert.deepEqual(convert({ timing: { servosAvailable: 4, servoPeriod: 156 } }).notes, ["Channel 5 is a Servo, but servos available is 4."]);

  const channel = (ch, changes) => file.channels.map((c, i) => (i === ch ? { ...c, ...changes } : c));
  assert.deepEqual(convert({ channels: channel(2, { mode: "Servo Multiplied" }) }).errors, ["Channel 2: the Micro Maestro 6 has no Servo Multiplied mode."]);
  assert.deepEqual(convert({ channels: channel(2, { mode: undefined }) }).errors, ["Channel 2: the Micro Maestro 6 has no such mode."]);
  assert.deepEqual(convert({ channels: channel(2, { min: 8000, max: 3968 }) }).errors, ["Channel 2: min must be below max."]);
  assert.deepEqual(convert({ channels: channel(2, { speed: 101 }) }).notes, ["Channel 2: speed 101 is stored as 100."]);

  // Booleans go to the right keys.
  const d = convert({ enableCrc: false, neverSuspend: true }).device;
  assert.deepEqual([d.enableCrc, d.neverSuspend], [0, 1]);
});

test("a sequences file is written with the sequences element and Windows line endings", () => {
  const text = serializeSequencesFile(EXTRAS.sequences, { channels: 6 });
  assert.equal(text, [
    "<!--Pololu Maestro sequences, saved by Maestro WebUSB Control Center. Each frame lists one target",
    "    per channel in quarter-microseconds (6000 = 1500 us); 0 is off. Control Center settings files",
    "    hold sequences in this same <Sequences> element.-->",
    '<MaestroSequences version="1" channels="6">',
    "  <Sequences>",
    '    <Sequence name="Wave &amp; &quot;hi&quot;">',
    '      <Frame name="F&lt;1&gt;" duration="500">6000 0 0 0 0 0</Frame>',
    "    </Sequence>",
    "  </Sequences>",
    "</MaestroSequences>",
  ].join("\r\n") + "\r\n");
  assert.match(serializeSequencesFile([]), /\r\n {2}<Sequences \/>\r\n/);
  assert.equal(escapeXml(`a&b<c>"d"'e`), "a&amp;b&lt;c&gt;&quot;d&quot;'e");
});

test("sequences are fitted to the Maestro's channels: missing targets off, extra ones dropped", () => {
  const seqs = [
    { name: "Short", frames: [{ name: "F", duration: 1, targets: [6000, 7000] }] },
    { name: "Long", frames: [{ name: "F", duration: 1, targets: [1, 2, 3, 4, 5, 6, 7, 8] }, { name: "G", duration: 1, targets: [1, 2, 3] }] },
    { name: "Right", frames: [{ name: "F", duration: 1, targets: [1, 2, 3, 4, 5, 6] }] },
  ];
  const notes = [];
  fitToChannels(seqs, 6, notes);
  assert.deepEqual(seqs[0].frames[0].targets, [6000, 7000, 0, 0, 0, 0]);
  assert.deepEqual(seqs[1].frames.map((f) => f.targets), [[1, 2, 3, 4, 5, 6], [1, 2, 3, 0, 0, 0]]);
  assert.deepEqual(seqs[2].frames[0].targets, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(notes, [
    '"Short" has frames with 2 targets; this Maestro has 6 channels, so missing targets are off (0).',
    '"Long" has frames with 8 or 3 targets; this Maestro has 6 channels, so extra targets are dropped and missing targets are off (0).',
  ]);
});

test("limitServo holds a servo target to the channel's min and max, leaving off and other modes alone", () => {
  const servo = { ch: 0, mode: "Servo", min: 62, max: 125 };   // 3968–8000
  assert.equal(limitServo(servo, 3000), 3968);
  assert.equal(limitServo(servo, 9000), 8000);
  assert.equal(limitServo(servo, 6000), 6000);
  assert.equal(limitServo(servo, 0), 0);                        // off
  assert.equal(limitServo({ ...servo, mode: "Servo Multiplied" }, 9000), 8000);
  assert.equal(limitServo({ ...servo, mode: "Output" }, 9000), 9000);
});

test("fitToLimits fixes every frame's servo targets, with a note for each", () => {
  const channels = [{ ch: 0, mode: "Servo", min: 62, max: 125 }, { ch: 1, mode: "Input", min: 0, max: 16 }];
  const seqs = [{ name: "Wave", frames: [{ name: "Up", duration: 500, targets: [9000, 1023] },
    { name: "Down", duration: 500, targets: [6000, 0] }] }];
  const notes = fitToLimits(seqs, channels);
  assert.deepEqual(seqs[0].frames.map(f => f.targets), [[8000, 1023], [6000, 0]]);
  assert.deepEqual(notes, ['"Wave", Up, channel 0: 2250 µs is above the max, so it is now 2000 µs.']);
});

test("uniqueName numbers a taken name", () => {
  assert.equal(uniqueName("Wave", ["Nod"]), "Wave");
  assert.equal(uniqueName("Wave", ["Wave"]), "Wave (2)");
  assert.equal(uniqueName("Wave", ["Wave", "Wave (2)"]), "Wave (3)");
});

test("frames copy as Control Center's tab-separated text: name, duration, targets, one line each", () => {
  const frames = [
    { name: "Up", duration: 500, targets: [6000, 0, 8000] },
    { name: "Tab\there\r\nand a break", duration: 0, targets: [4000, 7000, 0] },
  ];
  const text = framesToText(frames);
  assert.equal(text, "Up\t500\t6000\t0\t8000\r\nTab here and a break\t0\t4000\t7000\t0\r\n");
  assert.deepEqual(framesFromText(text), [frames[0], { ...frames[1], name: "Tab here and a break" }]);
  assert.equal(framesToText([]), "");
});

test("pasted frames are read as Control Center reads them, with a warning for each fix", () => {
  const warnings = [];
  const text = [
    "Up\t500\t6000\t0",
    "",                                  // blank: skipped quietly
    '"Say ""hi"""\tsoon\t6000\t-1\t\t',  // quoted by a spreadsheet; bad duration and target; empty cells
    "just a name\t100",                 // no targets: skipped
    "\t20\t1\t2",                       // no name
    `${"x".repeat(90)}\t65536\t65535`,
  ].join("\n");
  assert.deepEqual(framesFromText(text, warnings), [
    { name: "Up", duration: 500, targets: [6000, 0] },
    { name: 'Say "hi"', duration: 500, targets: [6000, 0] },
    { name: "Frame 3", duration: 20, targets: [1, 2] },
    { name: "x".repeat(80), duration: 500, targets: [65535] },
  ]);
  assert.deepEqual(warnings, [
    '"Say "hi"": duration "soon" isn\'t a whole number from 0 to 65535; using 500 ms.',
    '"Say "hi"": a target wasn\'t a whole number from 0 to 65535 (quarter-µs) and was read as 0.',
    "Line 4 doesn't have a name, a duration and targets, separated by tabs, so it was skipped.",
    "Line 6: the name is cut to 80 characters.",
    `"${"x".repeat(80)}": duration "65536" isn't a whole number from 0 to 65535; using 500 ms.`,
  ]);
  assert.deepEqual(framesFromText("no tabs at all\r\n"), []);
});
