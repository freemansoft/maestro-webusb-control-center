// Checks the sample scripts in samples/ compile as samples/README.md says: the size in its
// table, a warning or an error (on the line it names) where it says so. Their bytes are checked
// against Pololu's compiler in script-compiler.test.mjs, through golden.json; this checks
// golden.json still holds each sample as it is now. Run with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { compileScript } from "../web/script-compiler.js";

const dir = new URL("../samples/", import.meta.url);
const readme = readFileSync(new URL("README.md", dir), "utf8");
const listed = new Map([...readme.matchAll(/^\| `([^`]+\.txt)` \| ([^|]+) \|/gm)].map((m) => [m[1], m[2].trim()]));
const files = readdirSync(dir).filter((f) => f.endsWith(".txt")).sort();
const golden = JSON.parse(readFileSync(new URL("../tools/bytecode-reference/golden.json", import.meta.url), "utf8"));

test("every sample is in the README table, and nothing else is", () => {
  assert.deepEqual([...listed.keys()].sort(), files);
});

for (const file of files) {
  test(`sample ${file}`, () => {
    const source = readFileSync(new URL(file, dir), "utf8");
    const size = listed.get(file);
    const miniOnly = file.includes("mini");
    // golden.json must hold this exact source, or Pololu's compiler hasn't checked it: after
    // editing a sample, regenerate golden.json (tools/bytecode-reference/README.md).
    const reference = golden.find((g) => g.name === `sample ${file}`);
    assert.ok(reference, "not in golden.json: regenerate it");
    assert.equal(reference.source, source.replace(/\r\n/g, "\n"), "changed since golden.json was made: regenerate it");
    if (size === "error") {
      assert.throws(() => compileScript(source, { mini: false }));
      assert.throws(() => compileScript(source, { mini: true }));
      // The line the README names, as in "(line 5)".
      const line = readme.match(new RegExp(`\`${file.replace(/\./g, "\\.")}\` \\| error \\|[^|]*\\(line (\\d+)\\)`))?.[1];
      if (line) assert.throws(() => compileScript(source), (e) => e.line === +line);
      return;
    }
    const result = compileScript(source, { mini: miniOnly });
    assert.equal(`${result.bytecode.length} bytes`, size);
    if (miniOnly) assert.throws(() => compileScript(source, { mini: false }), /only available on the Mini/);
    assert.equal(result.warnings.length > 0, file.includes("warning"), "warnings only where the name says so");
  });
}
