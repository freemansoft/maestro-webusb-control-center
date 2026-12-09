// An experimental static stack analysis for the Script tab's stack column: what's on the stack
// after each line of a script, worked out without running it. No USB or page code here.
//
//   analyzeStack(compiled, source, limits)
//     -> { lines: [{ text, warn, title } | null, ...] (one per source line, index = line - 1),
//          warnings: [{ line, column, message }] }
//
// compiled is compileScript's result (its program and labels are the instruction list); source
// is the script's text; limits is SCRIPT_LIMITS.micro or .mini (script-compiler.js).
//
// How it works: every path through the program is followed with a model of the stack, whose
// values are kept as expressions: a number, "pos(ch 2)", "x × 100". Each command's effect comes
// from its inputs in script-commands.js. Where paths meet (after IF … ELSE … ENDIF, at the top
// of a loop) the stacks are merged; a value that differs between them gets a name, n1, n2…:
// a number that changes, as a loop counter does, so `n1 80 plus` shows "n1 + 80". The line where
// it starts says what it is: "n1 starts as 0, then n1 + 80 each pass", or "n1 is 6000 or 8000"
// after IF … ELSE. Where they
// hold different numbers of values the depth is no longer known: shown as "…" below the values
// that are.
//
// Subroutines are analyzed once each, with their arguments named (x, or a, b, c…, deepest
// first): how many numbers they take, what they give back, and what their commands are given.
// A call applies that to the caller's values, so `40 step` shows step's servo getting 4000.
//
// Warnings, for what goes wrong only when the script runs:
//   - a command that needs more numbers than are on the stack (stack underflow);
//   - more numbers than the stack holds (overflow);
//   - a loop that leaves a different number of values each time round (it overflows or runs
//     out), except one that tests DEPTH, which is meant to use up the stack;
//   - the ways into a line (IF and ELSE) leaving different numbers of values.
//
// A line ending in "#: name" names the value it leaves on top, for the lines after it. A line
// that's only a comment shows "#", so the column's lines are easy to match with the script's.

import { OPCODES } from "./script-compiler.js";
import { COMMANDS } from "./script-commands.js";

const NAMES = Object.fromEntries(Object.entries(OPCODES).map(([name, op]) => [op, name]));
const INPUTS = new Map(COMMANDS.map((c) => [c.name, c.in]));
const MAX_TEXT = 30;          // longest text shown for one value before its inner parts become "…"
const MAX_SHOWN = 6;          // values shown per line; deeper ones are counted
const MAX_STEPS = 200000;     // a safety limit on the work for one script

// ---- Values ----
// { k: "lit", n } a known number; { k: "op", name, args } a command's result; { k: "param", name }
// a subroutine argument; { k: "named", name } from "#: name"; { k: "vary", id } differs between
// the paths that meet at one place (id: that place and the value's position, shown as n1, n2…);
// { k: "unknown" }. depthOf marks DEPTH's result, so WHILE can tell a DEPTH loop.

const s16 = (v) => ((v & 0xffff) ^ 0x8000) - 0x8000;
const lit = (n, extra = {}) => ({ k: "lit", n: s16(n), ...extra });
const UNKNOWN = { k: "unknown" };
const isLit = (v) => v.k === "lit";
const key = (v) => JSON.stringify(v);

