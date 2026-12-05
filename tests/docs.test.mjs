// Checks the command reference in docs/maestro-script-bytecode.md is the same as
// web/script-commands.js, which the Script tab shows. Run with:  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COMMANDS, KEYWORD_HELP, stackEffect } from "../web/script-commands.js";

const doc = readFileSync(new URL("../docs/maestro-script-bytecode.md", import.meta.url), "utf8");
const section = doc.slice(doc.indexOf("## Command reference"), doc.indexOf("\n## ", doc.indexOf("## Command reference") + 1));
const hex = (n) => "0x" + n.toString(16).toUpperCase().padStart(2, "0");

test("the doc's keyword table matches script-commands.js", () => {
  const rows = KEYWORD_HELP.map((k) => `| \`${k.name}\` | ${k.in.length ? `\`${k.in.join(" ")}\`` : ""} | ${k.text} |`);
  for (const row of rows) assert.ok(section.includes(row), `missing or different in the doc: ${row}`);
});

test("the doc's command table matches script-commands.js", () => {
  const rows = COMMANDS.map((c) =>
    `| ${c.name}${c.mini ? " (Mini only)" : ""} | ${hex(c.opcode)} | \`${stackEffect(c)}\` | ${c.text.replace(/\|/g, "\\|")} |`);
  for (const row of rows) assert.ok(section.includes(row), `missing or different in the doc: ${row}`);
  const docRows = section.split("\n").filter((l) => /^\| [A-Z0-9_]+( \(Mini only\))? \| 0x/.test(l));
  assert.equal(docRows.length, COMMANDS.length, "the doc has commands script-commands.js doesn't");
});
