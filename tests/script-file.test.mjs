// Checks which file web/script-file.js treats as open, and when the editor has unsaved changes.
// Run with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDropped, adopt, forgetFile, fileName, canSaveInPlace, hasUnsavedChanges } from "../web/script-file.js";

// What a drop's dataTransfer holds for one file, with or without a handle (Chrome, Edge).
const dropOf = (file, handle = null) => ({
  items: [{ kind: "file", getAsFile: () => file, getAsFileSystemHandle: async () => handle }],
});

test("no file: unsaved means the editor isn't empty", () => {
  forgetFile();
  assert.equal(fileName(), "");
  assert.equal(hasUnsavedChanges(""), false);
  assert.equal(hasUnsavedChanges("  \n"), false);
  assert.equal(hasUnsavedChanges("begin repeat"), true);
});

test("reading a dropped file doesn't make it the open file until adopt()", async () => {
  forgetFile();
  adopt({ text: "old", name: "a.txt", handle: null });
  const handle = { kind: "file", name: "b.txt" };
  const result = await openDropped(dropOf(new File(["new text"], "b.txt"), handle));
  assert.deepEqual(result, { text: "new text", name: "b.txt", handle });
  // Cancelling the replace leaves a.txt open.
  assert.equal(fileName(), "a.txt");
  assert.equal(canSaveInPlace(), false);
  assert.equal(hasUnsavedChanges("old"), false);
  // Accepting it makes b.txt the open file, saved as read.
  adopt(result);
  assert.equal(fileName(), "b.txt");
  assert.equal(canSaveInPlace(), true);
  assert.equal(hasUnsavedChanges("new text"), false);
  assert.equal(hasUnsavedChanges("new text\n# edit"), true);
});

test("a dropped binary or huge file is refused", async () => {
  await assert.rejects(openDropped(dropOf(new File(["a\u0000b"], "x.bin"))), /doesn't look like a text file/);
  await assert.rejects(openDropped(dropOf(new File(["x".repeat(300 * 1024)], "big.txt"))), /bytes/);
  assert.equal(await openDropped({ items: [{ kind: "string" }] }), null);
});

test("forgetFile clears the open file", () => {
  adopt({ text: "x", name: "a.txt", handle: { kind: "file" } });
  forgetFile();
  assert.equal(fileName(), "");
  assert.equal(canSaveInPlace(), false);
});
