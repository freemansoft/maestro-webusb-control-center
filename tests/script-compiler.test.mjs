// Checks web/script-compiler.js against Pololu's compiler: tools/bytecode-reference/golden.json
// holds what Pololu's Bytecode.dll produced for each test script, for the Micro Maestro and
// the Mini Maestros. Run from the repository root with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileScript, crc16, ScriptError, OPCODES, COMPILER_ONLY } from "../web/script-compiler.js";
import { COMMANDS } from "../web/script-commands.js";
import { listing, lineAt } from "../web/script-listing.js";

const golden = JSON.parse(readFileSync(new URL("../tools/bytecode-reference/golden.json", import.meta.url), "utf8"));

// Scripts where this compiler deliberately differs from Pololu's.
const DIFFERENT = {
  "number 0xFFFF": "Pololu compiles 0xFFFF to 0; this compiler rejects it",
};

const hex = (bytes) => [...bytes].map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ");

for (const c of golden) {
  for (const model of ["micro", "mini"]) {
    const expected = c[model];
    test(`${model}: ${c.name}`, () => {
      let result, error;
      try { result = compileScript(c.source, { mini: model === "mini" }); } catch (e) { error = e; }
      if (error && !(error instanceof ScriptError)) throw error;           // a crash, not a script error

      if (DIFFERENT[c.name]) {
        assert.ok(error, DIFFERENT[c.name]);
        return;
      }
      if (expected.error) {
        assert.ok(error, `Pololu's compiler rejects this (${expected.error}) but this one accepted it`);
        return;
      }
      assert.ifError(error);
      assert.equal(hex(result.bytecode), expected.bytes);
      assert.equal(result.crc, expected.crc);
      const subs = (list) => list.map((s) => `${s.name}@${s.address}=${s.opcode}`).sort();
      assert.deepEqual(subs(result.subroutines), subs(expected.subroutines));
      // The table written to the board, built the SDK's way from Pololu's subroutines.
      const table = new Uint8Array(256).fill(0xff);
      for (const s of expected.subroutines)
        if (s.opcode >= 0x80) table.set([s.address & 0xff, s.address >> 8], 2 * (s.opcode - 0x80));
      assert.deepEqual([...result.subroutineTable], [...table]);
    });
  }
}

test("crc16 is CRC-16/ARC", () => {
  assert.equal(crc16(new TextEncoder().encode("123456789")), 0xbb3d);  // the standard check value
});

test("errors carry a line and column", () => {
  assert.throws(() => compileScript("begin\n  1 2 plus\n  goto nowhere\nrepeat"),
    (e) => e instanceof ScriptError && e.line === 3 && e.column === 8);
  assert.throws(() => compileScript("1 if 2"), (e) => e.line === 1 && e.column === 3);
});

test("call depth: no warnings for Pololu's examples", () => {
  for (const c of golden.filter((g) => g.name.startsWith("pololu ")))
    assert.deepEqual(compileScript(c.source, { mini: true }).warnings, [], c.name);
});

// A chain of n subroutines, each calling the next: s0 calls s1, … s(n-1) returns.
const chain = (n) => "s0 quit\n" + Array.from({ length: n }, (_, i) =>
  `sub s${i} ${i + 1 < n ? `s${i + 1} ` : ""}return`).join("\n");

