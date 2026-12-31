import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeTable,
  tablesEqualByContent,
  resetIdCounter,
  ConvertError,
} from "../app/convert/model.js";
import { generateDax } from "../app/convert/dax-generate.js";
import { parseDax } from "../app/convert/dax-parse.js";
import {
  getParseWarnings,
  WARN_COLUMN_SHAPE,
  WARN_COLUMN_TYPES,
} from "../app/convert/parse-warnings.js";

const sample = normalizeTable({
  columns: [
    { id: "name", label: "Name", type: "text", outputType: "STRING" },
    { id: "qty", label: "Qty", type: "number", outputType: "INTEGER" },
    { id: "rate", label: "Rate", type: "number", outputType: "DOUBLE" },
    { id: "active", label: "Active", type: "logical", outputType: "BOOLEAN" },
    { id: "amount", label: "Amount", type: "number", outputType: "CURRENCY" },
    { id: "updated", label: "Updated", type: "text", outputType: "DATETIME" },
  ],
  rows: [
    {
      cells: {
        name: "Alice",
        qty: 30,
        rate: 1.5,
        active: true,
        amount: 19.99,
        updated: "2024-06-01 14:30:00",
      },
    },
    {
      cells: {
        name: "Bob",
        qty: 25,
        rate: 2.75,
        active: false,
        amount: 9.5,
        updated: "2025-01-15 09:00:00",
      },
    },
  ],
});

test("generateDax datatable round-trips through parseDax", () => {
  resetIdCounter();
  const code = generateDax(sample, "datatable");
  assert.match(code, /DATATABLE\s*\(/);
  const parsed = parseDax(code);
  assert.equal(tablesEqualByContent(sample, parsed), true);
});

test("generateDax constructor round-trips through parseDax", () => {
  resetIdCounter();
  const code = generateDax(sample, "constructor");
  assert.match(code, /SELECTCOLUMNS\s*\(/);
  const parsed = parseDax(code);
  assert.equal(tablesEqualByContent(sample, parsed), true);
});

test("generateDax union-row round-trips through parseDax", () => {
  resetIdCounter();
  const code = generateDax(sample, "union-row");
  assert.match(code, /UNION\s*\(/);
  assert.match(code, /ROW\s*\(/);
  const parsed = parseDax(code);
  assert.equal(tablesEqualByContent(sample, parsed), true);
});

test("parseDax accepts EVALUATE wrapper", () => {
  const code = `EVALUATE
DATATABLE(
    "Name", STRING,
    {
        { "Ada" }
    }
)`;
  const parsed = parseDax(code);
  assert.equal(parsed.columns[0].label, "Name");
  assert.equal(parsed.rows[0].cells[parsed.columns[0].id], "Ada");
});

test("parseDax ROW alone", () => {
  const parsed = parseDax(`ROW("A", 1, "B", TRUE)`);
  assert.equal(parsed.columns.length, 2);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].cells[parsed.columns[0].id], 1);
  assert.equal(parsed.rows[0].cells[parsed.columns[1].id], true);
});

test("empty union-row generates FILTER schema and parses to zero rows", () => {
  const empty = normalizeTable({
    columns: [
      { id: "name", label: "Name", type: "text" },
      { id: "n", label: "N", type: "number" },
    ],
    rows: [],
  });
  const code = generateDax(empty, "union-row");
  assert.match(code, /FILTER\s*\(\s*ROW/);
  const parsed = parseDax(code);
  assert.equal(parsed.columns.length, 2);
  assert.equal(parsed.rows.length, 0);
});

test("parseDax rejects empty and unknown forms", () => {
  assert.throws(() => parseDax(""), (err) => err instanceof ConvertError);
  assert.throws(() => parseDax("SUM(1)"), (err) => err instanceof ConvertError);
});

test("parseDax warns on jagged constructor rows and mixed column types", () => {
  const jagged = parseDax(`{ (1, "a"), (2) }`);
  assert.ok(getParseWarnings(jagged).includes(WARN_COLUMN_SHAPE));

  const mixed = parseDax(`{ (1, "a"), ("x", "b") }`);
  assert.ok(getParseWarnings(mixed).includes(WARN_COLUMN_TYPES));
});

test("parseDax warns on UNION ROW name and type mismatches", () => {
  const names = parseDax(`UNION(ROW("A", 1, "B", 2), ROW("A", 3, "C", 4))`);
  assert.ok(getParseWarnings(names).includes(WARN_COLUMN_SHAPE));

  const types = parseDax(`UNION(ROW("A", 1), ROW("A", "x"))`);
  assert.ok(getParseWarnings(types).includes(WARN_COLUMN_TYPES));
});

test("DATATABLE writes blank numbers as empty slots, not BLANK()", () => {
  const table = normalizeTable({
    columns: [
      { id: "n", label: "N", type: "number", outputType: "INTEGER" },
      { id: "name", label: "Name", type: "text", outputType: "STRING" },
      { id: "m", label: "M", type: "number", outputType: "DOUBLE" },
    ],
    rows: [
      { cells: { n: null, name: "A", m: 1.5 } },
      { cells: { n: 2, name: "B", m: null } },
    ],
  });

  const code = generateDax(table, "datatable");
  assert.doesNotMatch(code, /BLANK\(\)/);
  assert.match(code, /\{ , "A", 1\.5 \}/);
  assert.match(code, /\{ 2, "B", {2}\}/);

  const parsed = parseDax(code);
  assert.deepEqual(
    parsed.rows.map((r) => parsed.columns.map((c) => r.cells[c.id])),
    [
      [null, "A", 1.5],
      [2, "B", null],
    ]
  );
});

test("DATATABLE parses empty slots in the middle of a row", () => {
  const parsed = parseDax(`DATATABLE(
    "A", INTEGER, "B", STRING, "C", INTEGER,
    { { 1, , 3 } }
)`);
  const row = parsed.rows[0];
  assert.deepEqual(
    parsed.columns.map((c) => row.cells[c.id]),
    [1, "", 3]
  );
});

test("constructor and ROW dialects keep BLANK() for blank numbers", () => {
  const table = normalizeTable({
    columns: [{ id: "n", label: "N", type: "number", outputType: "INTEGER" }],
    rows: [{ cells: { n: null } }, { cells: { n: 1 } }],
  });
  assert.match(generateDax(table, "constructor"), /BLANK\(\)/);
  assert.match(generateDax(table, "union-row"), /BLANK\(\)/);
});