// [result or null when not certain, symbol]. Division, MOD and SHIFT_RIGHT are folded only for
// non-negative numbers, where the Maestro's result is certain.
const BINARY = {
  PLUS: [(a, b) => a + b, "+"], MINUS: [(a, b) => a - b, "−"], TIMES: [(a, b) => Math.imul(a, b), "×"],
  DIVIDE: [(a, b) => (a >= 0 && b > 0 ? Math.trunc(a / b) : null), "÷"],
  MOD: [(a, b) => (a >= 0 && b > 0 ? a % b : null), "mod"],
  MIN: [Math.min, "min"], MAX: [Math.max, "max"],
  EQUALS: [(a, b) => +(a === b), "="], NOT_EQUALS: [(a, b) => +(a !== b), "≠"],
  LESS_THAN: [(a, b) => +(a < b), "<"], GREATER_THAN: [(a, b) => +(a > b), ">"],
  LOGICAL_AND: [(a, b) => +(a !== 0 && b !== 0), "and"], LOGICAL_OR: [(a, b) => +(a !== 0 || b !== 0), "or"],
  BITWISE_AND: [(a, b) => a & b, "&"], BITWISE_OR: [(a, b) => a | b, "|"], BITWISE_XOR: [(a, b) => a ^ b, "^"],
  SHIFT_LEFT: [(a, b) => (b >= 0 && b < 16 ? a << b : null), "<<"],
  SHIFT_RIGHT: [(a, b) => (a >= 0 && b >= 0 && b < 16 ? a >> b : null), ">>"],
};
const UNARY = {
  NEGATE: [(a) => -a, (x) => `−${x}`], LOGICAL_NOT: [(a) => +(a === 0), (x) => `not ${x}`],
  BITWISE_NOT: [(a) => ~a, (x) => `~${x}`], POSITIVE: [(a) => +(a > 0), (x) => `${x} > 0`],
  NEGATIVE: [(a) => +(a < 0), (x) => `${x} < 0`], NONZERO: [(a) => +(a !== 0), (x) => `${x} ≠ 0`],
};
const RESULTS = new Set([...Object.keys(BINARY), ...Object.keys(UNARY), "GET_POSITION", "GET_MS", "GET_MOVING_STATE", "PEEK"]);

// A command's result, worked out when its arguments are known numbers.
function op(name, args) {
  if (args.length && args.every(isLit)) {
    const r = (BINARY[name]?.[0] ?? UNARY[name]?.[0])?.(...args.map((a) => a.n));
    if (r !== null && r !== undefined) return lit(r);
  }
  return { k: "op", name, args };
}

// A subroutine's value with its arguments replaced by the caller's values.
// via is the call's instruction index: a timer reading made inside the subroutine is a
// different reading for each call, so it's marked with the call (and the calls it came through).
function substitute(v, params, args, via) {
  if (v.k === "param") return args[params.findIndex((p) => p.name === v.name)] ?? UNKNOWN;
  if (v.k === "op" && v.name === "GET_MS") return { ...v, via: v.via ? `${via}/${v.via}` : `${via}` };
  if (v.k === "op") return op(v.name, v.args.map((a) => substitute(a, params, args, via)));
  return v;
}
const readingKey = (v) => `${v.at}|${v.via ?? ""}`;

const infix = (v) => v.k === "op" && ((BINARY[v.name] && v.name !== "MIN" && v.name !== "MAX") || UNARY[v.name]);

// A value as text, showing d levels of its parts; deeper parts become "…".
function text(v, d) {
  switch (v.k) {
    case "lit": return String(v.n);
    case "param": case "named": return v.name;
    case "unknown": return "?";
    case "vary": return varyNames.get(v.id) ?? "n";
  }
  if (v.name === "GET_MS") return msNames.get(readingKey(v)) ?? "ms";
  if (v.name === "GET_MOVING_STATE") return "moving";
  if (v.name === "DEPTH") return "depth";
  if (v.name === "GET_POSITION") return `pos(ch ${isLit(v.args[0]) ? v.args[0].n : d > 0 ? text(v.args[0], d - 1) : "…"})`;
  if (d === 0) return "…";
  const part = (a) => { const t = text(a, d - 1); return infix(a) && t !== "…" ? `(${t})` : t; };
  if (v.name === "PEEK") return `peek(${text(v.args[0], d - 1)})`;
  if (v.name === "MIN" || v.name === "MAX") return `${v.name.toLowerCase()}(${text(v.args[0], d - 1)}, ${text(v.args[1], d - 1)})`;
  if (BINARY[v.name]) return `${part(v.args[0])} ${BINARY[v.name][1]} ${part(v.args[1])}`;
  if (UNARY[v.name]) return UNARY[v.name][1](part(v.args[0]));
  return "?";
}
// Names for the values that change (n1, n2…), set for each analysis.
let varyNames = new Map();
// Names for the timer readings: each GET_MS reads the time when it runs, so each reading gets its
// own name (ms1, ms2…), or just "ms" if there's one. A GET_MS in a subroutine is a different
// reading at each call, so each call's gets its own name too.
let msNames = new Map();
export function render(v) {
  for (let d = 3; d > 0; d--) { const t = text(v, d); if (t.length <= MAX_TEXT) return t; }
  return text(v, 0);
}

// ---- Stacks ----
// { vals (bottom to top), open: values below these aren't known, whole: vals is the whole stack
// (in a subroutine it's only what the subroutine has, until DEPTH shows it empty), pulled: how
// many numbers a subroutine took from its caller }.

