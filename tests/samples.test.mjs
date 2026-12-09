// Checks the sample scripts in samples/ (Micro Maestro) and samples/mini/ (Mini Maestro)
// compile as each folder's README.md says: the size in its table, a warning or an error (on the
// line it names) where it says so. Their bytes are checked against Pololu's compiler in
// script-compiler.test.mjs, through golden.json; this checks golden.json still holds each
// sample as it is now. Run with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { compileScript } from "../web/script-compiler.js";

const golden = JSON.parse(readFileSync(new URL("../tools/bytecode-reference/golden.json", import.meta.url), "utf8"));

// folder: its path in samples/ ("" or "mini/"), and whether its scripts are for a Mini.
for (const [folder, mini] of [["", false], ["mini/", true]]) {
  const dir = new URL(`../samples/${folder}`, import.meta.url);
  const readme = readFileSync(new URL("README.md", dir), "utf8");
  const listed = new Map([...readme.matchAll(/^\| `([^`]+\.txt)` \| ([^|]+) \|/gm)].map((m) => [m[1], m[2].trim()]));
  const files = readdirSync(dir).filter((f) => f.endsWith(".txt")).sort();

  test(`every sample in samples/${folder} is in its README table, and nothing else is`, () => {
    assert.deepEqual([...listed.keys()].sort(), files);
  });

  for (const file of files) {
    test(`sample ${folder}${file}`, () => {
      const source = readFileSync(new URL(file, dir), "utf8");
      const size = listed.get(file);
      // A sample in golden.json must still be the exact source Pololu's compiler was run on:
      // after editing one, regenerate golden.json (tools/bytecode-reference/README.md). Every
      // Micro sample is there; of the Mini samples, only 05 is (it was a Micro-folder sample
      // when golden.json was made), so the others are checked by this compiler alone.
      const reference = golden.find((g) => g.name === `sample ${folder}${file}`);
      if (!mini) assert.ok(reference, "not in golden.json: regenerate it");
      if (reference) assert.equal(reference.source, source.replace(/\r\n/g, "\n"), "changed since golden.json was made: regenerate it");
      if (size === "error") {
        assert.throws(() => compileScript(source, { mini: false }));
        assert.throws(() => compileScript(source, { mini: true }));
        // The line the README names, as in "(line 5)".
        const line = readme.match(new RegExp(`\`${file.replace(/\./g, "\\.")}\` \\| error \\|[^|]*\\(line (\\d+)\\)`))?.[1];
        if (line) assert.throws(() => compileScript(source), (e) => e.line === +line);
        return;
      }
      const result = compileScript(source, { mini });
      assert.equal(`${result.bytecode.length} bytes`, size);
      // The Micro samples use only what every Maestro has, so they compile for a Mini too. (A
      // Mini sample needn't fail for the Micro: 03 uses only channels the Micro lacks.)
      if (!mini) assert.doesNotThrow(() => compileScript(source, { mini: true }));
      assert.equal(result.warnings.length > 0, file.includes("warning"), "warnings only where the name says so");
    });
  }
}
