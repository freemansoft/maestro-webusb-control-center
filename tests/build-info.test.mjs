// Checks web/build-info.js reads the version.txt that tools/publish-pages.sh writes.
// Run with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseBuild } from "../web/build-info.js";

test("a published build", () => {
  const b = parseBuild("maestro-webusb-control-center f96a8d6 (main), published 2026-12-05T03:09:29Z\n");
  assert.equal(b.commit, "f96a8d6");
  assert.equal(b.uncommitted, false);
  assert.equal(b.branch, "main");
  assert.equal(b.published.toISOString(), "2026-12-05T03:09:29.000Z");
});

test("published from a branch with local changes", () => {
  const b = parseBuild("maestro-webusb-control-center 1d80f43+uncommitted (review-fixes), published 2026-12-05T01:00:00Z");
  assert.deepEqual([b.commit, b.uncommitted, b.branch], ["1d80f43", true, "review-fixes"]);
});

test("anything else isn't a build", () => {
  assert.equal(parseBuild(""), null);
  assert.equal(parseBuild("<!DOCTYPE html><title>404</title>"), null);   // a server's not-found page
});

test("the line matches what publish-pages.sh writes", () => {
  const script = readFileSync(new URL("../tools/publish-pages.sh", import.meta.url), "utf8");
  assert.match(script, /printf 'maestro-webusb-control-center %s \(%s\), published %s\\n'/);
});
