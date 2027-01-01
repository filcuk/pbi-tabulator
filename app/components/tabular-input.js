/**
 * Tabular input — editable grid with typed columns (text / number / logical / auto),
 * addable and deletable rows and columns, and inline column renaming.
 *
 * Markup:
 *   <div class="tabular-input" id="my-grid" aria-label="Inventory"></div>
 *
 * data-tabular-input-disabled — disable the grid
 *
 * Seed via init options:
 *   initTabularInput(el, {
 *     columns: [{ id?, label, type }], // type "auto" follows the column's values
 *     rows: [{ id?, cells: { [columnId]: value } }],
 *     disabled?,
 *     breakout?, // default true — allow centered canvas breakout when wide
 *     onChange?,
 *   })
 *
 * Layout: row delete / add-below split on the right (trailing column); column menu (type +
 * move / remove) on the column label; Add column in the header after the last
 * column; Add row in a footer row under the data.
 *
 * Header label: click renames; press-and-hold (or drag with a mouse / pen)
 * picks the column up to reorder it. The leading up / down control does the
 * same for rows: click shifts by one, hold / drag moves. Escape cancels.
 *
 * Cell range: drag from one cell into another (or Shift+click / Shift+arrows)
 * to select an area; Ctrl/Cmd+C and the Copy button then copy just that area.
 *
 * Width: when columns exceed the page body, the grid can break out
 * centered up to the canvas (viewport minus page padding). A Fit/Overflow
 * toggle beside add-row appears only while overflowing so the user can
 * constrain to body width.
 *
 * Paste: Excel/TSV clipboard paste expands from the focused body cell
 * (fallback top-left), overwrites that rectangle; auto columns re-detect.
 * Footer Paste / Paste with Headers replace the whole grid from the clipboard
 * (sized to the clipboard; optional first-row headers).
 * Reset (header): size picker for a blank text-column table.
 */

import { parseBooleanAttr, setHidden, getFocusableElements, FOCUSABLE_SELECTOR } from "../utils/dom.js";
import { createIcon } from "../utils/icons.js";
import { initToggle } from "./toggle.js";
import { initPopupMenu } from "../utils/menu.js";
import { onDocumentClickOutside, onDocumentEscape } from "../utils/document-listeners.js";
import { copyText, pasteFromClipboard } from "../utils/clipboard.js";
import {
  prepareButtonLabelFlash,
  setButtonLabelFlash,
  flashButtonLabel,
  cancelButtonLabelFlash,
  BUTTON_LABEL_FLASH_LABEL_CLASS,
} from "../utils/button-label.js";
import { closeTooltip } from "./tooltip.js";

/** @typedef {"text" | "number" | "logical"} ColumnType */
/** @typedef {{ row: number, col: number }} CellPos */
/**
 * `type` is what the user / app chose; `resolvedType` is the concrete type of
 * the values (the detected one for `"auto"`, otherwise equal to `type`).
 * @typedef {{
 *   id: string,
 *   label: string,
 *   type: ColumnType | "auto",
 *   resolvedType?: ColumnType,
 * }} Column
 */
/**
 * `raw` keeps the entered text of auto columns, so re-detection never loses it.
 * @typedef {{
 *   id: string,
 *   cells: Record<string, string | number | boolean | null>,
 *   raw?: Record<string, string>,
 * }} Row
 */

const COLUMN_TYPES = new Set(["text", "number", "logical", "auto"]);
const SIZE_PICKER_MAX_COLS = 8;
const SIZE_PICKER_MAX_ROWS = 8;
/** Press duration that picks a column / row up (touch must hold; a mouse can just drag). */
const REORDER_HOLD_MS = 300;
/** Pointer travel (px) that turns a press into a drag. */
const REORDER_THRESHOLD = 5;
/** Distance (px) from the scroll edge that auto-scrolls during a drag. */
const REORDER_EDGE = 40;
const COLUMN_LABEL_TOOLTIP = "Click to rename, hold to move";
const ROW_MOVE_TOOLTIP = "Click to shift, hold to move";
const SIZE_PICKER_DEFAULT = { cols: 3, rows: 2 };

const TYPE_OPTIONS = [
  ["text", "Text"],
  ["number", "Number"],
  ["logical", "Logical"],
  ["auto", "Auto"],
];

/** @param {ColumnType | string} type */
function typeIconId(type) {
  return `type-${parseColumnType(type)}`;
}

/** Display label for a column type (`Text` / `Number` / `Logical` / `Auto`). */
function typeLabel(type) {
  const normalized = parseColumnType(type);
  const match = TYPE_OPTIONS.find(([value]) => value === normalized);
  return match ? match[1] : "Text";
}

/**
 * Normalize a column type string. Unknown values become `"text"`.
 * @param {unknown} raw
 * @returns {ColumnType | "auto"}
 */
export function parseColumnType(raw) {
  const value = String(raw ?? "")
    .trim()
    .toLowerCase();
  return COLUMN_TYPES.has(value)
    ? /** @type {ColumnType | "auto"} */ (value)
    : "text";
}

/**
 * Default empty cell value for a column type.
 * @param {ColumnType | "auto"} type
 * @returns {string | number | boolean | null}
 */
export function defaultValueForType(type) {
  if (type === "logical") return false;
  if (type === "number") return null;
  return "";
}

/**
 * Is this a value a user could be part-way through typing in a number cell?
 * Accepts in-progress drafts such as `-`, `1,`, `1.`, and `1e-`.
 * @param {string} value
 */
export function isNumberDraft(value) {
  return /^[-+]?[\d,]*(?:\.\d*)?(?:[eE][-+]?\d*)?$/.test(value);
}

/**
 * Coerce a cell value to the target column type (`"auto"` keeps the text).
 * @param {unknown} value
 * @param {ColumnType | "auto"} type
 * @returns {string | number | boolean | null}
 */
export function coerceCellValue(value, type) {
  const target = parseColumnType(type);

  if (target === "text" || target === "auto") {
    if (value === null || value === undefined) return "";
    if (typeof value === "boolean") return value ? "true" : "false";
    return String(value);
  }

  if (target === "number") {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value === "boolean") return value ? 1 : 0;
    const parsed = Number(String(value).trim().replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }

  // logical
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0 && Number.isFinite(value);
  if (value === null || value === undefined) return false;
  const text = String(value).trim().toLowerCase();
  if (!text) return false;
  if (["true", "1", "yes", "y", "on"].includes(text)) return true;
  if (["false", "0", "no", "n", "off"].includes(text)) return false;
  return Boolean(text);
}

const LOGICAL_TRUE = new Set(["true", "1", "yes", "y", "on"]);
const LOGICAL_FALSE = new Set(["false", "0", "no", "n", "off"]);

/**
 * Whether a raw clipboard/cell string parses as a finite number.
 * @param {unknown} value
 */
export function isNumericCellValue(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === "number") return Number.isFinite(value);
  const text = String(value).trim();
  if (!text) return false;
  return Number.isFinite(Number(text.replace(/,/g, "")));
}

/**
 * Whether a raw value is a clear logical token (non-empty).
 * @param {unknown} value
 */
export function isLogicalCellValue(value) {
  if (typeof value === "boolean") return true;
  if (value === null || value === undefined) return false;
  const text = String(value).trim().toLowerCase();
  if (!text) return false;
  return LOGICAL_TRUE.has(text) || LOGICAL_FALSE.has(text);
}

/**
 * Infer column type from a list of cell values (empties ignored).
 * @param {unknown[]} values
 * @returns {ColumnType}
 */
export function detectColumnType(values) {
  const nonEmpty = (values ?? []).filter((value) => {
    if (value === null || value === undefined) return false;
    return String(value).trim() !== "";
  });
  if (!nonEmpty.length) return "text";
  if (nonEmpty.every(isNumericCellValue)) return "number";
  if (nonEmpty.every(isLogicalCellValue)) return "logical";
  return "text";
}

/** Plain or comma-grouped decimal without leading zeros or a leading `+`. */
const AUTO_NUMBER =
  /^-?(?:(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/;
const AUTO_LOGICAL = /^(?:true|false|yes|no)$/i;

/**
 * Whether text can become a number without losing anything: codes such as
 * `007`, `+420…`, or IDs beyond safe integer precision stay text.
 * @param {string} text
 */
function isLosslessNumber(text) {
  if (!AUTO_NUMBER.test(text)) return false;
  const value = Number(text.replace(/,/g, ""));
  if (!Number.isFinite(value)) return false;
  return !/^-?[\d,]+$/.test(text) || Number.isSafeInteger(value);
}

/**
 * Type of an auto column. Stricter than {@link detectColumnType}, because it
 * runs while the user edits: numbers must convert without loss, and logical
 * needs every row filled with true / false / yes / no (a toggle has no blank).
 * @param {unknown[]} values One entry per row
 * @returns {ColumnType}
 */
export function detectAutoColumnType(values) {
  const texts = (values ?? []).map((value) =>
    String(coerceCellValue(value, "text")).trim()
  );
  const filled = texts.filter(Boolean);
  if (!filled.length) return "text";
  if (filled.every(isLosslessNumber)) return "number";
  if (filled.length === texts.length && texts.every((t) => AUTO_LOGICAL.test(t))) {
    return "logical";
  }
  return "text";
}

/**
 * Text for a toggled auto cell, in the style it was entered (`Yes` → `No`).
 * @param {string} previous
 * @param {boolean} checked
 */
export function toggledLogicalText(previous, checked) {
  const text = String(previous ?? "").trim();
  const next = /^(?:yes|no)$/i.test(text)
    ? checked
      ? "yes"
      : "no"
    : checked
      ? "true"
      : "false";
  if (!text || text === text.toLowerCase()) return next;
  if (text === text.toUpperCase()) return next.toUpperCase();
  return next[0].toUpperCase() + next.slice(1);
}

const SUPPORTS_FIELD_SIZING =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("field-sizing", "content");

/**
 * Grow a multi-line text cell to its content where CSS `field-sizing` is
 * unavailable (the CSS min-height still applies). No-op otherwise.
 * @param {HTMLInputElement | HTMLTextAreaElement} cell
 */
function autosizeTextCell(cell) {
  if (SUPPORTS_FIELD_SIZING || !(cell instanceof HTMLTextAreaElement)) return;
  if (!cell.isConnected) return;
  cell.style.height = "auto";
  const borders = cell.offsetHeight - cell.clientHeight;
  cell.style.height = `${cell.scrollHeight + borders}px`;
}

/**
 * Parse Excel-style TSV clipboard text into a rectangular string matrix.
 *
 * Follows how Excel writes TSV: a field that starts with `"` runs to the
 * closing quote, `""` inside it is a literal quote, and tabs / line breaks
 * inside quotes belong to the cell. A `"` later in an unquoted field is
 * literal; text after a closing quote is kept as-is. One trailing line break
 * (outside quotes) is ignored. CRLF / CR are normalised to LF.
 * @param {string} text
 * @returns {string[][]}
 */
export function parseClipboardTable(text) {
  const source = String(text ?? "").replace(/\r\n?/g, "\n");
  if (!source) return [[""]];

  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  let field = "";
  let fieldStart = true;
  let inQuotes = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inQuotes) {
      if (ch !== '"') {
        field += ch;
      } else if (source[i + 1] === '"') {
        field += '"';
        i += 1;
      } else {
        inQuotes = false;
      }
      continue;
    }
    if (ch === '"' && fieldStart) {
      inQuotes = true;
      fieldStart = false;
    } else if (ch === "\t") {
      row.push(field);
      field = "";
      fieldStart = true;
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      fieldStart = true;
    } else {
      field += ch;
      fieldStart = false;
    }
  }

  // Close the final row unless the text ended on a row break (trailing LF).
  const endedOnRowBreak = fieldStart && row.length === 0 && rows.length > 0;
  if (!endedOnRowBreak) {
    row.push(field);
    rows.push(row);
  }

  const width = rows.reduce((max, next) => Math.max(max, next.length), 0);
  return rows.map((row) => {
    const next = row.slice();
    while (next.length < width) next.push("");
    return next;
  });
}

/**
 * Format a cell value for Excel-friendly TSV.
 * @param {unknown} value
 * @param {ColumnType} [type]
 */
export function formatCellForClipboard(value, type) {
  if (value === null || value === undefined) return "";
  if (type === "logical" || typeof value === "boolean") {
    return value ? "true" : "false";
  }
  return String(value);
}

/**
 * Escape a TSV field (quote when it contains tab, newline, or quotes).
 * @param {string} value
 */
