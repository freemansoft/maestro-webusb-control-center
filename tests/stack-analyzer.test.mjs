// Checks the stack column (web/stack-analyzer.js): what it shows on the samples and Pololu's
// examples, and the warnings it gives for scripts that go wrong only when run.
// Run from the repository root with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileScript } from "../web/script-compiler.js";
import { analyzeStack } from "../web/stack-analyzer.js";
import { cases, compileAny } from "./stack-snapshots.mjs";

const analyze = (source, mini = false) => analyzeStack(compileScript(source, { mini }), source);
// The column's text for each line, "" where it shows nothing.
const texts = (result) => result.lines.map((l) => l?.text ?? "");
const column = (source, mini) => texts(analyze(source, mini));
// The index of the first line containing text, or that is exactly text (trimmed).
const lineOf = (source, text) => source.split("\n").findIndex((l) => l.includes(text));
const lineIs = (source, text) => source.split("\n").findIndex((l) => l.trim() === text);
// The tooltip's lines.
const tooltip = (line) => line.title.split("\n");
const sample = (path) => readFileSync(new URL(`../samples/${path}`, import.meta.url), "utf8");

test("numbers pushed together are used one at a time by a subroutine", () => {
  const src = sample("02d-sweep-one-line.txt");
  const r = analyze(src), col = texts(r);
  assert.equal(col[lineOf(src, "80 70 60 50 40")], "80 · 70 · 60 · 50 · 40");
  assert.equal(col[lineOf(src, "step step")], "step(40), step(50), step(60), step(70), step(80) → empty");
  assert.equal(col[lineOf(src, "sub step")], "takes x · gives nothing");
  assert.equal(col[lineOf(src, "100 times")], "x × 100");
  // The tooltip starts with the line's full text, then each call: the first takes the last
  // number pushed, the 40, so servo 0 gets 4000.
  assert.equal(tooltip(r.lines[lineOf(src, "step step")])[0], col[lineOf(src, "step step")]);
  assert.equal(tooltip(r.lines[lineOf(src, "step step")])[1], "step 40: servo target 4000, channel 0; delay ms 500");
  assert.equal(col[lineOf(src, "repeat")], "↻ same stack each pass");
});

test("a value that changes each time round a loop is named", () => {
  const src = sample("mini/01-pwm-fade.txt"), col = column(src, true);
  assert.equal(col[lineOf(src, "80 plus")], "n1 + 80");
  assert.equal(col[lineOf(src, "80 minus")], "n2 − 80");
  // Where each starts, it says what it is.
  assert.equal(col[lineOf(src, "begin dup 4080 less_than while")], "n1   (n1 starts as 0, then n1 + 80 each pass)");
  assert.equal(col[lineOf(src, "begin dup 0 greater_than while")], "n2   (n2 starts as n1, then n2 − 80 each pass)");
});

test("values are followed through commands, IF … ELSE and the mailbox", () => {
  let src = sample("mini/06-mailbox.txt"), col = column(src, true);
  assert.equal(col[lineOf(src, "2 get_position")], "pos(ch 2)");
  assert.equal(col[lineOf(src, "3968 minus 0 max")], "max(pos(ch 2) − 3968, 0)");
  assert.equal(col[lineOf(src, "4080 pwm")], "pwm(on time min(max(…, 0), 4080), period 4080) → empty");
  src = sample("03b-pot-three-positions.txt"); col = column(src);
  assert.equal(col[lineOf(src, "if 6000 else 8000 endif")], "pos(ch 4) · n1   (n1 is 6000 or 8000)");
  assert.equal(col[lineIs(src, "endif")], "pos(ch 4) · n2   (n2 is 4000 or n1)");
  assert.equal(col[lineOf(src, "drop")], "empty");
});

test("PEEK and POKE work on places counted from the bottom", () => {
  assert.deepEqual(column("5 7 0 poke\n10 20 30 1 peek", true), ["poke(value 7, place 0) → 7", "7 · 10 · 20 · 30 · 10"]);
  const src = sample("mini/04-peek-poke.txt");
  assert.equal(column(src, true)[lineOf(src, "0 peek 1 plus 0 poke")], "poke(value n1 + 1, place 0) → n1 + 1");
});