function stackText(s) {
  if (!s.vals.length) return s.open ? "…" : "empty";
  const shown = s.vals.slice(-MAX_SHOWN).map(render), hidden = s.vals.length - shown.length;
  return (s.open ? "… · " : "") + (hidden ? `${hidden} more · ` : "") + shown.join(" · ");
}

// Two stacks meeting at place `at`. A value that differs becomes the same vary value each time
// (named by place and position from the top), so following a loop again doesn't change it.
const mergeValue = (a, b, id) => (key(a) === key(b) ? a : { k: "vary", id });

function merge(a, b, at) {
  // In a subroutine, two stacks at the same depth relative to its start can have taken different
  // numbers of the caller's values: line them up, counting the ones not yet taken as unknown.
  if (a.open && b.open && a.pulled !== b.pulled && a.vals.length - a.pulled === b.vals.length - b.pulled) {
    const pulled = Math.max(a.pulled, b.pulled);
    const pad = (x) => ({ ...x, vals: [...Array(pulled - x.pulled).fill(UNKNOWN), ...x.vals], pulled });
    a = pad(a); b = pad(b);
  }
  const open = a.open || b.open || a.vals.length !== b.vals.length;
  const n = open ? Math.min(a.vals.length, b.vals.length) : a.vals.length;
  const vals = [];
  for (let i = n; i > 0; i--) vals.push(mergeValue(a.vals.at(-i), b.vals.at(-i), `${at}.${i}`));
  return { vals, open, whole: a.whole && b.whole, pulled: Math.max(a.pulled, b.pulled) };
}

const paramNames = (n) => (n === 1 ? ["x"] : Array.from({ length: n }, (_, i) => (i < 26 ? String.fromCharCode(97 + i) : `p${i + 1}`)));

// ---- Analysis ----