function escapeTsvCell(value) {
  const text = String(value ?? "");
  if (/[\t\n\r"]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Serialize columns + rows to Excel-friendly TSV (header row + data).
 * @param {Column[]} columns
 * @param {Row[]} rows
 * @param {{ includeHeader?: boolean }} [options]
 * @returns {string}
 */
export function formatClipboardTable(
  columns,
  rows,
  { includeHeader = true } = {}
) {
  const cols = Array.isArray(columns) ? columns : [];
  const dataRows = Array.isArray(rows) ? rows : [];
  if (!cols.length) return "";

  const header = cols.map((col) => escapeTsvCell(col.label ?? ""));
  const body = dataRows.map((row) =>
    cols.map((col) =>
      escapeTsvCell(formatCellForClipboard(row?.cells?.[col.id], col.type))
    )
  );
  return (includeHeader ? [header, ...body] : body).map((line) => line.join("\t")).join("\n");
}

/**
 * True when clipboard text parses to more than one cell (see
 * {@link parseClipboardTable}). A quoted Excel cell with line breaks or tabs
 * is a single cell, not a table.
 * @param {string} text
 */
export function isTabularClipboardText(text) {
  const value = String(text ?? "");
  if (!value) return false;
  const matrix = parseClipboardTable(value);
  return matrix.length > 1 || (matrix[0]?.length ?? 0) > 1;
}

/**
 * Split a clipboard string matrix into column labels and data rows.
 * When `firstRowIsHeader` is true, row 0 becomes labels; otherwise labels are
 * `Column 1`…`Column N` and every row is data.
 * @param {string[][]} matrix
 * @param {{ firstRowIsHeader?: boolean }} [options]
 * @returns {{ labels: string[], data: string[][] } | null}
 */
export function splitClipboardMatrix(matrix, { firstRowIsHeader = false } = {}) {
  if (!Array.isArray(matrix) || matrix.length === 0) return null;
  const width = matrix[0]?.length ?? 0;
  if (!width) return null;

  /** @param {string[]} row */
  function padRow(row) {
    const next = row.slice(0, width);
    while (next.length < width) next.push("");
    return next;
  }

  if (firstRowIsHeader) {
    const labels = matrix[0].map((cell, index) => {
      const label = String(cell ?? "").trim();
      return label || `Column ${index + 1}`;
    });
    return {
      labels,
      data: matrix.slice(1).map(padRow),
    };
  }

  return {
    labels: Array.from(
      { length: width },
      (_, index) => `Column ${index + 1}`
    ),
    data: matrix.map(padRow),
  };
}


function resolveDisabled(rootEl, disabledOption) {
  if (typeof disabledOption === "boolean") return disabledOption;
  return parseBooleanAttr(rootEl?.dataset.tabularInputDisabled) ?? false;
}

/**
 * Generate ids that never match one already in the grid. `reserve` records the
 * ids callers supply in `columns` / `rows`.
 * @typedef {((prefix: string) => string) & { reserve: (items: unknown) => void }} IdFactory
 * @returns {IdFactory}
 */
export function createIdFactory() {
  let seq = 0;
  /** @type {Set<string>} */
  const used = new Set();
  const nextId = (prefix) => {
    let id;
    do {
      seq += 1;
      id = `${prefix}-${seq}`;
    } while (used.has(id));
    used.add(id);
    return id;
  };
  const reserve = (items) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      const id = suppliedId(item);
      if (id) used.add(id);
    }
  };
  return Object.assign(nextId, { reserve });
}

/**
 * @param {unknown} item
 * @returns {string} Trimmed id, or "" when none was supplied
 */
function suppliedId(item) {
  const id = item && typeof item === "object" ? item.id : null;
  return typeof id === "string" ? id.trim() : "";
}

/**
 * Supplied ids, with missing and repeated ones replaced by new ids.
 * @param {unknown[]} items
 * @param {IdFactory} nextId
 * @param {string} prefix
 * @returns {string[]}
 */
function uniqueIds(items, nextId, prefix) {
  nextId.reserve(items);
  const seen = new Set();
  return items.map((item) => {
    const supplied = suppliedId(item);
    const id = supplied && !seen.has(supplied) ? supplied : nextId(prefix);
    seen.add(id);
    return id;
  });
}

/**
 * @param {unknown} columns
 * @param {IdFactory} nextId
 * @returns {Column[]}
 */
export function normalizeColumns(columns, nextId) {
  if (!Array.isArray(columns) || columns.length === 0) {
    return [{ id: nextId("col"), label: "Column 1", type: "auto" }];
  }
  const ids = uniqueIds(columns, nextId, "col");
  return columns.map((col, index) => {
    const raw = col && typeof col === "object" ? col : {};
    const id = ids[index];
    const label =
      typeof raw.label === "string" && raw.label.trim()
        ? raw.label.trim()
        : `Column ${index + 1}`;
    return { id, label, type: parseColumnType(raw.type) };
  });
}

/**
 * @param {unknown} rows
 * @param {Column[]} columns
 * @param {IdFactory} nextId
 * @returns {Row[]}
 */
export function normalizeRows(rows, columns, nextId) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return [
      {
        id: nextId("row"),
        cells: Object.fromEntries(
          columns.map((col) => [col.id, defaultValueForType(col.type)])
        ),
      },
    ];
  }
  const ids = uniqueIds(rows, nextId, "row");
  return rows.map((row, index) => {
    const raw = row && typeof row === "object" ? row : {};
    const id = ids[index];
    const cells = {};
    const source =
      raw.cells && typeof raw.cells === "object" && !Array.isArray(raw.cells)
        ? raw.cells
        : {};
    for (const col of columns) {
      cells[col.id] =
        col.id in source
          ? coerceCellValue(source[col.id], col.type)
          : defaultValueForType(col.type);
    }
    return { id, cells };
  });
}

/**
 * Final index for a dragged column / row: the number of other items whose
 * midpoint lies before the pointer.
 * @param {{ start: number, end: number }[]} spans Item extents in order
 * @param {number} fromIndex
 * @param {number} pos Pointer position in the same coordinate space
 * @returns {number}
 */
export function reorderDropIndex(spans, fromIndex, pos) {
  return spans.filter(
    ({ start, end }, index) => index !== fromIndex && (start + end) / 2 < pos
  ).length;
}

/**
 * Index of the span under a position, clamped to the first / last one.
 * @param {{ start: number, end: number }[]} spans Item extents in order
 * @param {number} pos
 * @returns {number}
 */
export function spanIndexAt(spans, pos) {
  let index = 0;
  spans.forEach(({ start }, i) => {
    if (start <= pos) index = i;
  });
  return index;
}

/**
 * Auto-scroll step (px per frame) for a pointer near either end of a viewport.
 * @param {number} pos
 * @param {number} min
 * @param {number} max
 */
function edgeScrollStep(pos, min, max) {
  if (pos < min + REORDER_EDGE) return -8;
  if (pos > max - REORDER_EDGE) return 8;
  return 0;
}

/**
 * @param {HTMLElement | null} rootEl
 */