test("stack commands, and arithmetic on known numbers", () => {
  assert.deepEqual(column("1 2 3\nrot\nswap\nover\n2 pick\n3 roll\ndrop drop"),
    ["1 · 2 · 3", "2 · 3 · 1", "2 · 1 · 3", "2 · 1 · 3 · 1", "2 · 1 · 3 · 1 · 1", "2 · 3 · 1 · 1 · 1", "2 · 3 · 1"]);
  assert.deepEqual(column("6 7 times 2 minus\n-5 negate\ndepth"), ["40", "40 · 5", "40 · 5 · 2"]);
});

test("a subroutine's arguments, results and use of the whole stack", () => {
  const src = "1 2 add quit\nsub add\n  plus\n  return";
  const col = column(src);
  assert.deepEqual(col.slice(0, 2), ["add(1, 2) → stops", "takes a b · gives a + b"]);
  assert.deepEqual(tooltip(analyze(src).lines[0]), ["add(1, 2) → stops", "add 1, 2"]);
  const table = sample("02e-sweep-table.txt");
  const tableColumn = column(table);
  assert.equal(tableColumn[lineOf(table, "sub play_all")], "uses up the stack · gives nothing");
  assert.equal(tableColumn[lineIs(table, "play_all")], "play_all(the whole stack) → empty");
});

test("code after a loop that never ends is marked as never running", () => {
  const src = "begin\n  0 get_position 4 times\n  4080 min\n  4080 pwm\nrepeat\n\n# flash light\nbegin\n  8000 12 servo 500 delay\nrepeat";
  const r = analyze(src, true), col = texts(r);
  assert.equal(col[3], "pwm(on time min(pos(ch 0) × 4, 4080), period 4080) → empty");
  assert.deepEqual(col.slice(7), ["⚠ never runs", "never runs", "never runs"]);
  assert.deepEqual(r.warnings.map((w) => w.line), [8]);
  assert.match(r.warnings[0].message, /^This never runs/);
});

test("a subroutine whose loop keeps taking numbers never returns, and has no argument count", () => {
  // From a user's script: frame_0..2 loops with no RETURN, taking 4 numbers each time round.
  const src = ["sub regular", "  500 5120 5120 5120 0 0 0 frame_0..5", "  500 6656 6656 6656 frame_0..2",
    "  500 5120 5120 5120 frame_0..2", "return", "sub frame_0..5", "  5 servo 4 servo 3 servo 2 servo 1 servo 0 servo",
    "  delay", "  return", "sub frame_0..2", "begin", "  2 servo 1 servo 0 servo", "  delay", "  repeat"].join("\n");
  const r = analyze(src), col = texts(r);
  assert.equal(col[0], "takes nothing · doesn't return");
  assert.equal(col[2], "frame_0..2(numbers until they run out) → …");
  assert.equal(col[3], "⚠ never runs");
  assert.equal(col[9], "takes ? (a loop keeps taking numbers) · doesn't return");
  assert.equal(col[13], "⚠ loop: −4 each pass");
  assert.deepEqual(r.warnings.map((w) => w.line), [4, 14]);
});

test("each timer reading has its own name, so time differences read as now minus then", () => {
  const src = ["get_ms", "begin", "  get_ms over minus 10 greater_than", "  if drop get_ms endif", "repeat"].join("\n");
  const col = column(src);
  assert.equal(col[0], "ms1   (ms1 = the time now, in ms)");
  assert.equal(col[2], "n1 · (ms2 − n1) > 10   (ms2 = the time now, in ms)");
  assert.equal(col[3], "n2   (ms3 = the time now, in ms; n2 is n1 or ms3)");
  assert.deepEqual(column("get_ms 100 plus"), ["ms + 100   (ms = the time now, in ms)"]);   // one reading: just "ms"
});

test("a timer reading inside a subroutine is a different reading at each call", () => {
  const src = "now 50 delay now minus\nquit\nsub now\n  get_ms\n  return";
  const col = column(src);
  assert.equal(col[0], "now(), delay(ms 50), now() → ms1 − ms2   " +
    "(ms1 = the time when the 1st now reads it, in ms; ms2 = the time when the 2nd now reads it, in ms)");
  assert.equal(col[2], "takes nothing · gives ms3");
  assert.equal(col[3], "ms3   (ms3 = the time now, in ms)");
});

