// Checks web/sequence-script.js: sequences made into Maestro script, looped (Copy sequence to
// script) or as subroutines (Copy all sequences to script). Each generated script must compile
// for the Micro and the Mini, and the stack analysis must find nothing wrong with it and show
// each frame sending the right target to the right channel.
// Run from the repository root with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { compileScript } from "../web/script-compiler.js";
import { analyzeStack } from "../web/stack-analyzer.js";
import { loopedScript, sequenceSubroutines, sentTarget } from "../web/sequence-script.js";

// Channels as settings.channels has them: min and max in units of 64 quarter-µs.
const ch = (n, mode = "Servo") => ({ ch: n, mode, min: 3968 / 64, max: 8000 / 64 });
const CHANNELS = [ch(0), ch(1), ch(2), ch(3, "Input"), ch(4, "Output"), ch(5)];
const sequence = (name, frames) =>
  ({ name, frames: frames.map(([duration, targets], i) => ({ name: `Frame ${i + 1}`, duration, targets })) });
const WAVE = sequence("Wave hello", [
  [500, [6000, 6000, 6000, 0, 3968, 6000]],
  [500, [7000, 6000, 6000, 0, 3968, 6000]],     // only channel 0 changes
  [40000, [7000, 6000, 6000, 0, 8000, 6000]],   // only the output; over 32767 ms
  [300, [7000, 6000, 6000, 0, 8000, 6000]],     // nothing changes
]);

// Compiles for both and checks the stack analysis is happy; returns the analysis.
function check(script) {
  for (const mini of [false, true]) {
    const compiled = compileScript(script, { mini });
    const analysis = analyzeStack(compiled, script);
    assert.deepEqual(analysis.warnings, [], `stack warnings (${mini ? "Mini" : "Micro"})`);
    if (mini) return analysis;
  }
}
// What a line's commands were given, from the stack analysis's tooltip.
const given = (analysis, script, text) => analysis.lines[script.split("\n").findIndex((l) => l.includes(text))].title.split("\n").slice(1);

test("sentTarget: inputs aren't sent, 0 stays off, others are held to min and max", () => {
  assert.equal(sentTarget(ch(3, "Input"), 6000), null);
  assert.equal(sentTarget(ch(0), 0), 0);
  assert.equal(sentTarget(ch(0), 3000), 3968);
  assert.equal(sentTarget(ch(0), 9000), 8000);
  assert.equal(sentTarget(ch(0), 6000), 6000);
});

test("a looped script: each frame sends what changed, then waits", () => {
  const script = loopedScript(WAVE, CHANNELS);
  const lines = script.split("\n");
  assert.ok(lines.includes("begin") && lines.includes("repeat"));
  // The first frame sends every channel but the input; then only what changed.
  assert.ok(lines.includes("  500 6000 6000 6000 3968 6000 set_ch_0..2_4..5   # Frame 1"));
  assert.ok(lines.includes("  500 7000 set_ch_0   # Frame 2"));
  assert.ok(lines.includes("  32767 8000 set_ch_4   # Frame 3") && lines.includes("  7233 delay"));
  assert.ok(lines.includes("  300 delay   # Frame 4"));
  // The helper sets channels from the last down (the last target is on top), skipping the input.
  assert.match(script, /sub set_ch_0\.\.2_4\.\.5\n {2}5 servo\n {2}4 servo\n {2}2 servo\n {2}1 servo\n {2}0 servo\n {2}delay\n {2}return/);
  const analysis = check(script);
  assert.deepEqual(given(analysis, script, "# Frame 1"),
    ["set_ch_0..2_4..5 500, 6000, 6000, 6000, 3968, 6000: servo target 6000, channel 5; servo target 3968, channel 4; " +
     "servo target 6000, channel 2; servo target 6000, channel 1; …"]);
  assert.deepEqual(given(analysis, script, "# Frame 2"), ["set_ch_0 500, 7000: servo target 7000, channel 0; delay ms 500"]);
  assert.equal(compileScript(script).bytecode.length, 67);
});

test("a sequence with no frames can't be looped", () => {
  assert.throws(() => loopedScript(sequence("Empty", []), CHANNELS), /"Empty" has no frames/);
});

test("subroutines: one per sequence, each playing it once, sharing the helpers", () => {
  const nod = sequence("Nod", [[250, [6000, 4000, 6000, 0, 3968, 6000]], [250, [6000, 8000, 6000, 0, 3968, 6000]]]);
  const { text, names } = sequenceSubroutines([WAVE, nod], CHANNELS);
  assert.deepEqual(names, ["Wave_hello", "Nod"]);
  // An empty script would run into the first subroutine, so the text starts with QUIT.
  assert.match(text, /^# Nothing runs by itself[^\n]*\n[^\n]*\nquit\n/);
  assert.equal(text.match(/^sub set_ch_0\.\.2_4\.\.5$/gm).length, 1, "shared helper defined once");
  assert.match(text, /sub Nod\n {2}250 6000 4000 6000 3968 6000 set_ch_0\.\.2_4\.\.5 {3}# Frame 1\n {2}250 8000 set_ch_1 {3}# Frame 2\n {2}return/);
  const analysis = check(text);
  assert.deepEqual(given(analysis, text, "250 8000 set_ch_1"), ["set_ch_1 250, 8000: servo target 8000, channel 1; delay ms 250"]);
  // Started from the Script tab or over USB: the subroutines are numbered in order.
  assert.deepEqual(compileScript(text).subroutines.slice(0, 2).map((s) => [s.number, s.name]), [[0, "WAVE_HELLO"], [1, "NOD"]]);
});

test("subroutines added to a script: names that can't be used or are taken are changed", () => {
  const script = "begin\n  0 get_position 500 less_than if wave endif\nrepeat\n\nsub wave\n  return\n";
  const seqs = ["wave", "begin", "123", "a#b c:", "", "wave"].map((n) => sequence(n, [[100, [6000, 6000, 6000, 0, 3968, 6000]]]));
  const { text, names } = sequenceSubroutines(seqs, CHANNELS, script);
  assert.deepEqual(names, ["wave_2", "seq_begin", "seq_123", "a_b_c", "sequence", "wave_3"]);
  assert.doesNotMatch(text, /^quit$/m, "no QUIT added to a script that has code");
  check(`${script}\n${text}`);
});

test("a helper already in the script is shared if it's the same, and not if it differs", () => {
  const same = "quit\nsub set_ch_0\n  0 servo\n  delay\n  return\n";
  const differs = "quit\nsub set_ch_0\nbegin\n  0 servo\n  delay\nrepeat\n";   // loops: not the same
  const seq = sequence("Move", [[100, [6000, 6000, 6000, 0, 3968, 6000]], [100, [7000, 6000, 6000, 0, 3968, 6000]]]);
  const a = sequenceSubroutines([seq], CHANNELS, same).text;
  assert.match(a, /7000 set_ch_0 /);
  assert.doesNotMatch(a, /^sub set_ch_0$/m);
  check(`${same}\n${a}`);
  const b = sequenceSubroutines([seq], CHANNELS, differs).text;
  assert.match(b, /7000 set_ch_0_2 /);
  assert.match(b, /^sub set_ch_0_2$/m);
  check(`quit\n${b}`);
});

test("every target is held to the channel's limits, and an output sends its level", () => {
  const seq = sequence("Limits", [[100, [100, 0, 9000, 0, 8000, 6000]]]);
  assert.match(loopedScript(seq, CHANNELS), / 100 3968 0 8000 8000 6000 set_ch_0\.\.2_4\.\.5 /);
});