export function analyzeStack(compiled, source, limits) {
  const { program, labels } = compiled;
  const sourceLines = source.split("\n");
  if (!program.length) return { lines: sourceLines.map(() => null), warnings: [] };
  // "#: name" at the end of a line.
  const named = new Map();
  sourceLines.forEach((l, i) => { const m = l.match(/#:\s*([^\s#]+)\s*$/); if (m) named.set(i + 1, m[1]); });
  // The line an instruction ends on: a run of numbers (one instruction) can span lines.
  const endLine = (p) => (p.kind === "literal" ? p.words.at(-1).line : p.word.line);
  const lastOnLine = new Map();
  program.forEach((p, i) => { if (p.kind !== "label" && p.kind !== "sub") lastOnLine.set(endLine(p), i); });
  const subAt = new Map(program.flatMap((p, i) => (p.kind === "sub" ? [[p.name, i]] : [])));
  const isOp = (i, name) => program[i]?.kind === "op" && NAMES[program[i].opcode] === name;
  const summaries = new Map(), BUSY = { busy: true };
  // The tops of loops: labels a jump goes back to.
  const loopTops = new Set(program.flatMap((p, i) => (p.kind === "jump" && labels.get(p.label) <= i ? [labels.get(p.label)] : [])));
  let steps = 0, gaveUp = false;

  // One instruction's effect: the stacks it leads to, [[instruction index, stack], ...]. With
  // rec, also records the stack after it, what its commands were given, and warnings.
  function step(i, input, counting, rec) {
    const p = program[i], s = { ...input, vals: [...input.vals] };
    const warn = (message) => rec?.warnings.push({ line: p.word.line, column: p.word.column, message });
    const need = (n, what) => {
      if (!s.open && s.vals.length < n)
        warn(`${what} needs ${n} number${n === 1 ? "" : "s"}, but the stack has ${s.vals.length || "none"} here.`);
    };
    const pop = () => {
      if (s.vals.length) return s.vals.pop();
      if (s.open && counting) s.pulled = Math.min(s.pulled + 1, limits.stack);
      s.open = true;                                       // underflow (warned by need) or a caller's value
      return UNKNOWN;
    };
    const push = (...vs) => s.vals.push(...vs);
    const took = (name, ins, args) => {
      rec?.took.push({ name, ins, args });
      rec?.effects.push({ name, ins, args });
    };
    const done = (next) => {
      if (named.has(endLine(p)) && lastOnLine.get(endLine(p)) === i && s.vals.length)
        s.vals[s.vals.length - 1] = { k: "named", name: named.get(endLine(p)) };
      if (s.whole && !s.open && s.vals.length > limits.stack)
        warn(`The stack holds ${limits.stack} numbers on the ${limits.name}; here it would have ${s.vals.length}.`);
      if (rec) rec.out = s;
      return next;
    };

    switch (p.kind) {
      case "label": case "sub": return done([[i + 1, s]]);
      case "literal": push(...p.values.map((n) => lit(n))); return done([[i + 1, s]]);
      case "jump": {
        const target = labels.get(p.label);
        if (p.opcode === OPCODES.JUMP) return done([[target, s]]);
        need(1, p.word.text);
        const cond = pop();
        // WHILE on DEPTH leaves the loop only when the stack is empty.
        const exit = cond.depthOf ? { vals: [], open: false, whole: true, pulled: s.pulled } : s;
        return done([[i + 1, s], [target, exit]]);
      }
      case "call": {
        const sub = summarize(p.name);
        const name = p.name.toLowerCase();
        if (sub === BUSY) { s.vals = []; s.open = true; s.whole = false; return done([[i + 1, s]]); }
        let args = [];
        if (sub.takesAll) {
          s.vals = []; s.open = false; s.whole = true;
          rec?.took.push({ call: name, takesAll: true });
        } else if (sub.drains) {
          s.vals = []; s.open = true; s.whole = false;
          rec?.took.push({ call: name, drains: true });
        } else {
          need(sub.takes, name);
          for (let k = 0; k < sub.takes; k++) args.unshift(pop());
          rec?.took.push({ call: name, args, effects: sub.effects.map((e) => ({ ...e, args: e.args.map((a) => substitute(a, sub.params, args, i)) })) });
        }
        if (sub.noReturn) return done([]);
        if (sub.outs) push(...sub.outs.map((v) => substitute(v, sub.params, args, i)));
        else { s.vals = []; s.open = true; }
        return done([[i + 1, s]]);
      }
    }

    const name = NAMES[p.opcode];
    switch (name) {
      case "QUIT": case "RETURN": return done([]);
      case "DEPTH": push(s.whole && !s.open ? lit(s.vals.length, { depthOf: true }) : { k: "op", name, args: [], depthOf: true }); break;
      case "DROP": need(1, "DROP"); pop(); break;
      case "DUP": { need(1, "DUP"); const x = pop(); push(x, x); break; }
      case "OVER": { need(2, "OVER"); const b = pop(), a = pop(); push(a, b, a); break; }
      case "SWAP": { need(2, "SWAP"); const b = pop(), a = pop(); push(b, a); break; }
      case "ROT": { need(3, "ROT"); const c = pop(), b = pop(), a = pop(); push(b, c, a); break; }
      case "PICK": {
        need(1, "PICK");
        const n = pop();
        if (isLit(n) && n.n >= 0 && n.n < s.vals.length) push(s.vals.at(-1 - n.n));
        else { if (isLit(n) && !s.open) need(n.n + 1, `${n.n} PICK`); push(UNKNOWN); }
        break;
      }
      case "ROLL": {
        need(1, "ROLL");
        const n = pop();
        if (isLit(n) && n.n >= 0 && n.n < s.vals.length) push(...s.vals.splice(-1 - n.n, 1));
        else s.vals = s.vals.map(() => UNKNOWN);
        break;
      }
      case "PEEK": {
        need(1, "PEEK");
        const n = pop();
        const known = s.whole && !s.open && isLit(n) && n.n >= 0 && n.n < s.vals.length;
        push(known ? s.vals[n.n] : op("PEEK", [n]));
        break;
      }
      case "POKE": {
        need(2, "POKE");
        const n = pop(), v = pop();
        if (s.whole && !s.open && isLit(n)) {
          if (n.n >= 0 && n.n < s.vals.length) s.vals[n.n] = v;
          else warn(`POKE writes place ${n.n} from the bottom, but the stack has ${s.vals.length || "nothing"} there.`);
        }
        took(name, ["value", "place"], [v, n]);
        break;
      }
      default: {
        const ins = INPUTS.get(name) ?? [];
        need(ins.length, name);
        const args = [];
        for (let k = 0; k < ins.length; k++) args.unshift(pop());
        if (name === "GET_MS") push({ k: "op", name, args: [], at: i });
        else if (RESULTS.has(name)) push(op(name, args));
        else if (args.length) took(name, ins, args);
      }
    }
    return done([[i + 1, s]]);
  }

  // Follows every path from start until the stack at each instruction stops changing. Returns
  // the stack on the way into each instruction reached, and where paths first met with
  // different depths: { from, before, now } by instruction index.
  // With pinned (the settled stacks at the tops of loops), starts from those, so that where
  // paths meet inside a loop only settled stacks are merged, not ones from a first time round.
  function follow(start, seed, counting, pinned) {
    const into = new Map([[start, seed], ...(pinned ?? [])]), work = [start], met = new Map(), queued = new Set([start]);
    const visited = new Set();                            // pinned tops already followed
    while (work.length) {
      if (++steps > MAX_STEPS) { gaveUp = true; break; }
      const i = work.pop();
      queued.delete(i);
      for (const [j, out] of step(i, into.get(i), counting, null)) {
        if (j >= program.length) continue;
        const before = into.get(j);
        if (before && !before.open && !out.open && before.vals.length !== out.vals.length && !met.has(j))
          met.set(j, { from: i, before: before.vals.length, now: out.vals.length });
        // Paths meet only at labels (every jump lands on one); elsewhere the newer stack, from the
        // one way in, replaces the older.
        const merged = before && program[j].kind === "label" ? merge(before, out, j) : out;
        const fresh = pinned?.has(j) && !visited.has(j);
        if (!before || key(merged) !== key(before) || fresh) {
          into.set(j, merged);
          if (fresh) visited.add(j);
          if (!queued.has(j)) { work.push(j); queued.add(j); }
        }
      }
    }
    return { into, met };
  }
  function run(start, seed, counting) {
    const first = follow(start, seed, counting, null);
    const pinned = new Map([...first.into].filter(([j]) => loopTops.has(j)));
    const second = follow(start, seed, counting, pinned);
    // Loops are judged by the first pass (the second starts from their settled, merged tops);
    // places where IF and ELSE meet, by the second.
    const met = new Map([...[...first.met].filter(([j, m]) => m.from >= j), ...[...second.met].filter(([j, m]) => m.from < j)]);
    return { into: second.into, met };
  }

  // The stack after each instruction reached, what it was given, and its warnings.
  function record(result) {
    const recs = new Map();
    for (const [i, s] of result.into) {
      const rec = { out: s, took: [], effects: [], warnings: [] };
      step(i, s, false, rec);
      recs.set(i, rec);
    }
    return recs;
  }

  // A subroutine: how many numbers it takes (or whether it uses up the stack), what it gives
  // back, and the commands it runs, with its arguments named.
  function summarize(name) {
    if (summaries.has(name)) return summaries.get(name);
    summaries.set(name, BUSY);
    const at = subAt.get(name);
    const returns = (r) => [...r.into].filter(([i]) => isOp(i, "RETURN")).map(([, s]) => s);
    // First pass: how many of the caller's numbers it reaches.
    const first = run(at, { vals: [], open: true, whole: false, pulled: 0 }, true);
    const takesAll = returns(first).some((s) => s.whole);
    const reach = takesAll ? 0 : Math.max(0, ...[...first.into.values()].map((s) => s.pulled));
    // A loop that keeps taking the caller's numbers reaches the stack's limit: it has no fixed
    // number of arguments (and runs the stack out).
    const drains = reach >= limits.stack, takes = drains ? 0 : reach;
    const params = paramNames(takes).map((n) => ({ k: "param", name: n }));
    // Second pass: with those numbers named.
    const result = run(at, takesAll || drains ? { vals: [], open: true, whole: false, pulled: 0 } : { vals: params, open: false, whole: false, pulled: 0 }, false);
    // For a loop that keeps taking numbers, how many it takes each time round: follow it from a
    // full stack of unknown numbers, and keep only what that says about its loops.
    if (drains) {
      const full = run(at, { vals: Array(limits.stack).fill(UNKNOWN), open: false, whole: false, pulled: 0 }, false);
      for (const [j, m] of full.met) if (m.from >= j) result.met.set(j, m);
    }
    const ends = returns(result);
    const end = ends.length ? ends.reduce((a, b) => merge(a, b, `r${at}`)) : null;
    const mixed = ends.every((e) => !e.open) && new Set(ends.map((e) => e.vals.length)).size > 1;
    const summary = { name, takes, takesAll, drains, params, result, noReturn: !ends.length, outs: end && !end.open ? end.vals : null, mixed };
    summary.recs = record(result);
    summary.effects = [...summary.recs.values()].flatMap((r) => r.effects).filter((e) => !e.args.some((a) => a.k === "unknown"));
    summaries.set(name, summary);
    return summary;
  }

  // Main program, then every subroutine (called or not).
  const main = run(0, { vals: [], open: false, whole: true, pulled: 0 }, false);
  const contexts = [{ result: main, recs: record(main) }];
  for (const name of subAt.keys()) { const s = summarize(name); contexts.push({ result: s.result, recs: s.recs, sub: s }); }
  const owner = new Map();
  for (const c of contexts) for (const i of c.result.into.keys()) if (!owner.has(i)) owner.set(i, c);

  // Loops and joins whose paths had different depths.
  const loopAt = new Map(), joinAt = new Map();          // instruction index -> message
  // A loop that tests DEPTH between its top and its first WHILE is meant to use up the stack.
  const testsDepth = (top) => {
    for (let i = top; i < program.length; i++) {
      if (isOp(i, "DEPTH")) return true;
      if (program[i].kind === "jump") return false;
    }
    return false;
  };
  for (const c of contexts) for (const [j, m] of c.result.met) {
    if (m.from >= j) {                                    // a jump back: the end of a loop
      const d = m.now - m.before;
      if (testsDepth(j) && d < 0) loopAt.set(m.from, { text: `↻ uses up the stack, ${-d} each pass` });
      else loopAt.set(m.from, {
        warn: d > 0 ? `loop: +${d} each pass` : `loop: −${-d} each pass`,
        message: d > 0
          ? `Each time round this loop the stack grows by ${d}, so it overflows (it holds ${limits.stack}).`
          : `Each time round this loop the stack loses ${-d}, so it runs out.`,
      });
    } else {
      const [x, y] = [m.before, m.now].sort((p, q) => p - q);
      joinAt.set(j, `The ways into here leave different numbers on the stack (${x} and ${y}), so it isn't known how deep it is.`);
    }
  }

  // n1, n2… for the values that change, in program order.
  const ids = new Set();
  const readings = new Map();                           // reading key -> [where it's taken or called]
  const collect = (v) => {
    if (v.k === "vary") ids.add(v.id);
    else if (v.k === "op" && v.name === "GET_MS") readings.set(readingKey(v), [+String(v.via ?? v.at).split("/")[0], v.at]);
    else if (v.k === "op") v.args.forEach(collect);
  };
  for (let i = 0; i < program.length; i++) if (isOp(i, "GET_MS")) readings.set(`${i}|`, [i, i]);
  for (const c of contexts) for (const rec of c.recs.values()) {
    rec.out.vals.forEach(collect);
    for (const t of rec.took) (t.args ?? []).forEach(collect), (t.effects ?? []).forEach((e) => e.args.forEach(collect));
  }
  for (const s of summaries.values()) (s.outs ?? []).forEach(collect);
  const order = (id) => id.split(".").map((x) => parseInt(x.replace(/\D/g, ""), 10));
  const inOrder = [...readings].sort((a, b) => a[1][0] - b[1][0] || a[1][1] - b[1][1]).map(([k]) => k);
  msNames = new Map(inOrder.map((k, n) => [k, inOrder.length > 1 ? `ms${n + 1}` : "ms"]));
  varyNames = new Map([...ids].sort((a, b) => order(a)[0] - order(b)[0] || order(b)[1] - order(a)[1]).map((id, i) => [id, `n${i + 1}`]));
  const given = (e) => `${e.name.toLowerCase()} ${e.ins.map((n, k) => `${n} ${render(e.args[k])}`).join(", ")}`;
  const tookText = (t) => t.call === undefined ? given(t)
    : t.takesAll ? `${t.call}: uses up the stack`
    : t.drains ? `${t.call}: keeps taking numbers until the stack runs out`
    : `${t.call}${t.args.length ? ` ${t.args.map(render).join(", ")}` : ""}` +
      (t.effects.length ? `: ${t.effects.slice(0, 4).map(given).join("; ")}${t.effects.length > 4 ? "; …" : ""}` : "");
  // What a command or call was given, short, for the column: "pwm(on time 2040, period 4080)".
  const action = (t) => t.call === undefined
    ? `${t.name.toLowerCase()}(${t.ins.map((n, k) => `${n} ${render(t.args[k])}`).join(", ")})`
    : `${t.call}(${t.takesAll ? "the whole stack" : t.drains ? "numbers until they run out" : t.args.map(render).join(", ")})`;

  // What each n1, n2… is, said where it starts (at the label where paths meet): its values on the
  // ways in from before ("starts as 3968"), and on the way back round a loop ("then n1 + 64").
  const defined = new Map();                            // label index -> ["n1 starts as 3968, …"]
  for (const c of contexts) for (const [j, st] of c.result.into) {
    if (program[j].kind !== "label") continue;
    const slots = st.vals.map((v, k) => [v, st.vals.length - k]).filter(([v]) => v.k === "vary" && v.id.startsWith(`${j}.`));
    if (!slots.length) continue;
    const ways = [];                                    // [from, stack arriving here]
    for (const [i, before] of c.result.into) {
      if (i !== j - 1 && program[i].kind !== "jump") continue;
      for (const [to, out] of step(i, before, false, null)) if (to === j) ways.push([i, out]);
    }
    ways.sort((x, y) => x[0] - y[0]);                   // in the order they're written
    const said = (list) => [...new Map(list.filter(Boolean).map((v) => [key(v), render(v)])).values()].join(" or ") || "?";
    defined.set(j, slots.map(([v, fromTop]) => {
      const at = (back) => ways.filter(([i]) => (i >= j) === back).map(([, out]) => out.vals.at(-fromTop));
      const first = said(at(false)), name = render(v);
      return ways.some(([i]) => i >= j) ? `${name} starts as ${first}, then ${said(at(true))} each pass` : `${name} is ${first}`;
    }));
  }

  const lines = sourceLines.map(() => null), warnings = [];
  const byLine = new Map();
  for (const i of owner.keys()) {
    const line = endLine(program[i]);
    if (!byLine.has(line)) byLine.set(line, []);
    byLine.get(line).push(i);
  }
  for (const [line, list] of [...byLine].sort((a, b) => a[0] - b[0])) {
    list.sort((a, b) => a - b);
    // Notes for the names this line introduces: a timer reading taken here, or by a call here.
    // With several calls to one subroutine on the line, each is numbered: "the 2nd now".
    const ordinal = (n) => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? "th"}`;
    const calls = list.filter((i) => program[i].kind === "call");
    const callName = (i) => {
      const same = calls.filter((c) => program[c].name === program[i].name), name = program[i].name.toLowerCase();
      return same.length > 1 ? `the ${ordinal(same.indexOf(i) + 1)} ${name}` : name;
    };
    const readHere = (i) => isOp(i, "GET_MS") ? [`${msNames.get(`${i}|`)} = the time now, in ms`]
      : program[i].kind === "call" ? inOrder.filter((k) => k.split("|")[1].split("/")[0] === String(i))
        .map((k) => `${msNames.get(k)} = the time when ${callName(i)} reads it, in ms`) : [];
    const names = list.flatMap((i) => [...(defined.get(i) ?? []), ...readHere(i)]);
    const messages = [], took = [], actions = [];
    for (const i of list) {
      for (const w of owner.get(i).recs.get(i).warnings) { messages.push(w.message); warnings.push(w); }
      took.push(...owner.get(i).recs.get(i).took.map(tookText));
      actions.push(...owner.get(i).recs.get(i).took.map(action));
      if (joinAt.has(i)) { messages.push(joinAt.get(i)); warnings.push({ line, column: program[i].word.column, message: joinAt.get(i) }); }
    }
    const exec = list.filter((i) => program[i].kind !== "label" && program[i].kind !== "sub");
    const subLine = list.find((i) => program[i].kind === "sub");
    let text = "", warn = messages.length ? messages[0] : null;
    if (subLine !== undefined) {
      const s = summaries.get(program[subLine].name);
      text = (s.takesAll ? "uses up the stack" : s.drains ? "takes ? (a loop keeps taking numbers)" : s.takes ? `takes ${s.params.map((p) => p.name).join(" ")}` : "takes nothing") +
        " · " + (s.noReturn ? "doesn't return" : s.outs ? (s.outs.length ? `gives ${s.outs.map(render).join(" · ")}` : "gives nothing") : "gives ?");
      if (s.mixed) {
        const message = `${s.name.toLowerCase()} can return with different numbers on the stack.`;
        messages.push(message); warnings.push({ line, column: program[subLine].word.column, message });
        warn ??= message;
      }
    } else {
      // The stack after the line: after its last instruction, or where paths meet if it ends at
      // a label (ENDIF, ELSE, BEGIN). A REPEAT line says how the loop leaves the stack instead.
      const lastExec = exec.at(-1), p = program[lastExec ?? list.at(-1)];
      const back = p.kind === "jump" && p.opcode === OPCODES.JUMP && labels.get(p.label) <= lastExec;
      const last = back ? lastExec : list.at(-1), rec = owner.get(last).recs.get(last);
      if (back && loopAt.has(last)) {
        const loop = loopAt.get(last);
        if (loop.message) { messages.push(loop.message); warnings.push({ line, column: p.word.column, message: loop.message }); warn = loop.message; }
        text = loop.text ?? "";
        if (loop.warn) text = loop.warn;
      } else if (back) text = rec.out.open ? "↻" : "↻ same stack each pass";
      else if (isOp(last, "RETURN")) text = `returns · leaves ${rec.out.vals.length || rec.out.open ? stackText(rec.out) : "nothing"}`;
      else if (isOp(last, "QUIT")) text = "stops";
      else text = stackText(rec.out);
      // What the line's commands were given, then the stack it leaves: "pwm(…) → empty".
      if (actions.length && !back) text = `${actions.join(", ")} → ${text}`;
      if (names.length) text = `${text}   (${names.join("; ")})`;
    }
    if (!text && !warn) continue;
    if (warn && !text.startsWith("loop:")) text = `⚠ ${text ? `${text} · ` : ""}${shortWarning(warn)}`;
    else if (warn) text = `⚠ ${text}`;
    lines[line - 1] = { text, warn: !!warn, title: [...names, ...took, ...messages].join("\n") };
  }
  // A run of numbers over several lines is one instruction, shown on its last line above; each
  // earlier line shows the stack with that line's numbers pushed.
  for (const [i, c] of owner) {
    const p = program[i];
    if (p.kind !== "literal" || p.words[0].line === endLine(p)) continue;
    const into = c.result.into.get(i);
    p.words.forEach((w, k) => {
      if (w.line === endLine(p) || p.words[k + 1]?.line === w.line || lines[w.line - 1]) return;
      lines[w.line - 1] = { text: stackText({ ...into, vals: [...into.vals, ...p.values.slice(0, k + 1).map((n) => lit(n))] }), warn: false, title: "" };
    });
  }
  // Code that never runs: not reached from the start or from any subroutine. The first line of
  // each such stretch gets a warning; it's usually a second loop after one that never ends.
  let warned = false;                                   // this stretch has its warning
  for (let i = 0; i < program.length; i++) {
    const p = program[i];
    if (owner.has(i) || p.kind === "sub") { warned = false; continue; }
    for (const w of p.kind === "literal" ? p.words : [p.word]) {
      if (lines[w.line - 1]) continue;                  // a line that also has code that runs
      if (!warned) {
        const message = "This never runs: the code before it doesn't lead here (a loop that never ends, or QUIT, comes first), and nothing jumps here.";
        warnings.push({ line: w.line, column: w.column, message });
        lines[w.line - 1] = { text: "⚠ never runs", warn: true, title: message };
        warned = true;
      } else lines[w.line - 1] = { text: "never runs", warn: false, title: "" };
    }
  }
  // A "#" beside each line that's only a comment, so the column's lines are easy to match up.
  sourceLines.forEach((l, i) => { if (!lines[i] && l.trimStart().startsWith("#")) lines[i] = { text: "#", warn: false, title: "" }; });
  if (gaveUp) warnings.push({ line: 1, column: 1, message: "The script is too complicated to follow the stack all the way; the stack column may be incomplete." });
  const seen = new Set();
  return { lines, warnings: warnings.filter((w) => { const k = `${w.line}:${w.message}`; return !seen.has(k) && seen.add(k); }).sort((a, b) => a.line - b.line) };
}

// A warning in a few words, for the column; the whole message is in its tooltip.
function shortWarning(message) {
  if (message.includes("needs")) return "too few numbers";
  if (message.includes("holds")) return "overflow";
  if (message.includes("ways into here")) return "depth differs";
  if (message.includes("POKE")) return "POKE past the stack";
  if (message.includes("return with different")) return "returns differ";
  return "see tooltip";
}