test("numbers on several lines are one instruction, but each line shows its own", () => {
  // From a user's script: three 20s on their own lines after a comparison.
  const src = "begin\n  button if 1 drop endif\nrepeat\nsub button\n  18 get_position 500 less_than\n  20\n  20\n  20\n  return";
  const col = column(src);
  assert.deepEqual(col.slice(4, 9), ["pos(ch 18) < 500", "pos(ch 18) < 500 · 20", "pos(ch 18) < 500 · 20 · 20",
    "pos(ch 18) < 500 · 20 · 20 · 20", "returns · leaves pos(ch 18) < 500 · 20 · 20 · 20"]);
  assert.equal(col[3], "takes nothing · gives pos(ch 18) < 500 · 20 · 20 · 20");
  assert.equal(col[2], "⚠ loop: +3 each pass");
  // In code that never runs, every line of the run is marked.
  assert.deepEqual(column("begin repeat\n1\n2"), ["↻ same stack each pass", "⚠ never runs", "never runs"]);
});

test("a line that's only a comment shows #; blank lines show nothing", () => {
  assert.deepEqual(column("# start\n  # indented\n\n1 2   # not only a comment\n#: not a name either"),
    ["#", "#", "", "1 · 2", "#"]);
});

test("#: names the value a line leaves on top", () => {
  assert.deepEqual(column("0 get_position #: pot\n4 times\ndrop"), ["pot", "pot × 4", "empty"]);
});

test("warnings: too few numbers, too many, loops and IF paths that change the depth", () => {
  const messages = (src, mini) => analyze(src, mini).warnings.map((w) => `${w.line}: ${w.message}`);
  assert.deepEqual(messages("4000 servo"), ["1: SERVO needs 2 numbers, but the stack has 1 here."]);
  assert.deepEqual(messages("begin\n  1\nrepeat"), ["3: Each time round this loop the stack grows by 1, so it overflows (it holds 32)."]);
  assert.deepEqual(messages("1 2 begin\n  drop\nrepeat"), ["3: Each time round this loop the stack loses 1, so it runs out."]);
  assert.deepEqual(messages("1 if\n  2\nelse\n  3 4\nendif\nquit"),
    ["5: The ways into here leave different numbers on the stack (1 and 2), so it isn't known how deep it is."]);
  const thirty = Array.from({ length: 30 }, (_, i) => i).join(" ");
  assert.deepEqual(messages(`${thirty} led_on\n1 2 3 quit`), ["2: The stack holds 32 numbers on the Micro Maestro; here it would have 33."]);
  assert.deepEqual(messages(`${thirty} led_on\n1 2 3 quit`, true), []);
  // Once, where the stack first goes over, even when later lines stay over; a run of numbers
  // over several lines is warned on the line where it goes over.
  assert.deepEqual(messages(`${thirty} led_on\n1 2\n3\n4 quit`), ["3: The stack holds 32 numbers on the Micro Maestro; here it would have 33."]);
  assert.deepEqual(messages("5 99 poke", true), ["1: POKE writes place 99 from the bottom, but the stack has nothing there."]);
  const r = analyze("4000 servo");
  assert.equal(r.lines[0].warn, true);
  assert.match(r.lines[0].text, /^⚠ /);
});

test("every sample and every one of Pololu's examples gets no warnings", () => {
  // The same scripts as the snapshots, less the ones written to show a warning (script-…) and
  // the sample that doesn't compile.
  let checked = 0;
  for (const { name, source } of cases().filter((c) => !c.name.startsWith("script-"))) {
    let compiled;
    try { compiled = compileAny(source); } catch { continue; }
    const r = analyzeStack(compiled, source);
    assert.deepEqual(r.warnings, [], name);
    assert.ok(r.lines.some((l) => l), `${name}: shows something`);
    checked++;
  }
  assert.ok(checked >= 30, `${checked} scripts`);
});
