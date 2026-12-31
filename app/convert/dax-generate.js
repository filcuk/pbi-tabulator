/**
 * Generate DAX table expressions from the canonical table model.
 *
 * Dialects: datatable | constructor | union-row
 */

import { joinList, joinRows } from "./align.js";
import { ConvertError, normalizeTable } from "./model.js";
import {
  effectiveDaxType,
  outputTypeToCanonical,
} from "./output-types.js";
import { formatDaxLiteral, quoteString } from "./scan.js";

/**
 * @typedef {{ alignCommas?: boolean, minimised?: boolean, commaFirst?: boolean }} GenerateOptions
 */

/**
 * @param {import("./model.js").Column} col
 */
function daxFormatType(col) {
  return outputTypeToCanonical("dax", effectiveDaxType(col));
}

/**
 * @param {import("./model.js").TableModel} table
 * @param {import("./model.js").DaxDialect} dialect
 * @param {GenerateOptions} [options]
 */
export function generateDax(table, dialect = "datatable", options = {}) {
  const model = normalizeTable(table);
  if (!model.columns.length) {
    throw new ConvertError("Cannot generate DAX from a table with no columns");
  }

  const opts = {
    alignCommas: Boolean(options.alignCommas),
    minimised: Boolean(options.minimised),
    commaFirst: Boolean(options.commaFirst),
  };

  switch (dialect) {
    case "datatable":
      return generateDatatable(model, opts);
    case "constructor":
      return model.rows.length === 0
        ? generateDatatable(model, opts)
        : generateConstructor(model, opts);
    case "union-row":
      return model.rows.length === 0
        ? generateEmptyUnionRow(model, opts)
        : generateUnionRow(model, opts);
    default:
      throw new ConvertError(`Unknown DAX dialect: ${dialect}`);
  }
}

/**
 * @param {import("./model.js").TableModel} model
 * @param {GenerateOptions} opts
 */
function generateDatatable(model, opts) {
  const headerRows = model.columns.map((col) => [
    quoteString(col.label),
    effectiveDaxType(col),
  ]);
  const headerParts = joinRows(headerRows, {
    align: opts.alignCommas && !opts.minimised,
  });
  const headerArgs = opts.minimised ? [headerParts.join(", ")] : headerParts;

  // DATATABLE data accepts constants only, so blanks are empty slots.
  const cellRows = model.rows.map((row) =>
    model.columns.map((col) =>
      formatDaxLiteral(row.cells[col.id], daxFormatType(col), { blank: "" })
    )
  );
  const rowParts = joinRows(cellRows, {
    align: opts.alignCommas,
    padLast: opts.alignCommas,
  }).map((line) => `{ ${line} }`);

  const rowsBlock =
    rowParts.length === 0
      ? "{}"
      : `{\n        ${joinList(rowParts, {
          commaFirst: opts.commaFirst,
          indent: "        ",
        })}\n    }`;

  // Rows block is the last argument of the same list as the column
  // definitions, so comma-first places its separator at the line start too.
  return `DATATABLE(
    ${joinList([...headerArgs, rowsBlock], {
      commaFirst: opts.commaFirst,
      indent: "    ",
    })}
)`;
}

/**
 * @param {import("./model.js").TableModel} model
 * @param {GenerateOptions} opts
 */
function generateConstructor(model, opts) {
  const cellRows = model.rows.map((row) =>
    model.columns.map((col) =>
      formatDaxLiteral(row.cells[col.id], daxFormatType(col))
    )
  );
  const tupleRows = joinRows(cellRows, {
    align: opts.alignCommas,
    padLast: opts.alignCommas,
  }).map((line) => `( ${line} )`);

  const selectRows = model.columns.map((col, index) => [
    quoteString(col.label),
    `[Value${index + 1}]`,
  ]);
  const selectParts = joinRows(selectRows, {
    align: opts.alignCommas && !opts.minimised,
  });
  const selectArgs = opts.minimised ? [selectParts.join(", ")] : selectParts;

  const tableBlock = `{
        ${joinList(tupleRows, {
          commaFirst: opts.commaFirst,
          indent: "        ",
        })}
    }`;

  // Table block and select columns share one argument list; the block is not
  // padded so its closing brace stays on the outer indent.
  return `SELECTCOLUMNS(
    ${joinList([tableBlock, ...selectArgs], {
      commaFirst: opts.commaFirst,
      indent: "    ",
      padFirst: false,
    })}
)`;
}

/**
 * @param {import("./model.js").TableModel} model
 * @param {GenerateOptions} opts
 */
function generateUnionRow(model, opts) {
  const partRows = model.rows.map((row) =>
    model.columns.flatMap((col) => [
      quoteString(col.label),
      formatDaxLiteral(row.cells[col.id], daxFormatType(col)),
    ])
  );
  const rowExprs = joinRows(partRows, {
    align: opts.alignCommas,
    padLast: opts.alignCommas,
  }).map((line) => `ROW(${line})`);

  if (rowExprs.length === 1) return rowExprs[0];
  return `UNION(
    ${joinList(rowExprs, {
      commaFirst: opts.commaFirst,
      indent: "    ",
    })}
)`;
}

/**
 * @param {import("./model.js").TableModel} model
 * @param {GenerateOptions} [_opts]
 */
function generateEmptyUnionRow(model, _opts) {
  const parts = model.columns.flatMap((col) => {
    const formatType = daxFormatType(col);
    return [
      quoteString(col.label),
      formatType === "number"
        ? "BLANK()"
        : formatType === "logical"
          ? "FALSE"
          : '""',
    ];
  });
  return `FILTER(ROW(${parts.join(", ")}), FALSE)`;
}
