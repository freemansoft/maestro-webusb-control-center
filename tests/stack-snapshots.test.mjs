// Checks the stack column line by line against the saved snapshots in
// tests/stack-snapshots/expected/: every sample, every one of Pololu's examples, and the scripts
// in tests/stack-snapshots/scripts/ (see stack-snapshots.mjs). A difference fails with the first
// line that changed. If the change is meant, rewrite the snapshots and read their diff:
//   node tests/stack-snapshots.mjs --update
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { cases, snapshot, expectedFile } from "./stack-snapshots.mjs";

const REWRITE = "node tests/stack-snapshots.mjs --update";
const UPDATE = `if the change is meant, run: ${REWRITE}`;

for (const { name, source } of cases()) {
  test(`stack column snapshot: ${name}`, () => {
    assert.ok(existsSync(expectedFile(name)), `no snapshot for ${name}: ${UPDATE}`);
    const want = readFileSync(expectedFile(name), "utf8").split("\n"), got = snapshot(source).split("\n");
    const at = got.findIndex((l, i) => l !== want[i]);
    if (at >= 0 || got.length !== want.length) {
      const i = at >= 0 ? at : Math.min(got.length, want.length);
      assert.fail(`${name}, snapshot line ${i + 1} differs (${UPDATE})\n  expected: ${want[i] ?? "(end)"}\n  actual:   ${got[i] ?? "(end)"}`);
    }
  });
}

test("every snapshot belongs to a script", () => {
  const names = new Set(cases().map((c) => `${c.name}.txt`));
  const extra = readdirSync(new URL("stack-snapshots/expected/", import.meta.url)).filter((f) => !names.has(f));
  assert.deepEqual(extra, [], `snapshots with no script: delete them`);
});