export function initTabularInput(
  rootEl,
  {
    columns: columnsOption,
    rows: rowsOption,
    disabled,
    breakout: breakoutOption,
    onChange,
  } = {}
) {
  if (!rootEl) return null;

  const nextId = createIdFactory();
  let isDisabled = resolveDisabled(rootEl, disabled);
  /** User preference: allow centered canvas breakout when the grid overflows. */
  let breakoutEnabled =
    typeof breakoutOption === "boolean"
      ? breakoutOption
      : (parseBooleanAttr(rootEl.dataset.tabularInputBreakout) ?? true);
  /** Whether content is wider than the page-body slot. */
  let isOverflowing = false;
  /** @type {number | null} */
  let breakoutSyncFrame = null;

  /** @type {Column[]} */
  let columns = normalizeColumns(columnsOption, nextId);
  /** @type {Row[]} */
  let rows = normalizeRows(rowsOption, columns, nextId);

  /** @type {Map<string, string>} */
  const renameDrafts = new Map();
  /** Type each column's cells are currently drawn as. @type {Map<string, ColumnType>} */
  const shownTypes = new Map();
  /** True while cells are replaced: a removed field's blur must not write back. */
  let isRebuilding = false;
  /** Pending auto-type display updates. @type {Set<ReturnType<typeof setTimeout>>} */
  const typeSyncTimers = new Set();
  /** @type {{ destroy: () => void }[]} */
  let typeMenus = [];
  /**
   * Selected cell range (row / column indexes); `anchor` keeps focus.
   * @type {{ anchor: CellPos, head: CellPos } | null}
   */
  let cellRange = null;
  /** Ends the current cell-range drag. */
  let cancelRangeDrag = () => {};
  /** Removes the document listeners that live as long as a range. */
  let removeRangeListeners = () => {};
  /** Set while the click that ends a range drag is due. */
  let suppressRangeClick = false;
  /** Header whose column menu is open; its column stays framed. @type {HTMLElement | null} */
  let menuHeaderEl = null;
  /** Header under a mouse / pen pointer. @type {HTMLElement | null} */
  let hoveredHeaderEl = null;
  /** Ends the current press / reorder drag without moving anything. */
  let cancelReorderDrag = () => {};

  const wrapEl = document.createElement("div");
  wrapEl.className = "table-wrap tabular-input-wrap";

  const tableEl = document.createElement("table");
  tableEl.className = "table table--compact tabular-input-table";

  const theadEl = document.createElement("thead");
  const tbodyEl = document.createElement("tbody");
  tableEl.append(theadEl, tbodyEl);
  /** Hover / lifted frame around one column (header to last data row). */
  const columnFrameEl = document.createElement("div");
  columnFrameEl.className = "tabular-input-column-frame";
  columnFrameEl.setAttribute("aria-hidden", "true");
  /** Outline and tint behind a selected cell range. */
  const rangeFrameEl = document.createElement("div");
  rangeFrameEl.className = "tabular-input-range-frame";
  rangeFrameEl.setAttribute("aria-hidden", "true");
  wrapEl.append(columnFrameEl, rangeFrameEl, tableEl);

  const breakoutBtn = document.createElement("button");
  breakoutBtn.type = "button";
  breakoutBtn.className = "btn tabular-input-breakout-toggle";
  breakoutBtn.setAttribute("aria-pressed", "true");
  setHidden(breakoutBtn, true);

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "btn btn-label-flash tabular-input-copy";
  copyBtn.setAttribute("aria-label", "Copy table");
  copyBtn.dataset.tooltip = "Copy in tabular format";
  const copyLabelEl = document.createElement("span");
  copyLabelEl.className = BUTTON_LABEL_FLASH_LABEL_CLASS;
  copyLabelEl.textContent = "Copy";
  copyBtn.append(
    createIcon("copy", { className: "btn-icon-svg" }),
    copyLabelEl
  );

  const pasteBtn = document.createElement("button");
  pasteBtn.type = "button";
  pasteBtn.className = "btn btn-label-flash tabular-input-paste";
  pasteBtn.setAttribute("aria-label", "Paste table");
  pasteBtn.dataset.tooltip = "Replace table from clipboard";
  const pasteLabelEl = document.createElement("span");
  pasteLabelEl.className = BUTTON_LABEL_FLASH_LABEL_CLASS;
  pasteLabelEl.textContent = "Paste";
  pasteBtn.append(
    createIcon("paste", { className: "btn-icon-svg" }),
    pasteLabelEl
  );

  const pasteHeadersBtn = document.createElement("button");
  pasteHeadersBtn.type = "button";
  pasteHeadersBtn.className = "btn btn-label-flash tabular-input-paste-headers";
  pasteHeadersBtn.setAttribute("aria-label", "Paste with headers");
  pasteHeadersBtn.dataset.tooltip =
    "Replace table from clipboard; first row becomes column headers";
  const pasteHeadersLabelEl = document.createElement("span");
  pasteHeadersLabelEl.className = BUTTON_LABEL_FLASH_LABEL_CLASS;
  pasteHeadersLabelEl.textContent = "Paste with Headers";
  pasteHeadersBtn.append(
    createIcon("paste-special", { className: "btn-icon-svg" }),
    pasteHeadersLabelEl
  );

  prepareButtonLabelFlash(copyBtn, {
    idle: "Copy",
  });
  prepareButtonLabelFlash(pasteBtn, {
    idle: "Paste",
    success: "Pasted",
    measureLabels: ["Ctrl+V"],
  });
  prepareButtonLabelFlash(pasteHeadersBtn, {
    idle: "Paste with Headers",
    success: "Pasted",
    measureLabels: ["Ctrl+V"],
  });

  const addRowBtn = document.createElement("button");
  addRowBtn.type = "button";
  addRowBtn.className = "btn btn-icon tabular-input-add-row";
  addRowBtn.setAttribute("aria-label", "Add row");
  addRowBtn.dataset.tooltip = "Add row";
  addRowBtn.append(createIcon("plus", { className: "btn-icon-svg" }));

  const footerActions = document.createElement("div");
  footerActions.className = "tabular-input-footer-actions";
  footerActions.append(breakoutBtn, copyBtn, pasteBtn, pasteHeadersBtn);

  const addColBtn = document.createElement("button");
  addColBtn.type = "button";
  addColBtn.className = "btn btn-icon tabular-input-add-column";
  addColBtn.setAttribute("aria-label", "Add column");
  addColBtn.dataset.tooltip = "Add column";
  addColBtn.append(createIcon("plus", { className: "btn-icon-svg" }));

  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "btn btn-danger btn-icon tabular-input-reset";
  resetBtn.setAttribute("aria-label", "Reset table");
  resetBtn.dataset.tooltip = "Reset table";
  resetBtn.setAttribute("aria-haspopup", "dialog");
  resetBtn.setAttribute("aria-expanded", "false");
  resetBtn.append(createIcon("delete", { className: "btn-icon-svg" }));

  const resetSizeLabelId = `tabular-input-reset-size-${nextId("dlg")}`;
  const resetSlot = document.createElement("div");
  resetSlot.className = "tabular-input-reset-slot";

  const sizePopover = document.createElement("div");
  sizePopover.className = "tabular-input-size-popover hidden";
  sizePopover.setAttribute("role", "dialog");
  sizePopover.setAttribute("aria-label", "Choose table size");
  sizePopover.hidden = true;

  const sizePickerLabel = document.createElement("div");
  sizePickerLabel.id = resetSizeLabelId;
  sizePickerLabel.className = "tabular-input-size-picker-label";
  sizePickerLabel.setAttribute("aria-live", "polite");

  const sizePicker = document.createElement("div");
  sizePicker.className = "tabular-input-size-picker";
  sizePicker.setAttribute("role", "grid");
  sizePicker.setAttribute("aria-label", "Table size");
  sizePicker.setAttribute("aria-describedby", resetSizeLabelId);

  /** @type {HTMLButtonElement[]} */
  const sizePickerCells = [];
  let sizePickerCols = SIZE_PICKER_DEFAULT.cols;
  let sizePickerRows = SIZE_PICKER_DEFAULT.rows;
  let sizePopoverOpen = false;

  for (let row = 1; row <= SIZE_PICKER_MAX_ROWS; row += 1) {
    const rowEl = document.createElement("div");
    rowEl.className = "tabular-input-size-picker-row";
    rowEl.setAttribute("role", "row");
    for (let col = 1; col <= SIZE_PICKER_MAX_COLS; col += 1) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "tabular-input-size-picker-cell";
      cell.setAttribute("role", "gridcell");
      cell.dataset.cols = String(col);
      cell.dataset.rows = String(row);
      cell.setAttribute("aria-label", `${col} by ${row}`);
      rowEl.append(cell);
      sizePickerCells.push(cell);
    }
    sizePicker.append(rowEl);
  }

  sizePopover.append(sizePickerLabel, sizePicker);
  resetSlot.append(resetBtn, sizePopover);

  const liveEl = document.createElement("div");
  liveEl.className = "tabular-input-live";
  liveEl.setAttribute("aria-live", "polite");

  rootEl.replaceChildren(wrapEl, liveEl);
  rootEl.classList.add("tabular-input");

  function setSizePickerHighlight(cols, rows) {
    sizePickerCols = cols;
    sizePickerRows = rows;
    sizePickerLabel.textContent = `${cols} × ${rows}`;
    for (const cell of sizePickerCells) {
      const c = Number(cell.dataset.cols);
      const r = Number(cell.dataset.rows);
      const inRange = c <= cols && r <= rows;
      const isCorner = c === cols && r === rows;
      cell.classList.toggle("is-selected", inRange);
      cell.setAttribute("aria-selected", isCorner ? "true" : "false");
      cell.tabIndex = isCorner ? 0 : -1;
    }
  }

  function clearSizePopoverPosition() {
    sizePopover.style.position = "";
    sizePopover.style.top = "";
    sizePopover.style.left = "";
    sizePopover.style.right = "";
    sizePopover.style.bottom = "";
    sizePopover.style.zIndex = "";
  }

  function positionSizePopover() {
    const rect = resetBtn.getBoundingClientRect();
    const gap = 4;
    const padding = 8;
    const viewportWidth = document.documentElement.clientWidth;

    sizePopover.style.position = "fixed";
    sizePopover.style.zIndex = "200";
    sizePopover.style.bottom = "auto";
    sizePopover.style.right = "auto";
    sizePopover.style.top = `${rect.bottom + gap}px`;
    sizePopover.style.left = `${rect.left}px`;

    const placed = sizePopover.getBoundingClientRect();
    if (placed.bottom > window.innerHeight - padding) {
      sizePopover.style.top = `${Math.max(padding, rect.top - placed.height - gap)}px`;
    }
    const placedX = sizePopover.getBoundingClientRect();
    if (placedX.right > viewportWidth - padding) {
      sizePopover.style.left = `${Math.max(padding, viewportWidth - placedX.width - padding)}px`;
    }
    if (placedX.left < padding) {
      sizePopover.style.left = `${padding}px`;
    }
  }

  function closeSizePopover() {
    if (!sizePopoverOpen) return;
    sizePopoverOpen = false;
    setHidden(sizePopover, true);
    clearSizePopoverPosition();
    resetBtn.setAttribute("aria-expanded", "false");
    resetBtn.focus();
  }

  function openSizePopover() {
    for (const menu of typeMenus) menu.closeMenu();
    setSizePickerHighlight(SIZE_PICKER_DEFAULT.cols, SIZE_PICKER_DEFAULT.rows);
    sizePopoverOpen = true;
    setHidden(sizePopover, false);
    resetBtn.setAttribute("aria-expanded", "true");
    positionSizePopover();
    const corner = sizePicker.querySelector(
      '.tabular-input-size-picker-cell[aria-selected="true"]'
    );
    if (corner instanceof HTMLButtonElement) corner.focus();
  }

  function applySizePickerSelection() {
    resetToBlank({
      columnCount: sizePickerCols,
      rowCount: sizePickerRows,
    });
    closeSizePopover();
  }

  sizePicker.addEventListener("pointerover", (event) => {
    const cell = event.target.closest(".tabular-input-size-picker-cell");
    if (!(cell instanceof HTMLButtonElement) || !sizePicker.contains(cell)) {
      return;
    }
    setSizePickerHighlight(Number(cell.dataset.cols), Number(cell.dataset.rows));
  });

  sizePicker.addEventListener("pointerleave", () => {
    setSizePickerHighlight(SIZE_PICKER_DEFAULT.cols, SIZE_PICKER_DEFAULT.rows);
  });

  sizePicker.addEventListener("click", (event) => {
    const cell = event.target.closest(".tabular-input-size-picker-cell");
    if (!(cell instanceof HTMLButtonElement) || !sizePicker.contains(cell)) {
      return;
    }
    setSizePickerHighlight(Number(cell.dataset.cols), Number(cell.dataset.rows));
    applySizePickerSelection();
  });

  sizePicker.addEventListener("keydown", (event) => {
    if (!sizePopoverOpen) return;
    const current = sizePicker.querySelector(
      '.tabular-input-size-picker-cell[aria-selected="true"]'
    );
    if (!(current instanceof HTMLButtonElement)) return;

    let cols = Number(current.dataset.cols);
    let rows = Number(current.dataset.rows);
    if (event.key === "ArrowRight") cols = Math.min(SIZE_PICKER_MAX_COLS, cols + 1);
    else if (event.key === "ArrowLeft") cols = Math.max(1, cols - 1);
    else if (event.key === "ArrowDown") rows = Math.min(SIZE_PICKER_MAX_ROWS, rows + 1);
    else if (event.key === "ArrowUp") rows = Math.max(1, rows - 1);
    else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      applySizePickerSelection();
      return;
    } else {
      return;
    }

    event.preventDefault();
    setSizePickerHighlight(cols, rows);
    const next = sizePicker.querySelector(
      `.tabular-input-size-picker-cell[data-cols="${cols}"][data-rows="${rows}"]`
    );
    if (next instanceof HTMLButtonElement) next.focus();
  });

  setSizePickerHighlight(SIZE_PICKER_DEFAULT.cols, SIZE_PICKER_DEFAULT.rows);

  const removeSizePopoverOutside = onDocumentClickOutside((event) => {
    if (!sizePopoverOpen) return;
    if (resetSlot.contains(event.target)) return;
    closeSizePopover();
  });

  const removeSizePopoverEscape = onDocumentEscape(() => {
    if (!sizePopoverOpen) return false;
    closeSizePopover();
    return true;
  }, { priority: 50 });

  function onSizePopoverViewportChange() {
    if (sizePopoverOpen) closeSizePopover();
  }

  window.addEventListener("scroll", onSizePopoverViewportChange, true);
  window.addEventListener("resize", onSizePopoverViewportChange);

  /**
   * Set `resolvedType`, and for auto columns derive the cells from the entered
   * text. Cells written without `raw` are taken as newly entered.
   * @param {Column} column
   */
  function resolveColumn(column) {
    if (column.type !== "auto") {
      column.resolvedType = column.type;
      return;
    }
    const texts = rows.map((row) => {
      row.raw ??= {};
      row.raw[column.id] ??= String(
        coerceCellValue(row.cells[column.id], "text")
      );
      return row.raw[column.id];
    });
    const resolved = detectAutoColumnType(texts);
    column.resolvedType = resolved;
    rows.forEach((row, index) => {
      row.cells[column.id] = coerceCellValue(texts[index], resolved);
    });
  }

  /**
   * Write a cell value, dropping any remembered auto text.
   * @param {Row} row
   * @param {Column} column
   * @param {unknown} value
   */
  function writeCell(row, column, value) {
    if (row.raw) delete row.raw[column.id];
    row.cells[column.id] = coerceCellValue(value, column.type);
  }

  /**
   * New row that keeps every column's current type: a detected logical column
   * starts switched off (in the column's own wording), since a blank there
   * would turn its toggles back into text fields.
   * @returns {Row}
   */
  function createBlankRow() {
    const sample = rows[rows.length - 1];
    return {
      id: nextId("row"),
      cells: Object.fromEntries(
        columns.map((col) => [
          col.id,
          col.type === "auto" && col.resolvedType === "logical"
            ? toggledLogicalText(sample?.raw?.[col.id] ?? "", false)
            : defaultValueForType(col.type),
        ])
      ),
    };
  }

  /**
   * Switch a column's chosen type, converting from the entered text.
   * @param {Column} column
   * @param {ColumnType | "auto"} type
   */
  function applyColumnType(column, type) {
    column.type = type;
    for (const row of rows) {
      writeCell(row, column, row.raw?.[column.id] ?? row.cells[column.id]);
    }
  }

  /** @param {Column} column */
  function typeTooltip(column) {
    return column.type === "auto"
      ? `Auto type: ${typeLabel(column.resolvedType)}`
      : `${typeLabel(column.type)} type`;
  }

  /**
   * @param {HTMLElement} td
   * @param {ColumnType} type
   */
  function syncCellTypeClasses(td, type) {
    td.classList.toggle("table-num", type === "number");
    td.classList.toggle("tabular-input-logical-cell", type === "logical");
  }

  /**
   * Redraw one auto column after its detected type changed. Leaves the rest of
   * the grid (and focus) alone.
   * @param {Column} column
   */
  function syncShownType(column) {
    const index = columns.indexOf(column);
    const type = column.resolvedType;
    const shown = shownTypes.get(column.id);
    if (index < 0 || !type || shown === type) return;
    shownTypes.set(column.id, type);

    const trigger = theadEl.querySelector(
      `.tabular-input-type-trigger[data-column-id="${CSS.escape(column.id)}"]`
    );
    if (trigger instanceof HTMLElement) {
      trigger.dataset.tooltip = typeTooltip(column);
      trigger.firstElementChild?.replaceWith(
        createIcon(typeIconId(type), {
          className: "tabular-input-type-current-icon",
        })
      );
    }

    // Text and number share the same free-text field in auto columns.
    const swapControls = shown === "logical" || type === "logical";
    const trs = tbodyEl.querySelectorAll("tr[data-row-id]");
    rows.forEach((row, rowIndex) => {
      // +1: leading row-move cell
      const td = trs[rowIndex]?.children[index + 1];
      if (!(td instanceof HTMLElement)) return;
      syncCellTypeClasses(td, type);
      if (!swapControls) return;
      const hadFocus = td.contains(document.activeElement);
      const control = createCellControl(column, row, rowIndex);
      td.replaceChildren(control);
      if (hadFocus) {
        const target = control.matches("[data-tabular-input-cell]")
          ? control
          : control.querySelector("[data-tabular-input-cell]");
        target?.focus();
      }
    });
    scheduleBreakoutSync();
    announce(`Column ${column.label} detected as ${typeLabel(type)}`);
  }

  /**
   * Update an auto column once focus has moved on from an edited cell.
   * @param {Column} column
   * @param {HTMLElement} cell
   */
  function scheduleShownTypeSync(column, cell) {
    const timer = setTimeout(() => {
      typeSyncTimers.delete(timer);
      // Still editing (e.g. only the window lost focus): wait for the next blur.
      if (document.activeElement === cell) return;
      syncShownType(column);
    });
    typeSyncTimers.add(timer);
  }

  function clearTypeSyncTimers() {
    for (const timer of typeSyncTimers) clearTimeout(timer);
    typeSyncTimers.clear();
  }

  function snapshot() {
    return {
      columns: columns.map((col) => ({ ...col })),
      rows: rows.map((row) => ({
        id: row.id,
        cells: { ...row.cells },
      })),
    };
  }

  function emit(source) {
    const data = snapshot();
    onChange?.({
      rootEl,
      columns: data.columns,
      rows: data.rows,
      source,
    });
  }

  function announce(message) {
    liveEl.textContent = "";
    // Force a live region update when the same message repeats.
    requestAnimationFrame(() => {
      liveEl.textContent = message;
    });
  }

  /**
   * Pending footer paste (clipboard read and / or “press Ctrl+V” capture).
   * @type {{
   *   button: HTMLButtonElement,
   *   reset: () => void,
   *   paste: ReturnType<typeof pasteFromClipboard>,
   * } | null}
   */
  let pasteCaptureSession = null;
  /** Set by Ctrl/Cmd+Shift+V; consumed by the next `paste` event. */
  let rawPasteArmed = false;

  function syncDisabled() {
    rootEl.classList.toggle("tabular-input--disabled", isDisabled);
    addRowBtn.disabled = isDisabled;
    addColBtn.disabled = isDisabled;
    resetBtn.disabled = isDisabled;
    breakoutBtn.disabled = isDisabled;
    copyBtn.disabled = isDisabled;
    pasteBtn.disabled = isDisabled;
    pasteHeadersBtn.disabled = isDisabled;
  }

  function getSlotWidth() {
    const slot = rootEl.parentElement;
    return slot?.clientWidth ?? rootEl.clientWidth;
  }

  function getCanvasMaxWidth() {
    const main = rootEl.closest("main");
    let pad = 0;
    if (main) {
      const style = getComputedStyle(main);
      pad =
        (parseFloat(style.paddingLeft) || 0) +
        (parseFloat(style.paddingRight) || 0);
    }
    if (!pad) {
      const probe = document.createElement("div");
      probe.style.cssText =
        "position:absolute;visibility:hidden;pointer-events:none;width:var(--page-padding-x)";
      document.body.append(probe);
      pad = probe.offsetWidth * 2;
      probe.remove();
    }
    return Math.max(0, document.documentElement.clientWidth - pad);
  }

  function syncBreakoutButton() {
    const active = isOverflowing && breakoutEnabled;
    const shortLabel = active ? "Fit" : "Overflow";
    const tip = active ? "Fit to page width" : "Expand to canvas width";
    breakoutBtn.setAttribute("aria-pressed", active ? "true" : "false");
    breakoutBtn.setAttribute("aria-label", tip);
    breakoutBtn.dataset.tooltip = tip;
    const iconId = active ? "fullscreen-exit" : "fullscreen";
    const labelEl = document.createElement("span");
    labelEl.className = "tabular-input-breakout-label";
    labelEl.textContent = shortLabel;
    breakoutBtn.replaceChildren(
      createIcon(iconId, { className: "btn-icon-svg" }),
      labelEl
    );
  }

  function getWrapBorderX() {
    const style = getComputedStyle(wrapEl);
    return (
      (parseFloat(style.borderLeftWidth) || 0) +
      (parseFloat(style.borderRightWidth) || 0)
    );
  }

  function clearBreakoutStyles() {
    rootEl.classList.remove("tabular-input--breakout");
    rootEl.style.removeProperty("--tabular-breakout-width");
    rootEl.style.removeProperty("width");
    rootEl.style.removeProperty("max-width");
    rootEl.style.removeProperty("margin-left");
    wrapEl.style.removeProperty("overflow-x");
  }

  function syncBreakoutLayout() {
    breakoutSyncFrame = null;

    // Measure against the page-body slot without breakout applied.
    clearBreakoutStyles();
    const slotWidth = getSlotWidth();
    const contentWidth = Math.max(tableEl.scrollWidth, wrapEl.scrollWidth);
    isOverflowing = contentWidth > slotWidth + 1;

    setHidden(breakoutBtn, !isOverflowing);
    syncBreakoutButton();

    if (!isOverflowing || !breakoutEnabled) return;

    // Include .table-wrap borders so the table fits without a 1–2px scrollbar.
    const needed = Math.ceil(contentWidth + getWrapBorderX());
    const canvasMax = getCanvasMaxWidth();
    const width = Math.min(needed, canvasMax);
    rootEl.style.setProperty("--tabular-breakout-width", `${width}px`);
    rootEl.style.width = `${width}px`;
    rootEl.style.maxWidth = `calc(100vw - 2 * var(--page-padding-x))`;
    rootEl.style.marginLeft = `calc((100% - ${width}px) / 2)`;
    rootEl.classList.add("tabular-input--breakout");
    // Hide residual subpixel overflow when we sized to fit; keep scroll if clamped.
    wrapEl.style.overflowX = needed <= canvasMax ? "hidden" : "";
  }

  function scheduleBreakoutSync() {
    if (breakoutSyncFrame !== null) return;
    breakoutSyncFrame = requestAnimationFrame(() => {
      syncBreakoutLayout();
      if (menuHeaderEl) setColumnFrame(menuHeaderEl, "is-menu-open", true);
      if (cellRange) drawCellRange();
    });
  }

  /**
   * @param {Column} column
   * @param {Row} row
   * @param {number} rowIndex
   */
  function createCellControl(column, row, rowIndex) {
    const value = row.cells[column.id];

    if (column.resolvedType === "logical") {
      const toggleEl = document.createElement("div");
      toggleEl.className = "toggle toggle--slim tabular-input-logical";

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "toggle-btn";
      toggleBtn.setAttribute("role", "switch");
      toggleBtn.setAttribute(
        "aria-checked",
        value ? "true" : "false"
      );
      toggleBtn.setAttribute(
        "aria-label",
        `${column.label}, row ${rowIndex + 1}`
      );
      toggleBtn.dataset.tabularInputCell = "";
      toggleBtn.dataset.rowId = row.id;
      toggleBtn.dataset.columnId = column.id;

      const track = document.createElement("span");
      track.className = "toggle-track";
      track.setAttribute("aria-hidden", "true");
      const thumb = document.createElement("span");
      thumb.className = "toggle-thumb";
      track.append(thumb);
      toggleBtn.append(track);

      const hiddenInput = document.createElement("input");
      hiddenInput.type = "hidden";
      hiddenInput.className = "toggle-value";
      hiddenInput.value = value ? "true" : "false";

      toggleEl.append(toggleBtn, hiddenInput);

      initToggle(toggleEl, {
        defaultChecked: Boolean(value),
        disabled: isDisabled,
        onChange: ({ checked, source }) => {
          if (isDisabled || source === "init") return;
          row.cells[column.id] = checked;
          if (column.type === "auto") {
            row.raw ??= {};
            row.raw[column.id] = toggledLogicalText(row.raw[column.id], checked);
          }
          emit("input");
        },
      });

      return toggleEl;
    }

    // Text cells are single-row textareas so values can hold line breaks
    // (Shift+Enter / Alt+Enter, or a pasted multi-line Excel cell). Number
    // cells stay `<input type="text">` so arrow keys can walk the caret
    // through digits; type="number" hides the caret position from scripts.
    // Auto columns always take free text, so any value can change the type.
    const isNumber = column.type === "number";
    /** @type {HTMLInputElement | HTMLTextAreaElement} */
    const input = isNumber
      ? document.createElement("input")
      : document.createElement("textarea");
    input.className = "input tabular-input-cell";
    input.disabled = isDisabled;
    input.dataset.tabularInputCell = "";
    input.dataset.rowId = row.id;
    input.dataset.columnId = column.id;
    input.setAttribute("aria-label", `${column.label}, row ${rowIndex + 1}`);

    if (input instanceof HTMLInputElement) {
      input.type = "text";
      input.inputMode = "decimal";
      input.classList.add("tabular-input-cell--number");
    } else {
      input.rows = 1;
      input.setAttribute("wrap", "off");
      input.classList.add("tabular-input-cell--text");
    }
    const shownValue = column.type === "auto" ? row.raw?.[column.id] : value;
    input.value =
      shownValue === null || shownValue === undefined ? "" : String(shownValue);

    let numberDraft = input.value;

    input.addEventListener("input", () => {
      if (isDisabled) return;
      if (column.type === "number") {
        if (!isNumberDraft(input.value)) {
          const shift = input.value.length - numberDraft.length;
          const caret = Math.min(
            Math.max((input.selectionStart ?? input.value.length) - shift, 0),
            numberDraft.length
          );
          input.value = numberDraft;
          input.setSelectionRange(caret, caret);
          return;
        }
        numberDraft = input.value;
        if (input.value.trim() === "") {
          row.cells[column.id] = null;
        } else {
          const parsed = Number(input.value.replace(/,/g, ""));
          if (Number.isFinite(parsed)) {
            row.cells[column.id] = parsed;
          }
        }
      } else {
        writeCell(row, column, input.value);
        // Data follows every edit; the display waits until the cell is left.
        if (column.type === "auto") resolveColumn(column);
        autosizeTextCell(input);
      }
      emit("input");
    });

    input.addEventListener("blur", () => {
      if (isRebuilding) return;
      if (column.type === "auto") scheduleShownTypeSync(column, input);
      if (isDisabled || column.type !== "number") return;
      const next = coerceCellValue(input.value, "number");
      const previous = row.cells[column.id];
      row.cells[column.id] = next;
      input.value = next === null ? "" : String(next);
      numberDraft = input.value;
      if (previous !== next) emit("input");
    });

    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      // Shift+Enter: native line break in text cells (no-op in number cells).
      if (event.shiftKey) return;
      event.preventDefault();
      if (event.altKey) {
        // Alt+Enter: Excel's in-cell line break.
        if (input instanceof HTMLTextAreaElement && !isDisabled) {
          input.setRangeText("\n", input.selectionStart, input.selectionEnd, "end");
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        return;
      }
      const nextRow = rows[rowIndex + 1];
      if (!nextRow) return;
      const next = tbodyEl.querySelector(
        `[data-row-id="${CSS.escape(nextRow.id)}"][data-column-id="${CSS.escape(column.id)}"]`
      );
      if (next instanceof HTMLElement) next.focus();
    });

    return input;
  }

  /**
   * @param {Column} column
   */
  /** Viewport position of the wrap's scrolled content origin. */
  function wrapContentOrigin() {
    const rect = wrapEl.getBoundingClientRect();
    return {
      x: rect.left + wrapEl.clientLeft - wrapEl.scrollLeft,
      y: rect.top + wrapEl.clientTop - wrapEl.scrollTop,
    };
  }

  /** Bottom of the last data row (header when empty); excludes the footer. */
  function columnBottom() {
    const dataRows = tbodyEl.querySelectorAll("tr[data-row-id]");
    return (dataRows[dataRows.length - 1] ?? theadEl).getBoundingClientRect()
      .bottom;
  }

  /**
   * Place a frame over a viewport rectangle.
   * @param {HTMLElement} frameEl
   * @param {{ left: number, top: number, right: number, bottom: number }} rect
   */
  function placeFrame(frameEl, { left, top, right, bottom }) {
    const origin = wrapContentOrigin();
    frameEl.style.left = `${left - origin.x}px`;
    frameEl.style.top = `${top - origin.y}px`;
    frameEl.style.width = `${right - left}px`;
    frameEl.style.height = `${bottom - top}px`;
  }

  /**
   * Toggle a column frame state.
   * @param {HTMLElement} th
   * @param {"is-hovered" | "is-menu-open" | "is-lifted"} state
   * @param {boolean} on
   */
  function setColumnFrame(th, state, on) {
    if (on) {
      const { left, top, right } = th.getBoundingClientRect();
      placeFrame(columnFrameEl, { left, top, right, bottom: columnBottom() });
    }
    columnFrameEl.classList.toggle(state, on);
  }

  /** Data cell `<td>` at a position. */
  function dataCellAt({ row, col }) {
    // +1: leading row-move cell
    const td = tbodyEl.querySelectorAll("tr[data-row-id]")[row]?.children[col + 1];
    return td instanceof HTMLElement ? td : null;
  }

  /** Focusable control of a data cell. */
  function dataControlAt(pos) {
    const control = dataCellAt(pos)?.querySelector("[data-tabular-input-cell]");
    return control instanceof HTMLElement ? control : null;
  }

  /**
   * Position of the data cell containing an element.
   * @param {EventTarget | null} target
   * @returns {CellPos | null}
   */
  function cellPosOf(target) {
    const td = target instanceof Element ? target.closest("td") : null;
    const control = td?.querySelector("[data-tabular-input-cell]");
    if (!(control instanceof HTMLElement) || !tbodyEl.contains(td)) return null;
    const row = rows.findIndex(({ id }) => id === control.dataset.rowId);
    const col = columns.findIndex(({ id }) => id === control.dataset.columnId);
    return row < 0 || col < 0 ? null : { row, col };
  }

  /** Normalised bounds of the selected range. */
  function rangeBounds() {
    if (!cellRange) return null;
    const { anchor, head } = cellRange;
    return {
      top: Math.min(anchor.row, head.row),
      bottom: Math.max(anchor.row, head.row),
      left: Math.min(anchor.col, head.col),
      right: Math.max(anchor.col, head.col),
    };
  }

  function drawCellRange() {
    const bounds = rangeBounds();
    for (const td of tbodyEl.querySelectorAll(".is-range-selected")) {
      td.classList.remove("is-range-selected");
    }
    rangeFrameEl.classList.toggle("is-visible", Boolean(bounds));
    rootEl.classList.toggle("tabular-input--has-range", Boolean(bounds));
    if (!bounds) return;
    for (let row = bounds.top; row <= bounds.bottom; row += 1) {
      for (let col = bounds.left; col <= bounds.right; col += 1) {
        dataCellAt({ row, col })?.classList.add("is-range-selected");
      }
    }
    const first = dataCellAt({ row: bounds.top, col: bounds.left });
    const last = dataCellAt({ row: bounds.bottom, col: bounds.right });
    if (!first || !last) return;
    const { left, top } = first.getBoundingClientRect();
    const { right, bottom } = last.getBoundingClientRect();
    placeFrame(rangeFrameEl, { left, top, right, bottom });
  }

  function syncCopyButtonHint() {
    copyBtn.setAttribute("aria-label", cellRange ? "Copy selected cells" : "Copy table");
    copyBtn.dataset.tooltip = cellRange
      ? "Copy selected cells"
      : "Copy in tabular format";
  }

  /** TSV of the selected range (no header row). */
  function rangeClipboardText() {
    const bounds = rangeBounds();
    if (!bounds) return "";
    return formatClipboardTable(
      columns.slice(bounds.left, bounds.right + 1),
      rows.slice(bounds.top, bounds.bottom + 1),
      { includeHeader: false }
    );
  }

  function announceCellRange() {
    const bounds = rangeBounds();
    if (!bounds) return;
    const rowCount = bounds.bottom - bounds.top + 1;
    const colCount = bounds.right - bounds.left + 1;
    announce(`${rowCount} by ${colCount} cells selected`);
  }

  function clearCellRange() {
    cancelRangeDrag();
    if (!cellRange) return;
    cellRange = null;
    removeRangeListeners();
    drawCellRange();
    syncCopyButtonHint();
  }

  /**
   * @param {CellPos} anchor
   * @param {CellPos} head
   */
  function setCellRange(anchor, head) {
    const isNew = !cellRange;
    cellRange = { anchor, head };
    if (isNew) {
      closeTooltip();
      addRangeListeners();
      syncCopyButtonHint();
    }
    drawCellRange();
  }

  function addRangeListeners() {
    /** @param {ClipboardEvent} event */
    function onCopy(event) {
      if (!cellRange || !event.clipboardData) return;
      event.clipboardData.setData("text/plain", rangeClipboardText());
      event.preventDefault();
      announce("Selected cells copied");
    }
    /** Presses inside the grid are handled by `onRangePointerDown`. */
    function onOutsidePointerDown(event) {
      if (!rootEl.contains(event.target)) clearCellRange();
    }
    // On `document`: with a toggle focused, `copy` may target the body.
    document.addEventListener("copy", onCopy);
    document.addEventListener("pointerdown", onOutsidePointerDown, true);
    const removeEscape = onDocumentEscape(
      () => {
        if (!cellRange) return false;
        clearCellRange();
        return true;
      },
      { priority: 120 }
    );
    removeRangeListeners = () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("pointerdown", onOutsidePointerDown, true);
      removeEscape();
      removeRangeListeners = () => {};
    };
  }

  /**
   * Start (or with Shift, extend) a cell range. Dragging within one cell stays
   * native text selection; crossing into another cell selects cells.
   * @param {PointerEvent} event
   */
  function onRangePointerDown(event) {
    suppressRangeClick = false;
    if (isDisabled || !event.isPrimary || event.button !== 0) return;
    // Copy acts on the range, so pressing it must not clear it.
    if (event.target instanceof Node && copyBtn.contains(event.target)) return;
    const pressed = cellPosOf(event.target);
    const extendFrom = event.shiftKey
      ? (cellRange?.anchor ?? cellPosOf(document.activeElement))
      : null;
    if (!pressed || !extendFrom) clearCellRange();
    // Touch drags scroll the page.
    if (!pressed || event.pointerType === "touch") return;

    cancelRangeDrag();
    const anchor = extendFrom ?? pressed;
    const { pointerId } = event;
    let pointerX = event.clientX;
    let pointerY = event.clientY;
    let selecting = false;
    let scrollFrame = 0;

    function update() {
      const colSpans = columns.map((_, col) => {
        const rect = dataCellAt({ row: 0, col })?.getBoundingClientRect();
        return { start: rect?.left ?? 0, end: rect?.right ?? 0 };
      });
      const rowSpans = [...tbodyEl.querySelectorAll("tr[data-row-id]")].map((tr) => {
        const rect = tr.getBoundingClientRect();
        return { start: rect.top, end: rect.bottom };
      });
      const head = {
        row: spanIndexAt(rowSpans, pointerY),
        col: spanIndexAt(colSpans, pointerX),
      };
      if (!selecting) {
        if (head.row === anchor.row && head.col === anchor.col) {
          if (cellRange) clearCellRange(); // Shift+click back on the start
          return;
        }
        begin();
      }
      const current = cellRange?.head;
      if (current?.row === head.row && current?.col === head.col) return;
      setCellRange(anchor, head);
    }

    function autoScroll() {
      const rect = wrapEl.getBoundingClientRect();
      const stepX = edgeScrollStep(pointerX, rect.left, rect.right);
      const stepY = edgeScrollStep(pointerY, 0, window.innerHeight);
      if (stepX) wrapEl.scrollLeft += stepX;
      if (stepY) window.scrollBy({ top: stepY, behavior: "instant" });
      if (stepX || stepY) update();
      scrollFrame = requestAnimationFrame(autoScroll);
    }

    function begin() {
      selecting = true;
      rootEl.classList.add("tabular-input--selecting");
      // Toggles do not take focus on press everywhere.
      dataControlAt(anchor)?.focus({ preventScroll: true });
      scrollFrame = requestAnimationFrame(autoScroll);
    }

    function end() {
      cancelAnimationFrame(scrollFrame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      rootEl.removeEventListener("dragstart", onDragStart);
      rootEl.classList.remove("tabular-input--selecting");
      cancelRangeDrag = () => {};
    }

    /** @param {PointerEvent} moveEvent */
    function onMove(moveEvent) {
      if (moveEvent.pointerId !== pointerId) return;
      pointerX = moveEvent.clientX;
      pointerY = moveEvent.clientY;
      update();
    }

    /** @param {PointerEvent} upEvent */
    function onUp(upEvent) {
      if (upEvent.pointerId !== pointerId) return;
      const selected = selecting;
      end();
      if (!selected) return;
      // The click ending a selection must not flip a toggle.
      suppressRangeClick = true;
      const control = dataControlAt(anchor);
      if (
        control instanceof HTMLInputElement ||
        control instanceof HTMLTextAreaElement
      ) {
        // Drop the text selection the drag made in the first cell.
        control.setSelectionRange(control.value.length, control.value.length);
      }
      const { head } = cellRange ?? {};
      if (head?.row === anchor.row && head?.col === anchor.col) clearCellRange();
      else announceCellRange();
    }

    /** @param {PointerEvent} cancelEvent */
    function onCancel(cancelEvent) {
      if (cancelEvent.pointerId === pointerId) end();
    }

    /** Already selected text would start a native text drag instead. */
    function onDragStart(dragEvent) {
      dragEvent.preventDefault();
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    rootEl.addEventListener("dragstart", onDragStart);
    cancelRangeDrag = end;
    if (extendFrom) update();
  }

  /** Shift+press extends the range; keep focus and text selection as they are. */
  function onRangeMouseDown(event) {
    if (event.shiftKey && cellRange && cellPosOf(event.target)) {
      event.preventDefault();
    }
  }

  /** @param {MouseEvent} event */
  function onRangeClick(event) {
    if (!suppressRangeClick || event.detail === 0) return;
    suppressRangeClick = false;
    event.preventDefault();
    event.stopPropagation();
  }

  /**
   * Extend the range with Shift+arrows. In a text field, Shift+arrows keep
   * selecting text until they reach its edge.
   * @param {KeyboardEvent} event
   * @returns {boolean} Whether the key was used
   */
  function extendRangeByKey(event) {
    const active = document.activeElement;
    const from = cellRange?.head ?? cellPosOf(active);
    if (!from) return false;
    if (
      !cellRange &&
      (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement)
    ) {
      const start = active.selectionStart ?? 0;
      const end = active.selectionEnd ?? 0;
      const caret = active.selectionDirection === "backward" ? start : end;
      const { value } = active;
      if (
        (event.key === "ArrowLeft" && caret > 0) ||
        (event.key === "ArrowRight" && caret < value.length) ||
        (event.key === "ArrowUp" && value.slice(0, caret).includes("\n")) ||
        (event.key === "ArrowDown" && value.slice(caret).includes("\n"))
      ) {
        return false;
      }
    }
    const anchor = cellRange?.anchor ?? from;
    const clamp = (value, count) => Math.max(0, Math.min(value, count - 1));
    const stepX = { ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0;
    const stepY = { ArrowUp: -1, ArrowDown: 1 }[event.key] ?? 0;
    const head = {
      row: clamp(from.row + stepY, rows.length),
      col: clamp(from.col + stepX, columns.length),
    };
    event.preventDefault();
    if (head.row === anchor.row && head.col === anchor.col) {
      clearCellRange();
      return true;
    }
    setCellRange(anchor, head);
    dataCellAt(head)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    announceCellRange();
    return true;
  }

  /**
   * Hold / drag-to-reorder on a press target. A press that never moves stays a
   * normal click; the click that ends a drag is swallowed.
   * @param {HTMLElement} pressEl
   * @param {object} options
   * @param {"x" | "y"} options.axis `x` moves columns, `y` moves rows
   * @param {() => {
   *   fromIndex: number,
   *   items: HTMLElement[],
   *   setLifted: (on: boolean) => void,
   * } | null} options.getDrag
   *   Siblings to measure and the picked-up look; `null` ignores the press
   * @param {(toIndex: number) => void} options.onDrop
   */
  function bindReorderDrag(pressEl, { axis, getDrag, onDrop }) {
    const isColumn = axis === "x";
    let suppressClick = false;

    pressEl.addEventListener(
      "click",
      (event) => {
        // `detail` is 0 for keyboard clicks, which never end a drag.
        if (suppressClick && event.detail !== 0) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        suppressClick = false;
      },
      true
    );

    pressEl.addEventListener("pointerdown", (event) => {
      suppressClick = false;
      if (!event.isPrimary || event.button !== 0 || isDisabled) return;
      const drag = getDrag();
      if (!drag) return;
      cancelReorderDrag();
      if (drag.items.length < 2 || drag.fromIndex < 0) return;

      const { fromIndex, items, setLifted } = drag;
      const { pointerId, clientX: startX, clientY: startY } = event;
      const isTouch = event.pointerType === "touch";
      let pointerPos = isColumn ? startX : startY;
      let held = false;
      let dragging = false;
      let toIndex = fromIndex;
      let scrollFrame = 0;
      /** @type {HTMLElement | null} */
      let indicatorEl = null;

      function updateDropTarget() {
        const rects = items.map((el) => el.getBoundingClientRect());
        const spans = rects.map((rect) =>
          isColumn
            ? { start: rect.left, end: rect.right }
            : { start: rect.top, end: rect.bottom }
        );
        toIndex = reorderDropIndex(spans, fromIndex, pointerPos);
        if (!indicatorEl) return;
        setHidden(indicatorEl, toIndex === fromIndex);
        const edge =
          toIndex > fromIndex ? spans[toIndex].end : spans[toIndex].start;
        const origin = wrapContentOrigin();
        if (isColumn) {
          indicatorEl.style.left = `${edge - origin.x}px`;
          indicatorEl.style.height = `${columnBottom() - origin.y}px`;
        } else {
          indicatorEl.style.top = `${edge - origin.y}px`;
          // Same side inset as the row frame.
          indicatorEl.style.width = `calc(${rects[fromIndex].width}px - var(--tabular-input-cell-gap))`;
        }
      }

      /** Columns scroll the table wrap; rows scroll the page. */
      function autoScroll() {
        const rect = wrapEl.getBoundingClientRect();
        const min = isColumn ? rect.left : 0;
        const max = isColumn ? rect.right : window.innerHeight;
        const step = edgeScrollStep(pointerPos, min, max);
        if (step) {
          if (isColumn) wrapEl.scrollLeft += step;
          else window.scrollBy({ top: step, behavior: "instant" });
          updateDropTarget();
        }
        scrollFrame = requestAnimationFrame(autoScroll);
      }

      function hold() {
        held = true;
        closeTooltip();
        for (const menu of typeMenus) menu.closeMenu({ restoreFocus: false });
        setLifted(true);
      }

      function startDrag() {
        // Commit a rename / number draft elsewhere in the grid first.
        const active = document.activeElement;
        if (active instanceof HTMLElement && rootEl.contains(active)) active.blur();
        if (!held) hold();
        dragging = true;
        rootEl.classList.add("tabular-input--reordering");
        indicatorEl = document.createElement("div");
        indicatorEl.className = `tabular-input-drop-indicator tabular-input-drop-indicator--${
          isColumn ? "column" : "row"
        }`;
        wrapEl.append(indicatorEl);
        scrollFrame = requestAnimationFrame(autoScroll);
      }

      function end() {
        clearTimeout(holdTimer);
        cancelAnimationFrame(scrollFrame);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        pressEl.removeEventListener("touchmove", onTouchMove);
        pressEl.removeEventListener("contextmenu", onContextMenu);
        removeEscape();
        setLifted(false);
        indicatorEl?.remove();
        rootEl.classList.remove("tabular-input--reordering");
        cancelReorderDrag = () => {};
      }

      /** @param {PointerEvent} moveEvent */
      function onMove(moveEvent) {
        if (moveEvent.pointerId !== pointerId) return;
        pointerPos = isColumn ? moveEvent.clientX : moveEvent.clientY;
        if (!dragging) {
          const travel = Math.hypot(
            moveEvent.clientX - startX,
            moveEvent.clientY - startY
          );
          if (travel < REORDER_THRESHOLD) return;
          if (isTouch && !held) {
            end(); // moving before the hold is a scroll
            return;
          }
          startDrag();
        }
        updateDropTarget();
      }

      /** @param {PointerEvent} upEvent */
      function onUp(upEvent) {
        if (upEvent.pointerId !== pointerId) return;
        const moved = dragging;
        const target = toIndex;
        end();
        if (!moved) return; // plain (or slow) click
        suppressClick = true;
        onDrop(target);
      }

      /** @param {PointerEvent} cancelEvent */
      function onCancel(cancelEvent) {
        if (cancelEvent.pointerId === pointerId) end();
      }

      /** Keep the page from scrolling once the item is picked up. */
      function onTouchMove(touchEvent) {
        if (held && touchEvent.cancelable) touchEvent.preventDefault();
      }

      /** Long-press would otherwise open the browser menu on touch. */
      function onContextMenu(menuEvent) {
        if (isTouch || dragging) menuEvent.preventDefault();
      }

      const holdTimer = setTimeout(hold, REORDER_HOLD_MS);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      pressEl.addEventListener("touchmove", onTouchMove, { passive: false });
      pressEl.addEventListener("contextmenu", onContextMenu);
      const removeEscape = onDocumentEscape(
        () => {
          if (!held) return false;
          suppressClick = true;
          end();
          return true;
        },
        { priority: 120 }
      );
      cancelReorderDrag = end;
    });
  }

  /**
   * Click-to-rename and hold / drag-to-move on a header label. The press does
   * not focus the field, so a drag never opens the rename state.
   * @param {HTMLInputElement} labelInput
   * @param {Column} column
   */
  function bindColumnLabel(labelInput, column) {
    bindReorderDrag(labelInput, {
      axis: "x",
      getDrag() {
        // While renaming, the pointer places the caret and selects text.
        if (document.activeElement === labelInput) return null;
        const fromIndex = columns.indexOf(column);
        const items = /** @type {HTMLElement[]} */ ([
          ...theadEl.querySelectorAll(".tabular-input-col-header"),
        ]);
        return {
          fromIndex,
          items,
          setLifted: (on) => setColumnFrame(items[fromIndex], "is-lifted", on),
        };
      },
      onDrop: (toIndex) =>
        moveColumn(column.id, { toIndex, source: "move-column" }),
    });

    labelInput.addEventListener("mousedown", (event) => {
      if (event.button === 0 && document.activeElement !== labelInput) {
        event.preventDefault();
      }
    });

    labelInput.addEventListener("click", () => {
      if (document.activeElement === labelInput) return;
      labelInput.focus();
      labelInput.select();
    });
  }

  function createHeaderCell(column) {
    const th = document.createElement("th");
    th.scope = "col";
    th.className = "tabular-input-col-header";
    th.dataset.columnId = column.id;
    th.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "touch") return;
      hoveredHeaderEl = th;
      // An open menu keeps the (single) frame on its own column.
      if (!menuHeaderEl || menuHeaderEl === th) {
        setColumnFrame(th, "is-hovered", true);
      }
    });
    th.addEventListener("pointerleave", () => {
      if (hoveredHeaderEl === th) hoveredHeaderEl = null;
      setColumnFrame(th, "is-hovered", false);
    });

    const labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.className = "tabular-input-col-label";
    labelInput.value = column.label;
    labelInput.disabled = isDisabled;
    labelInput.size = 1;
    labelInput.setAttribute("aria-label", "Column name");
    labelInput.dataset.tabularInputRename = "";
    labelInput.dataset.columnId = column.id;
    if (!isDisabled) {
      labelInput.dataset.tooltip = COLUMN_LABEL_TOOLTIP;
    }

    bindColumnLabel(labelInput, column);

    const field = document.createElement("div");
    field.className = "tabular-input-col-field";

    labelInput.addEventListener("focus", () => {
      field.classList.add("is-editing");
      delete labelInput.dataset.tooltip;
      closeTooltip();
      renameDrafts.set(column.id, column.label);
    });

    labelInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        const previous = renameDrafts.get(column.id) ?? column.label;
        labelInput.value = previous;
        labelInput.blur();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        labelInput.blur();
      }
    });

    labelInput.addEventListener("blur", () => {
      field.classList.remove("is-editing");
      if (!isDisabled) {
        labelInput.dataset.tooltip = COLUMN_LABEL_TOOLTIP;
      }
      if (isDisabled) return;
      const previous = renameDrafts.get(column.id) ?? column.label;
      const next = labelInput.value.trim() || previous;
      labelInput.value = next;
      renameDrafts.delete(column.id);
      if (next === column.label) return;
      column.label = next;
      emit("rename");
      announce(`Column renamed to ${next}`);
      tbodyEl
        .querySelectorAll(`[data-column-id="${CSS.escape(column.id)}"]`)
        .forEach((el, index) => {
          if (el instanceof HTMLElement) {
            el.setAttribute("aria-label", `${column.label}, row ${index + 1}`);
          }
        });
      const typeTriggerEl = th.querySelector(".tabular-input-type-trigger");
      if (typeTriggerEl) {
        typeTriggerEl.setAttribute("aria-label", `Options for ${column.label}`);
        typeTriggerEl.dataset.tooltip = typeTooltip(column);
      }
      const removeBtn = th.querySelector("[data-tabular-input-remove-column]");
      if (removeBtn) {
        removeBtn.setAttribute("aria-label", `Delete column ${column.label}`);
      }
    });

    const menuId = `tabular-input-col-menu-${column.id}`;

    const typeTrigger = document.createElement("button");
    typeTrigger.type = "button";
    typeTrigger.className = "tabular-input-type-trigger dropdown-trigger";
    typeTrigger.disabled = isDisabled;
    typeTrigger.setAttribute("aria-label", `Options for ${column.label}`);
    typeTrigger.dataset.tooltip = typeTooltip(column);
    typeTrigger.setAttribute("aria-haspopup", "menu");
    typeTrigger.setAttribute("aria-expanded", "false");
    typeTrigger.setAttribute("aria-controls", menuId);
    typeTrigger.dataset.columnId = column.id;
    typeTrigger.append(
      createIcon(typeIconId(column.resolvedType), {
        className: "tabular-input-type-current-icon",
      }),
      createIcon("chevron-down", { className: "tabular-input-type-icon" })
    );

    const typeMenu = document.createElement("ul");
    typeMenu.id = menuId;
    typeMenu.className = "dropdown-menu tabular-input-type-menu hidden";
    typeMenu.setAttribute("role", "menu");
    setHidden(typeMenu, true);

    const typeGroupLi = document.createElement("li");
    typeGroupLi.setAttribute("role", "presentation");
    const typeGroup = document.createElement("div");
    typeGroup.className = "dropdown-menu-group";
    typeGroup.textContent = "Type";
    typeGroupLi.append(typeGroup);
    typeMenu.append(typeGroupLi);

    for (const [value, text] of TYPE_OPTIONS) {
      const li = document.createElement("li");
      li.setAttribute("role", "none");
      const item = document.createElement("button");
      item.type = "button";
      item.className = "dropdown-menu-item tabular-input-type-item";
      item.setAttribute("role", "menuitem");
      item.dataset.value = value;
      item.append(
        createIcon(typeIconId(value), {
          className: "tabular-input-type-item-icon",
        })
      );
      const label = document.createElement("span");
      label.className = "tabular-input-type-item-label";
      label.textContent = text;
      item.append(label);
      if (value === column.type) item.classList.add("is-selected");
      li.append(item);
      typeMenu.append(li);
    }

    const columnGroupLi = document.createElement("li");
    columnGroupLi.setAttribute("role", "presentation");
    const columnGroup = document.createElement("div");
    columnGroup.className = "dropdown-menu-group";
    columnGroup.textContent = "Column";
    columnGroupLi.append(columnGroup);
    typeMenu.append(columnGroupLi);

    const columnIndex = columns.indexOf(column);
    for (const [value, text, iconId] of [
      // Two-column grid: left / right actions sit side by side.
      ["add-column-before", "Add left", "plus"],
      ["add-column-after", "Add right", "plus"],
      ["move-column-left", "Move left", "chevron-left"],
      ["move-column-right", "Move right", "chevron-right"],
      ["remove-column", "Remove", "remove"],
    ]) {
      const li = document.createElement("li");
      li.setAttribute("role", "none");
      const item = document.createElement("button");
      item.type = "button";
      item.className = "dropdown-menu-item tabular-input-type-item";
      item.setAttribute("role", "menuitem");
      item.dataset.value = value;
      if (value === "remove-column") {
        item.classList.add("tabular-input-remove-column");
        item.dataset.tabularInputRemoveColumn = "";
        item.setAttribute("aria-label", `Delete column ${column.label}`);
      }
      item.disabled =
        (value === "move-column-left" && columnIndex === 0) ||
        (value === "move-column-right" && columnIndex === columns.length - 1);
      item.append(
        createIcon(iconId, { className: "tabular-input-type-item-icon" })
      );
      const label = document.createElement("span");
      label.className = "tabular-input-type-item-label";
      label.textContent = text;
      item.append(label);
      li.append(item);
      typeMenu.append(li);
    }

    const typeSlot = document.createElement("div");
    typeSlot.className = "tabular-input-type-slot dropdown";
    typeSlot.append(typeTrigger, typeMenu);

    const typeMenuApi = initPopupMenu({
      containerEl: typeSlot,
      menuEl: typeMenu,
      toggleEl: typeTrigger,
      itemSelector: ".dropdown-menu-item",
      fixed: true,
      fixedAlign: "end",
      gridMin: 0,
      gridCols: 2,
      onOpenChange(open) {
        menuHeaderEl = open ? th : null;
        setColumnFrame(th, "is-menu-open", open);
        // The pointer may have moved to another header in the meantime.
        if (!open && hoveredHeaderEl) {
          setColumnFrame(hoveredHeaderEl, "is-hovered", true);
        }
      },
      onSelect: ({ value }) => {
        if (isDisabled) return;
        if (value === "remove-column") {
          removeColumn(column.id, { source: "remove-column" });
          return;
        }
        if (value === "move-column-left" || value === "move-column-right") {
          moveColumn(column.id, {
            delta: value === "move-column-left" ? -1 : 1,
            source: "move-column",
          });
          // The header was rebuilt; keep focus so the move can be repeated.
          theadEl
            .querySelector(
              `.tabular-input-type-trigger[data-column-id="${CSS.escape(column.id)}"]`
            )
            ?.focus();
          return;
        }
        if (value === "add-column-before" || value === "add-column-after") {
          const at = columns.findIndex((col) => col.id === column.id);
          if (at < 0) return;
          addColumn(
            {},
            {
              index: value === "add-column-before" ? at : at + 1,
              source: "add-column",
            }
          );
          return;
        }
        const nextType = parseColumnType(value);
        if (nextType === column.type) return;
        applyColumnType(column, nextType);
        render();
        emit("type-change");
        announce(`Column ${column.label} type set to ${nextType}`);
      },
    });
    if (typeMenuApi) {
      typeMenus.push(typeMenuApi);
      // Close sibling column menus before this one toggles (only one open at a time).
      typeTrigger.addEventListener(
        "click",
        () => {
          closeSizePopover();
          for (const menu of typeMenus) {
            if (menu !== typeMenuApi) menu.closeMenu();
          }
        },
        true
      );
    }

    field.append(labelInput, typeSlot);
    th.append(field);
    return th;
  }

  function createRowActionsHeader() {
    const actionsTh = document.createElement("th");
    actionsTh.scope = "col";
    actionsTh.className = "tabular-input-row-move-col";
    actionsTh.append(resetSlot);
    return actionsTh;
  }

  function createTrailingHeader() {
    const th = document.createElement("th");
    th.scope = "col";
    th.className = "tabular-input-trailing-col";
    th.append(addColBtn);
    return th;
  }

  function createRowMoveCell(row, rowIndex) {
    const td = document.createElement("td");
    td.className = "tabular-input-row-move-col";
    bindReorderDrag(td, {
      axis: "y",
      getDrag() {
        const items = /** @type {HTMLElement[]} */ ([
          ...tbodyEl.querySelectorAll("tr[data-row-id]"),
        ]);
        const fromIndex = rows.indexOf(row);
        return {
          fromIndex,
          items,
          setLifted: (on) => items[fromIndex].classList.toggle("is-lifted", on),
        };
      },
      onDrop: (toIndex) => moveRow(row.id, { toIndex, source: "move-row" }),
    });

    const split = document.createElement("div");
    split.className = "tabular-input-split tabular-input-row-move";
    split.setAttribute("role", "group");
    split.setAttribute("aria-label", `Move row ${rowIndex + 1}`);
    if (!isDisabled && rows.length > 1) split.dataset.tooltip = ROW_MOVE_TOOLTIP;

    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.className = "tabular-input-split-btn tabular-input-row-move-btn";
    upBtn.tabIndex = -1;
    upBtn.dataset.tabularInputChrome = "move-row";
    upBtn.setAttribute("aria-label", `Move row ${rowIndex + 1} up`);
    upBtn.disabled = isDisabled || rowIndex === 0;
    upBtn.append(
      createIcon("chevron-up", { className: "tabular-input-split-icon" })
    );
    upBtn.addEventListener("click", () => {
      moveRow(row.id, { delta: -1, source: "move-row" });
    });

    const downBtn = document.createElement("button");
    downBtn.type = "button";
    downBtn.className = "tabular-input-split-btn tabular-input-row-move-btn";
    downBtn.tabIndex = -1;
    downBtn.dataset.tabularInputChrome = "move-row";
    downBtn.setAttribute("aria-label", `Move row ${rowIndex + 1} down`);
    downBtn.disabled = isDisabled || rowIndex >= rows.length - 1;
    downBtn.append(
      createIcon("chevron-down", { className: "tabular-input-split-icon" })
    );
    downBtn.addEventListener("click", () => {
      moveRow(row.id, { delta: 1, source: "move-row" });
    });

    split.append(upBtn, downBtn);
    td.append(split);
    return td;
  }

  function createRowEditCell(row, rowIndex) {
    const td = document.createElement("td");
    td.className = "tabular-input-trailing-col";

    const split = document.createElement("div");
    split.className = "tabular-input-split";
    split.setAttribute("role", "group");
    split.setAttribute("aria-label", `Edit row ${rowIndex + 1}`);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "tabular-input-split-btn tabular-input-remove-row";
    removeBtn.disabled = isDisabled;
    removeBtn.setAttribute("aria-label", `Delete row ${rowIndex + 1}`);
    removeBtn.dataset.tooltip = "Remove row";
    removeBtn.append(
      createIcon("remove", { className: "tabular-input-split-icon" })
    );
    removeBtn.addEventListener("click", () => {
      removeRow(row.id, { source: "remove-row" });
    });

    const insertBtn = document.createElement("button");
    insertBtn.type = "button";
    insertBtn.className = "tabular-input-split-btn tabular-input-insert-row";
    insertBtn.tabIndex = -1;
    insertBtn.dataset.tabularInputChrome = "insert-row";
    insertBtn.disabled = isDisabled;
    insertBtn.setAttribute("aria-label", `Add row below row ${rowIndex + 1}`);
    insertBtn.dataset.tooltip = "Add row below";
    insertBtn.append(
      createIcon("plus", { className: "tabular-input-split-icon" })
    );
    insertBtn.addEventListener("click", () => {
      addRow({ index: rows.indexOf(row) + 1 });
    });

    split.append(removeBtn, insertBtn);
    td.append(split);
    return td;
  }

  function createTrailingSpacerCell() {
    const td = document.createElement("td");
    td.className = "tabular-input-trailing-col";
    return td;
  }

  function createAddRowFooter() {
    const tr = document.createElement("tr");
    tr.className = "tabular-input-add-row-tr";

    const lead = document.createElement("td");
    lead.className = "tabular-input-row-move-col";
    lead.append(addRowBtn);

    const cell = document.createElement("td");
    cell.className = "tabular-input-add-row-cell";
    cell.colSpan = Math.max(columns.length, 1);
    cell.append(footerActions);

    tr.append(lead, cell, createTrailingSpacerCell());
    return tr;
  }

  function createHeaderGapRow() {
    const tr = document.createElement("tr");
    tr.className = "tabular-input-header-gap";
    tr.setAttribute("aria-hidden", "true");

    const td = document.createElement("td");
    td.colSpan = Math.max(columns.length, 1) + 2;
    tr.append(td);
    return tr;
  }

  function render() {
    cancelReorderDrag();
    clearCellRange();
    menuHeaderEl = null;
    hoveredHeaderEl = null;
    columnFrameEl.classList.remove("is-hovered", "is-menu-open", "is-lifted");
    closeTooltip();
    for (const menu of typeMenus) menu.destroy();
    typeMenus = [];
    clearTypeSyncTimers();
    shownTypes.clear();
    for (const column of columns) {
      resolveColumn(column);
      shownTypes.set(column.id, column.resolvedType);
    }
    syncDisabled();
    theadEl.replaceChildren();
    isRebuilding = true;
    tbodyEl.replaceChildren();
    isRebuilding = false;

    const headerRow = document.createElement("tr");
    headerRow.append(createRowActionsHeader());
    for (const column of columns) {
      headerRow.append(createHeaderCell(column));
    }
    headerRow.append(createTrailingHeader());
    theadEl.append(headerRow);

    tbodyEl.append(createHeaderGapRow());

    rows.forEach((row, rowIndex) => {
      const tr = document.createElement("tr");
      tr.dataset.rowId = row.id;
      tr.append(createRowMoveCell(row, rowIndex));

      for (const column of columns) {
        const td = document.createElement("td");
        syncCellTypeClasses(td, column.resolvedType);
        td.append(createCellControl(column, row, rowIndex));
        tr.append(td);
      }

      tr.append(createRowEditCell(row, rowIndex));
      tbodyEl.append(tr);
    });

    tbodyEl.append(createAddRowFooter());
    if (!SUPPORTS_FIELD_SIZING) {
      for (const cell of tbodyEl.querySelectorAll("textarea.tabular-input-cell")) {
        autosizeTextCell(/** @type {HTMLTextAreaElement} */ (cell));
      }
    }
    scheduleBreakoutSync();
  }

  /**
   * Focus the rename field for a column (selects label text for quick edit).
   * @param {string} columnId
   */
  function focusColumnRename(columnId) {
    const input = theadEl.querySelector(
      `.tabular-input-col-label[data-column-id="${CSS.escape(columnId)}"]`
    );
    if (!(input instanceof HTMLInputElement)) return;
    input.focus();
    input.select();
    input.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /**
   * Focus the first body cell of a row.
   * @param {string} rowId
   */
  function focusRowFirstCell(rowId) {
    const firstCol = columns[0];
    if (!firstCol) return;
    const cell = tbodyEl.querySelector(
      `[data-tabular-input-cell][data-row-id="${CSS.escape(rowId)}"][data-column-id="${CSS.escape(firstCol.id)}"]`
    );
    if (!(cell instanceof HTMLElement)) return;
    cell.focus();
    cell.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /**
   * Focus the delete-row button for a row by index.
   * @param {number} rowIndex
   */
  function focusRowDelete(rowIndex) {
    if (rowIndex < 0 || rowIndex >= rows.length) return;
    const row = rows[rowIndex];
    const btn = tbodyEl.querySelector(
      `tr[data-row-id="${CSS.escape(row.id)}"] .tabular-input-remove-row`
    );
    if (!(btn instanceof HTMLElement)) return;
    btn.focus();
    btn.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function addRow({ emitEvent = true, source = "add-row", index } = {}) {
    if (isDisabled) return null;
    const row = createBlankRow();
    const insertAt =
      typeof index === "number" && Number.isInteger(index)
        ? Math.max(0, Math.min(index, rows.length))
        : rows.length;
    rows.splice(insertAt, 0, row);
    render();
    focusRowFirstCell(row.id);
    if (emitEvent) {
      emit(source);
      announce(`Row added at position ${insertAt + 1}`);
    }
    return row.id;
  }

  function removeRow(rowId, { emitEvent = true, source = "remove-row" } = {}) {
    if (isDisabled) return;
    const index = rows.findIndex((row) => row.id === rowId);
    if (index < 0) return;
    rows = rows.filter((row) => row.id !== rowId);
    render();
    // Keep focus on the delete control at this index (next row slid up),
    // or the new last row if the deleted row was last.
    if (rows.length) {
      focusRowDelete(Math.min(index, rows.length - 1));
    }
    if (emitEvent) {
      emit(source);
      announce("Row deleted");
    }
  }

  function moveRow(
    rowId,
    { delta = 0, toIndex, emitEvent = true, source = "move-row" } = {}
  ) {
    if (isDisabled) return;
    const fromIndex = rows.findIndex((row) => row.id === rowId);
    if (fromIndex < 0) return;
    const targetIndex =
      typeof toIndex === "number" ? toIndex : fromIndex + Number(delta);
    if (
      !Number.isInteger(targetIndex) ||
      targetIndex < 0 ||
      targetIndex >= rows.length ||
      targetIndex === fromIndex
    ) {
      return;
    }
    const next = rows.slice();
    const [row] = next.splice(fromIndex, 1);
    next.splice(targetIndex, 0, row);
    rows = next;
    render();
    if (emitEvent) {
      emit(source);
      announce(`Row moved to position ${targetIndex + 1}`);
    }
  }

  function addColumn(
    { label, type } = {},
    { emitEvent = true, source = "add-column", index } = {}
  ) {
    if (isDisabled) return null;
    const column = {
      id: nextId("col"),
      label:
        typeof label === "string" && label.trim()
          ? label.trim()
          : `Column ${columns.length + 1}`,
      type: parseColumnType(type ?? "auto"),
    };
    const insertAt =
      typeof index === "number" && Number.isInteger(index)
        ? Math.max(0, Math.min(index, columns.length))
        : columns.length;
    columns.splice(insertAt, 0, column);
    for (const row of rows) {
      row.cells[column.id] = defaultValueForType(column.type);
    }
    render();
    focusColumnRename(column.id);
    if (emitEvent) {
      emit(source);
      announce(`Column ${column.label} added`);
    }
    return column.id;
  }

  function removeColumn(
    columnId,
    { emitEvent = true, source = "remove-column" } = {}
  ) {
    if (isDisabled) return;
    const column = columns.find((col) => col.id === columnId);
    if (!column) return;
    columns = columns.filter((col) => col.id !== columnId);
    for (const row of rows) {
      delete row.cells[columnId];
      if (row.raw) delete row.raw[columnId];
    }
    render();
    if (emitEvent) {
      emit(source);
      announce(`Column ${column.label} deleted`);
    }
  }

  function moveColumn(
    columnId,
    { delta = 0, toIndex, emitEvent = true, source = "move-column" } = {}
  ) {
    if (isDisabled) return;
    const fromIndex = columns.findIndex((col) => col.id === columnId);
    if (fromIndex < 0) return;
    const targetIndex =
      typeof toIndex === "number" ? toIndex : fromIndex + Number(delta);
    if (
      !Number.isInteger(targetIndex) ||
      targetIndex < 0 ||
      targetIndex >= columns.length ||
      targetIndex === fromIndex
    ) {
      return;
    }
    const next = columns.slice();
    const [column] = next.splice(fromIndex, 1);
    next.splice(targetIndex, 0, column);
    columns = next;
    render();
    if (emitEvent) {
      emit(source);
      announce(`Column ${column.label} moved to position ${targetIndex + 1}`);
    }
  }

  function renameColumn(
    columnId,
    label,
    { emitEvent = true, source = "rename" } = {}
  ) {
    if (isDisabled) return;
    const column = columns.find((col) => col.id === columnId);
    if (!column) return;
    const next =
      typeof label === "string" && label.trim() ? label.trim() : column.label;
    if (next === column.label) return;
    column.label = next;
    render();
    if (emitEvent) emit(source);
  }

  function setColumnType(
    columnId,
    type,
    { emitEvent = true, source = "type-change" } = {}
  ) {
    if (isDisabled) return;
    const column = columns.find((col) => col.id === columnId);
    if (!column) return;
    const nextType = parseColumnType(type);
    if (nextType === column.type) return;
    applyColumnType(column, nextType);
    render();
    if (emitEvent) emit(source);
  }

  function resetToBlank({
    emitEvent = true,
    source = "reset",
    columnCount = SIZE_PICKER_DEFAULT.cols,
    rowCount = SIZE_PICKER_DEFAULT.rows,
  } = {}) {
    if (isDisabled) return;
    const cols = Math.max(
      1,
      Math.floor(Number(columnCount)) || SIZE_PICKER_DEFAULT.cols
    );
    const rowTotal = Math.max(
      1,
      Math.floor(Number(rowCount)) || SIZE_PICKER_DEFAULT.rows
    );
    columns = Array.from({ length: cols }, (_, index) => ({
      id: nextId("col"),
      label: `Column ${index + 1}`,
      type: "auto",
    }));
    rows = Array.from({ length: rowTotal }, () => ({
      id: nextId("row"),
      cells: Object.fromEntries(
        columns.map((col) => [col.id, defaultValueForType(col.type)])
      ),
    }));
    render();
    if (emitEvent) {
      emit(source);
      announce(`Table reset to ${cols} by ${rowTotal}`);
    }
  }

  function onAddRowClick() {
    addRow();
  }

  function onAddColClick() {
    addColumn();
  }

  function onResetClick(event) {
    event.stopPropagation();
    if (isDisabled) return;
    if (sizePopoverOpen) closeSizePopover();
    else openSizePopover();
  }

  /**
   * Resolve paste origin from the focused body cell, else (0, 0).
   * @returns {{ rowIndex: number, columnIndex: number }}
   */
  function resolvePasteOrigin(event) {
    const bounds = rangeBounds();
    if (bounds) return { rowIndex: bounds.top, columnIndex: bounds.left };
    const target =
      event.target instanceof Element
        ? event.target
        : document.activeElement instanceof Element
          ? document.activeElement
          : null;
    const cell = target?.closest?.("[data-tabular-input-cell]");
    if (!cell || !rootEl.contains(cell)) {
      return { rowIndex: 0, columnIndex: 0 };
    }
    const rowId = cell.dataset.rowId;
    const columnId = cell.dataset.columnId;
    const rowIndex = rows.findIndex((row) => row.id === rowId);
    const columnIndex = columns.findIndex((col) => col.id === columnId);
    return {
      rowIndex: rowIndex >= 0 ? rowIndex : 0,
      columnIndex: columnIndex >= 0 ? columnIndex : 0,
    };
  }

  /**
   * Grow the grid and overwrite cells from an origin with a string matrix.
   * @param {string[][]} matrix
   * @param {{ rowIndex: number, columnIndex: number }} origin
   */
  function applyPasteMatrix(matrix, origin) {
    const pasteRows = matrix.length;
    const pasteCols = matrix[0]?.length ?? 0;
    if (!pasteRows || !pasteCols) return;

    const needCols = origin.columnIndex + pasteCols;
    const needRows = origin.rowIndex + pasteRows;

    while (columns.length < needCols) {
      const column = {
        id: nextId("col"),
        label: `Column ${columns.length + 1}`,
        type: /** @type {"auto"} */ ("auto"),
      };
      columns.push(column);
      for (const row of rows) {
        row.cells[column.id] = defaultValueForType("auto");
      }
    }

    while (rows.length < needRows) {
      rows.push(createBlankRow());
    }

    for (let r = 0; r < pasteRows; r += 1) {
      const row = rows[origin.rowIndex + r];
      for (let c = 0; c < pasteCols; c += 1) {
        const column = columns[origin.columnIndex + c];
        writeCell(row, column, matrix[r][c] ?? "");
      }
    }
  }

  /**
   * Replace the entire grid from a clipboard matrix (exact size).
   * @param {string[][]} matrix
   * @param {{ firstRowIsHeader?: boolean }} [options]
   * @returns {boolean}
   */
  function replaceTableFromMatrix(matrix, { firstRowIsHeader = false } = {}) {
    const split = splitClipboardMatrix(matrix, { firstRowIsHeader });
    if (!split) return false;

    const { labels } = split;
    let { data } = split;
    if (!data.length) {
      data = [Array.from({ length: labels.length }, () => "")];
    }

    columns = labels.map((label) => ({
      id: nextId("col"),
      label,
      type: /** @type {"auto"} */ ("auto"),
    }));
    rows = data.map((cells) => ({
      id: nextId("row"),
      cells: Object.fromEntries(
        columns.map((col, index) => [col.id, cells[index] ?? ""])
      ),
    }));
    return true;
  }

  /**
   * Ctrl/Cmd+Shift+V inside the grid: the next paste into a cell inserts the
   * raw clipboard text (native paste) instead of being parsed as a table.
   * @param {KeyboardEvent} event
   */
  function onRawPasteShortcut(event) {
    // Re-evaluated on every keydown so a shortcut that never produced a
    // `paste` event cannot leak into a later Ctrl+V.
    rawPasteArmed =
      event.shiftKey &&
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      String(event.key).toLowerCase() === "v";
  }

  /**
   * @param {EventTarget | null} target
   * @returns {HTMLInputElement | HTMLTextAreaElement | null}
   */
  function pasteTargetCell(target) {
    const cell =
      target instanceof Element ? target.closest("[data-tabular-input-cell]") : null;
    if (!cell || !rootEl.contains(cell)) return null;
    if (cell instanceof HTMLTextAreaElement) return cell;
    if (cell instanceof HTMLInputElement && cell.type === "text") return cell;
    return null;
  }

  function onPaste(event) {
    if (isDisabled) return;
    const rawPaste = rawPasteArmed;
    rawPasteArmed = false;
    const text = event.clipboardData?.getData("text/plain") ?? "";
    const cell = pasteTargetCell(event.target);
    if (rawPaste && cell) return; // native paste keeps the text verbatim

    const matrix = parseClipboardTable(text);
    if (matrix.length === 1 && matrix[0].length === 1) {
      // Single cell: insert the unquoted value (Excel quotes multi-line cells
      // and appends a line break) at the caret; plain text pastes natively.
      const value = matrix[0][0];
      clearCellRange();
      if (!cell || value === text) return;
      event.preventDefault();
      cell.setRangeText(
        value,
        cell.selectionStart ?? cell.value.length,
        cell.selectionEnd ?? cell.value.length,
        "end"
      );
      cell.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }

    event.preventDefault();
    const origin = resolvePasteOrigin(event);
    applyPasteMatrix(matrix, origin);
    render();
    emit("paste");
    announce("Pasted table data");
  }

  function isVisibleFocusable(el) {
    return el instanceof HTMLElement && el.offsetParent !== null && !el.closest(".hidden");
  }

  function getPrimaryFocusables() {
    return getFocusableElements(rootEl).filter(
      (el) => !el.closest("[data-tabular-input-chrome]")
    );
  }

  function getChromeFocusables() {
    const filterChrome = (selector) =>
      [...rootEl.querySelectorAll(selector)].filter(
        (el) =>
          el instanceof HTMLElement &&
          !el.disabled &&
          isVisibleFocusable(el)
      );
    // After data (incl. per-row delete): move-row and insert-row controls.
    return filterChrome(
      '[data-tabular-input-chrome="move-row"], [data-tabular-input-chrome="insert-row"]'
    );
  }

  function getDocumentTabbables() {
    return [...document.querySelectorAll(FOCUSABLE_SELECTOR)].filter((el) =>
      isVisibleFocusable(el)
    );
  }

  function handleTabNavigation(event) {
    if (sizePopoverOpen) return;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !rootEl.contains(active)) return;

    const primary = getPrimaryFocusables();
    const chrome = getChromeFocusables();
    const inChrome = Boolean(active.closest("[data-tabular-input-chrome]"));

    if (!event.shiftKey) {
      if (
        !inChrome &&
        primary.length &&
        active === primary[primary.length - 1] &&
        chrome.length
      ) {
        event.preventDefault();
        chrome[0].focus();
        return;
      }
      if (inChrome) {
        const idx = chrome.indexOf(active);
        if (idx >= 0 && idx < chrome.length - 1) {
          event.preventDefault();
          chrome[idx + 1].focus();
          return;
        }
        if (idx === chrome.length - 1) {
          event.preventDefault();
          const doc = getDocumentTabbables();
          const lastPrimary = primary[primary.length - 1];
          const start = lastPrimary ? doc.indexOf(lastPrimary) : -1;
          const next = doc.find(
            (el, i) => i > start && !rootEl.contains(el)
          );
          next?.focus();
        }
      }
      return;
    }

    if (inChrome) {
      const idx = chrome.indexOf(active);
      if (idx > 0) {
        event.preventDefault();
        chrome[idx - 1].focus();
        return;
      }
      if (idx === 0 && primary.length) {
        event.preventDefault();
        primary[primary.length - 1].focus();
      }
    }
  }

  function getCellGrid() {
    return rows.map((row) =>
      columns.map((col) =>
        rootEl.querySelector(
          `[data-tabular-input-cell][data-row-id="${CSS.escape(row.id)}"][data-column-id="${CSS.escape(col.id)}"]`
        )
      )
    );
  }

  function handleArrowNavigation(event) {
    if (sizePopoverOpen) return;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !rootEl.contains(active)) return;

    const cell = active.matches("[data-tabular-input-cell]")
      ? active
      : active.closest("[data-tabular-input-cell]");
    if (!(cell instanceof HTMLElement)) return;

    // Left/right move the caret until it reaches an edge, then move cells.
    // Up/down in a multi-line text cell move between its lines first.
    if (
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement && active.type === "text")
    ) {
      const start = active.selectionStart;
      const end = active.selectionEnd;
      if (typeof start === "number" && typeof end === "number") {
        const len = active.value.length;
        if (event.key === "ArrowLeft" && (start !== 0 || end !== 0)) return;
        if (event.key === "ArrowRight" && (start !== len || end !== len)) {
          return;
        }
        if (
          event.key === "ArrowUp" &&
          active.value.slice(0, start).includes("\n")
        ) {
          return;
        }
        if (
          event.key === "ArrowDown" &&
          active.value.slice(end).includes("\n")
        ) {
          return;
        }
      }
    }

    const grid = getCellGrid();
    let rowIndex = -1;
    let colIndex = -1;
    for (let r = 0; r < grid.length; r += 1) {
      for (let c = 0; c < grid[r].length; c += 1) {
        if (grid[r][c] === cell) {
          rowIndex = r;
          colIndex = c;
        }
      }
    }
    if (rowIndex < 0) return;

    let nextRow = rowIndex;
    let nextCol = colIndex;
    if (event.key === "ArrowLeft") nextCol -= 1;
    else if (event.key === "ArrowRight") nextCol += 1;
    else if (event.key === "ArrowUp") nextRow -= 1;
    else if (event.key === "ArrowDown") nextRow += 1;
    else return;

    if (
      nextRow < 0 ||
      nextCol < 0 ||
      nextRow >= grid.length ||
      nextCol >= (grid[0]?.length ?? 0)
    ) {
      return;
    }

    const next = grid[nextRow][nextCol];
    if (!(next instanceof HTMLElement)) return;
    event.preventDefault();
    next.focus();
    if (
      (next instanceof HTMLTextAreaElement ||
        (next instanceof HTMLInputElement && next.type !== "checkbox")) &&
      typeof next.setSelectionRange === "function"
    ) {
      // Left → start (so further Left can leave); right/up/down → end.
      // Down into a multi-line cell starts on its first line.
      const toStart =
        event.key === "ArrowLeft" ||
        (event.key === "ArrowDown" && next.value.includes("\n"));
      const pos = toStart ? 0 : next.value.length;
      try {
        next.setSelectionRange(pos, pos);
      } catch {
        /* some input types may not support setSelectionRange */
      }
    }
  }

  function onRootKeydown(event) {
    if (isDisabled) return;
    onRawPasteShortcut(event);
    const isArrow = event.key.startsWith("Arrow");
    if (isArrow && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      extendRangeByKey(event);
      return;
    }
    // Copy / paste shortcuts act on the range; any other key edits or moves on.
    const keepsRange =
      event.ctrlKey ||
      event.metaKey ||
      ["Shift", "Control", "Meta", "Alt", "Escape"].includes(event.key) ||
      (event.target instanceof Node && copyBtn.contains(event.target));
    if (!keepsRange) clearCellRange();
    if (event.key === "Tab") {
      handleTabNavigation(event);
      return;
    }
    if (
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowDown"
    ) {
      handleArrowNavigation(event);
    }
  }

  function onBreakoutClick() {
    if (isDisabled || !isOverflowing) return;
    breakoutEnabled = !breakoutEnabled;
    closeTooltip();
    syncBreakoutLayout();
  }

  function resetCopyButtonLabel() {
    setButtonLabelFlash(copyBtn, "Copy");
    syncCopyButtonHint();
    delete copyBtn.dataset.tooltipTone;
  }

  function resetPasteButtonLabel() {
    setButtonLabelFlash(pasteBtn, "Paste");
    pasteBtn.setAttribute("aria-label", "Paste table");
    pasteBtn.dataset.tooltip = "Replace table from clipboard";
    delete pasteBtn.dataset.tooltipTone;
  }

  function resetPasteHeadersButtonLabel() {
    setButtonLabelFlash(pasteHeadersBtn, "Paste with Headers");
    pasteHeadersBtn.setAttribute("aria-label", "Paste with headers");
    pasteHeadersBtn.dataset.tooltip =
      "Replace table from clipboard; first row becomes column headers";
    delete pasteHeadersBtn.dataset.tooltipTone;
  }

  async function onCopyClick() {
    if (isDisabled) return;
    closeTooltip();
    const isRange = Boolean(cellRange);
    const text = isRange ? rangeClipboardText() : formatClipboardTable(columns, rows);
    const ok = await copyText(text);
    flashButtonLabel(copyBtn, ok, { reset: resetCopyButtonLabel });
    if (ok) announce(isRange ? "Selected cells copied" : "Table copied");
  }

  /**
   * @param {{ firstRowIsHeader: boolean, button: HTMLButtonElement, reset: () => void, announceOk: string }} opts
   */
  async function onPasteReplaceClick(opts) {
    if (isDisabled) return;

    // Second click while armed cancels.
    if (pasteCaptureSession?.button === opts.button) {
      endPasteCapture();
      announce("Paste cancelled");
      return;
    }

    // Starts the read synchronously, while the click's user activation is fresh.
    const text = await waitForClipboardText(opts.button, opts.reset);
    if (text === null) return;

    const matrix = parseClipboardTable(text);
    const ok = replaceTableFromMatrix(matrix, {
      firstRowIsHeader: opts.firstRowIsHeader,
    });
    if (ok) {
      render();
      emit("paste");
      announce(opts.announceOk);
    }
    flashButtonLabel(opts.button, ok, {
      success: "Pasted",
      reset: opts.reset,
    });
  }

  /**
   * End an armed paste session (cancels the pending read / Ctrl+V capture).
   */
  function endPasteCapture() {
    const session = pasteCaptureSession;
    if (!session) return;
    pasteCaptureSession = null;
    session.paste.cancel();
    session.reset();
  }

  /**
   * Read the clipboard for a footer Paste button via {@link pasteFromClipboard}.
   * Where the browser shows its own Paste menu, that menu still works and
   * Ctrl+V is accepted too; when the read is blocked, prompt for Ctrl+V.
   * @param {HTMLButtonElement} button
   * @param {() => void} reset
   * @returns {Promise<string | null>}
   */
  function waitForClipboardText(button, reset) {
    endPasteCapture();

    const paste = pasteFromClipboard({
      timeoutMs: 15000,
      onShortcutHint(reason) {
        if (pasteCaptureSession?.paste !== paste) return;
        setButtonLabelFlash(button, "Ctrl+V");
        if (reason === "menu") {
          button.setAttribute("aria-label", "Choose Paste or press Control V");
          button.dataset.tooltip = "Click Paste or press Ctrl+V";
          delete button.dataset.tooltipTone;
          announce("Choose Paste or press Control V");
        } else {
          button.setAttribute("aria-label", "Press Control V to paste");
          button.dataset.tooltip = "Press Ctrl+V to paste";
          button.dataset.tooltipTone = "error";
          announce("Press Control V to paste");
        }
      },
    });
    pasteCaptureSession = { button, reset, paste };
    closeTooltip();

    return paste.promise.then((text) => {
      if (pasteCaptureSession?.paste === paste) {
        pasteCaptureSession = null;
        reset();
      }
      return text;
    });
  }

  function onPasteClick() {
    return onPasteReplaceClick({
      firstRowIsHeader: false,
      button: pasteBtn,
      reset: resetPasteButtonLabel,
      announceOk: "Table replaced from clipboard",
    });
  }

  function onPasteHeadersClick() {
    return onPasteReplaceClick({
      firstRowIsHeader: true,
      button: pasteHeadersBtn,
      reset: resetPasteHeadersButtonLabel,
      announceOk: "Table replaced from clipboard with headers",
    });
  }

  function onBreakoutViewportChange() {
    scheduleBreakoutSync();
  }

  /** Slot width only — avoid observing the grid itself (breakout would loop). */
  const breakoutResizeObserver =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => {
          scheduleBreakoutSync();
        })
      : null;
  if (rootEl.parentElement) {
    breakoutResizeObserver?.observe(rootEl.parentElement);
  }

  addRowBtn.addEventListener("click", onAddRowClick);
  addColBtn.addEventListener("click", onAddColClick);
  resetBtn.addEventListener("click", onResetClick);
  breakoutBtn.addEventListener("click", onBreakoutClick);
  copyBtn.addEventListener("click", onCopyClick);
  pasteBtn.addEventListener("click", onPasteClick);
  pasteHeadersBtn.addEventListener("click", onPasteHeadersClick);
  rootEl.addEventListener("paste", onPaste);
  rootEl.addEventListener("pointerdown", onRangePointerDown);
  rootEl.addEventListener("mousedown", onRangeMouseDown);
  rootEl.addEventListener("click", onRangeClick, true);
  rootEl.addEventListener("keydown", onRootKeydown);
  window.addEventListener("resize", onBreakoutViewportChange);

  render();

  return {
    getData() {
      return snapshot();
    },
    setData(data, { emitEvent = true } = {}) {
      const nextColumns = normalizeColumns(data?.columns, nextId);
      const nextRows = normalizeRows(data?.rows, nextColumns, nextId);
      columns = nextColumns;
      rows = nextRows;
      render();
      if (emitEvent) emit("api");
    },
    addRow(options) {
      return addRow({ ...options, source: options?.source ?? "api" });
    },
    removeRow(rowId, options) {
      removeRow(rowId, { ...options, source: options?.source ?? "api" });
    },
    moveRow(rowId, options) {
      moveRow(rowId, { ...options, source: options?.source ?? "api" });
    },
    addColumn(column, options) {
      return addColumn(column, {
        ...options,
        source: options?.source ?? "api",
      });
    },
    removeColumn(columnId, options) {
      removeColumn(columnId, {
        ...options,
        source: options?.source ?? "api",
      });
    },
    moveColumn(columnId, options) {
      moveColumn(columnId, { ...options, source: options?.source ?? "api" });
    },
    renameColumn(columnId, label, options) {
      renameColumn(columnId, label, {
        ...options,
        source: options?.source ?? "api",
      });
    },
    setColumnType(columnId, type, options) {
      setColumnType(columnId, type, {
        ...options,
        source: options?.source ?? "api",
      });
    },
    reset(options) {
      resetToBlank({
        columnCount: options?.columnCount,
        rowCount: options?.rowCount,
        emitEvent: options?.emitEvent,
        source: options?.source ?? "api",
      });
    },
    setDisabled(next) {
      isDisabled = Boolean(next);
      render();
    },
    setBreakoutEnabled(next) {
      breakoutEnabled = Boolean(next);
      syncBreakoutLayout();
    },
    getBreakoutEnabled() {
      return breakoutEnabled;
    },
    destroy() {
      cancelReorderDrag();
      clearCellRange();
      clearTypeSyncTimers();
      for (const menu of typeMenus) menu.destroy();
      typeMenus = [];
      if (breakoutSyncFrame !== null) {
        cancelAnimationFrame(breakoutSyncFrame);
        breakoutSyncFrame = null;
      }
      cancelButtonLabelFlash(copyBtn);
      cancelButtonLabelFlash(pasteBtn);
      cancelButtonLabelFlash(pasteHeadersBtn);
      endPasteCapture();
      breakoutResizeObserver?.disconnect();
      addRowBtn.removeEventListener("click", onAddRowClick);
      addColBtn.removeEventListener("click", onAddColClick);
      resetBtn.removeEventListener("click", onResetClick);
      breakoutBtn.removeEventListener("click", onBreakoutClick);
      copyBtn.removeEventListener("click", onCopyClick);
      pasteBtn.removeEventListener("click", onPasteClick);
      pasteHeadersBtn.removeEventListener("click", onPasteHeadersClick);
      rootEl.removeEventListener("paste", onPaste);
      rootEl.removeEventListener("pointerdown", onRangePointerDown);
      rootEl.removeEventListener("mousedown", onRangeMouseDown);
      rootEl.removeEventListener("click", onRangeClick, true);
      rootEl.removeEventListener("keydown", onRootKeydown);
      window.removeEventListener("resize", onBreakoutViewportChange);
      window.removeEventListener("scroll", onSizePopoverViewportChange, true);
      window.removeEventListener("resize", onSizePopoverViewportChange);
      removeSizePopoverOutside();
      removeSizePopoverEscape();
      closeSizePopover();
      clearBreakoutStyles();
      rootEl.replaceChildren();
      rootEl.classList.remove(
        "tabular-input",
        "tabular-input--disabled",
        "tabular-input--breakout"
      );
    },
  };
}

/** Wire every `.tabular-input` in `root`. */
export function initTabularInputs(root = document) {
  const instances = [];
  root.querySelectorAll(".tabular-input").forEach((el) => {
    const instance = initTabularInput(el);
    if (instance) instances.push(instance);
  });
  return instances;
}
