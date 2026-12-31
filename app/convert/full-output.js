/**
 * Wrap generated DAX / M into a complete, paste-ready definition.
 *
 * - DAX: calculated table — `Name =` followed by the table expression.
 * - M: Advanced Editor query — `let Source = … in Source`.
 */

export const DEFAULT_TABLE_NAME = "Table";

/**
 * @param {string} name
 * @returns {string}
 */
export function normalizeTableName(name) {
  const trimmed = String(name ?? "").trim();
  return trimmed || DEFAULT_TABLE_NAME;
}

/**
 * @param {string} code
 * @param {string} indent
 */
function indentContinuation(code, indent) {
  return code
    .split("\n")
    .map((line, i) => (i === 0 || line === "" ? line : `${indent}${line}`))
    .join("\n");
}

/**
 * @param {"dax" | "m"} lang
 * @param {string} code Generated expression
 * @param {{ name?: string }} [opts] `name` is the DAX calculated table name
 * @returns {string}
 */
export function wrapFullDefinition(lang, code, { name } = {}) {
  const body = String(code ?? "");
  if (lang === "dax") {
    return `${normalizeTableName(name ?? "")} =\n${body}`;
  }
  if (lang === "m") {
    return `let\n    Source = ${indentContinuation(body, "    ")}\nin\n    Source`;
  }
  return body;
}
