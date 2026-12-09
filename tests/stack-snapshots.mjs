// Snapshots of the stack column (web/stack-analyzer.js): for each script, every line of the
// script with what the column shows beside it, its tooltip, and the warnings, saved in
// tests/stack-snapshots/expected/. tests/stack-snapshots.test.mjs compares the column with them.
// Not a test file itself (node --test runs only *.test.mjs here).
//
// The scripts: every sample (samples/ and samples/mini/), every one of Pololu's examples
// (tools/bytecode-reference/pololu-examples.txt), and the scripts in tests/stack-snapshots/scripts/,
// kept whole as they were written, mistakes included, since the warnings are for those.
//
// When the column changes on purpose, rewrite the snapshots, then read the diff:
//   node tests/stack-snapshots.mjs --update
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compileScript, SCRIPT_LIMITS } from "../web/script-compiler.js";
import { analyzeStack } from "../web/stack-analyzer.js";

const here = (path) => new URL(path, import.meta.url);
export const expectedFile = (name) => here(`stack-snapshots/expected/${name}.txt`);

// [{ name, source }] for every script; ones that need a Mini are compiled for one.
export function cases() {
  const list = [];
  const folder = (dir, prefix) => {
    for (const f of readdirSync(here(dir)).filter((f) => f.endsWith(".txt")).sort())
      list.push({ name: `${prefix}${f.replace(/\.txt$/, "")}`, source: readFileSync(here(dir + f), "utf8") });
  };
  folder("../samples/", "sample-");
  folder("../samples/mini/", "sample-mini-");
  const examples = readFileSync(here("../tools/bytecode-reference/pololu-examples.txt"), "utf8").replace(/\r\n/g, "\n");
  for (const part of examples.split("=== ").slice(1)) {
    const [title, ...rest] = part.split("\n");
    list.push({ name: `pololu-${title.trim().replace(/[^A-Za-z0-9]+/g, "-").toLowerCase().replace(/-+$/, "")}`, source: rest.join("\n") });
  }
  folder("stack-snapshots/scripts/", "script-");
  return list;
}

// The column as text: each line of the script, then "│" and what the column shows, with the
// tooltip's lines below it after "↳"; then the warnings. A script that doesn't compile says so.
export function snapshot(source) {
  const src = source.replace(/\r\n/g, "\n");
  let compiled, mini = false;
  try { compiled = compileScript(src); } catch {
    try { compiled = compileScript(src, { mini: true }); mini = true; } catch (e) { return `does not compile: ${e.message}\n`; }
  }
  const { lines, warnings } = analyzeStack(compiled, src, mini ? SCRIPT_LIMITS.mini : SCRIPT_LIMITS.micro);
  const out = [`compiled for the ${mini ? "Mini" : "Micro"} Maestro`, ""];
  src.split("\n").forEach((line, i) => {
    const l = lines[i];
    out.push(`${line.padEnd(48)} │ ${l?.text ?? ""}`.trimEnd());
    for (const t of (l?.title ?? "").split("\n").filter(Boolean)) if (t !== l.text) out.push(`${"".padEnd(48)} ↳ ${t}`);
  });
  out.push("", warnings.length ? "warnings:" : "warnings: none");
  for (const w of warnings) out.push(`  line ${w.line}: ${w.message}`);
  return out.join("\n") + "\n";
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes("--update")) {
  for (const { name, source } of cases()) writeFileSync(expectedFile(name), snapshot(source));
  console.log(`wrote ${cases().length} snapshots to tests/stack-snapshots/expected/`);
}