test("call depth: nesting past the call stack", () => {
  assert.deepEqual(compileScript(chain(10)).warnings, []);
  const [w] = compileScript(chain(11)).warnings;
  assert.match(w.message, /nest 11 deep \(\(start\) → S0 → S1 → .* → S10\), more than the Micro Maestro's call stack holds 10/);
  assert.equal(w.line, 11);                             // the call to S10, in sub s9
  assert.deepEqual(compileScript(chain(11), { mini: true }).warnings, []);
});

test("call depth: a subroutine started over USB counts as one call", () => {
  // Nothing calls s0, but starting at it opens 1 call, and its chain 9 more: 10, the limit.
  const src = "quit\n" + Array.from({ length: 10 }, (_, i) => `sub s${i} ${i < 9 ? `s${i + 1} ` : ""}return`).join("\n");
  assert.deepEqual(compileScript(src).warnings, []);
  const src11 = "quit\n" + Array.from({ length: 11 }, (_, i) => `sub s${i} ${i < 10 ? `s${i + 1} ` : ""}return`).join("\n");
  assert.match(compileScript(src11).warnings[0].message, /nest 11 deep \(S0 → /);
});

test("call depth: cycles", () => {
  const messages = (src) => compileScript(src).warnings.map((w) => w.message);
  assert.match(messages("a quit sub a a return")[0], /^A can call itself before returning/);
  assert.match(messages("a quit sub a b return sub b a return")[0], /A can call itself before returning \(A → B → A\)/);
  // Jumping back to the main loop without returning leaves a call open on each pass.
  assert.match(messages("main: begin a repeat\nsub a goto main")[0], /A can call itself/);
  // A recursion that stops is still reported: its depth depends on the data.
  assert.equal(messages("5 count quit sub count dup if 1 minus count endif return").length, 1);
  // A loop that calls a subroutine, which returns each time, is fine.
  assert.deepEqual(messages("begin a a repeat sub a b return sub b return"), []);
  // A subroutine that returns from inside a loop is fine.
  assert.deepEqual(messages("begin a repeat sub a begin 1 if return endif repeat"), []);
});

test("opcodes are numbered in the order of Pololu's Opcode enum, from 0, with no gaps", () => {
  // Checked against Pololu's Opcode.cs: 55 entries, QUIT first and CALL last. The Mini-only
  // ones are its last five, PWM to CALL.
  const values = Object.values(OPCODES);
  assert.deepEqual(values, values.map((_, i) => i));
  assert.equal(values.length, 55);
  assert.deepEqual(Object.keys(OPCODES).slice(-5), ["PWM", "PEEK", "POKE", "SERIAL_SEND_BYTE", "CALL"]);
});

test("the command reference covers every command a script can use", () => {
  assert.deepEqual(COMMANDS.map((c) => c.name).sort(), Object.keys(OPCODES).filter((n) => !COMPILER_ONLY.has(n)).sort());
  for (const c of COMMANDS) assert.equal(c.opcode, OPCODES[c.name], c.name);
  // Mini-only commands compile only for a Mini.
  for (const c of COMMANDS.filter((c) => c.mini)) {
    assert.throws(() => compileScript(c.name, { mini: false }), /Mini/, c.name);
    assert.equal(compileScript(c.name, { mini: true }).bytecode[0], c.opcode, c.name);
  }
});

test("subroutine table, source lines and listing", () => {
  const source = "begin 4000 frame repeat\nsub frame\n  0 servo 500 delay\n  return";
  const r = compileScript(source);
  assert.equal(hex(r.bytecode), "01 A0 0F 80 06 00 00 02 00 2A 01 F4 01 08 05");
  assert.deepEqual([...r.subroutineTable.slice(0, 4)], [0x07, 0x00, 0xff, 0xff]);
  assert.ok(r.subroutineTable.slice(2).every((b) => b === 0xff));
  assert.deepEqual(r.lines.map(([line]) => line), [1, 1, 1, 3, 3, 3, 3, 4]);
  assert.equal(listing(source, r), [
    "0000: 01A00F80060000   -- begin 4000 frame repeat",
    "0007:                  -- sub frame",
    "0007: 02002A01F40108   --   0 servo 500 delay",
    "000E: 05               --   return",
    "",
    "Subroutines:",
    "Op    Address  Name",
    "80    0007     FRAME",
  ].join("\n"));
  assert.equal(lineAt(r, 0), 1);
  assert.equal(lineAt(r, 0x0a), 3);
  assert.equal(lineAt(r, 0x0e), 4);
  assert.equal(lineAt(r, 0x0f), "end (QUIT)");
  assert.equal(lineAt(r, 0x20), null);
});

test("each model's script limits are the compiler's", async () => {
  const { SCRIPT_LIMITS } = await import("../web/script-compiler.js");
  const micro = (await import("../web/models/micro-maestro-6.js")).default;
  const { miniMaestro } = await import("../web/models/mini-maestro.js");
  const mini = miniMaestro({ productId: 0x8a, name: "Mini Maestro 12", channels: 12 });
  for (const [model, limits] of [[micro, SCRIPT_LIMITS.micro], [mini, SCRIPT_LIMITS.mini]]) {
    assert.equal(model.script.stack, limits.stack, model.name);
    assert.equal(model.script.callStack, limits.callStack, model.name);
    assert.equal(model.script.subroutines, limits.subroutines, model.name);
  }
  assert.deepEqual([micro.script.stack, micro.script.callStack, micro.script.subroutines], [32, 10, 127]);
  assert.deepEqual([mini.script.stack, mini.script.callStack, mini.script.subroutines], [126, 126, Infinity]);
});
