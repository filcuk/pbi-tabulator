import test from "node:test";
import assert from "node:assert/strict";
import {
  wrapFullDefinition,
  normalizeTableName,
  DEFAULT_TABLE_NAME,
} from "../app/convert/full-output.js";
import { normalizeTable } from "../app/convert/model.js";
import { parseDax } from "../app/convert/dax-parse.js";
import { parseM } from "../app/convert/m-parse.js";
import { generateDax } from "../app/convert/dax-generate.js";
import { generateM } from "../app/convert/m-generate.js";

const table = normalizeTable({
  columns: [{ id: "a", label: "A", type: "text" }],
  rows: [{ cells: { a: "x" } }],
});

test("normalizeTableName trims and falls back to the default", () => {
  assert.equal(normalizeTableName("  Sales  "), "Sales");
  assert.equal(normalizeTableName("   "), DEFAULT_TABLE_NAME);
});

test("wrapFullDefinition names a DAX calculated table", () => {
  const code = generateDax(table, "datatable");
  const full = wrapFullDefinition("dax", code, { name: "My Table" });
  assert.equal(full, `My Table =\n${code}`);
});

test("wrapFullDefinition wraps M in let … in Source with indented body", () => {
  const code = generateM(table, "table");
  const full = wrapFullDefinition("m", code);
  assert.match(full, /^let\n {4}Source = #table\(\n/);
  assert.match(full, /\n {4}\)\nin\n {4}Source$/);
});

test("binary-from-text is a bare expression; full definition wraps it", async () => {
  const code = await generateM(table, "binary-from-text");
  assert.match(code, /^Table\.FromRows\(\n/);
  assert.doesNotMatch(code, /\blet\b/);
  const full = wrapFullDefinition("m", code);
  assert.match(full, /^let\n {4}Source = Table\.FromRows\(\n {8}Json\.Document\(/);
  assert.match(full, /\n {4}\)\nin\n {4}Source$/);
  const parsed = await parseM(full);
  assert.equal(parsed.rows[0].cells[parsed.columns[0].id], "x");
});

test("full definitions parse back to the same table", async () => {
  const dax = wrapFullDefinition("dax", generateDax(table, "datatable"), {
    name: "T",
  });
  const m = wrapFullDefinition("m", generateM(table, "table"));
  for (const parsed of [parseDax(dax), await parseM(m)]) {
    assert.equal(parsed.rows[0].cells[parsed.columns[0].id], "x");
  }
});
