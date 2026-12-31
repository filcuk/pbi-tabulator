/**
 * Fork-owned inline SVG icons. Never overwritten by framework sync.
 *
 * Add app-specific entries here (or blank stubs with empty `markup` when the
 * user will supply paths). Prefer `{ ref: "framework-id" }` to alias a framework
 * icon. Import `ICON_ATTRIBUTIONS` from `./icons.js` (or `./icons-framework.js`)
 * when setting `attribution`.
 *
 * Available (app): swap
 */

import { ICON_ATTRIBUTIONS } from "./icons-framework.js";

/** @typedef {{ viewBox: string, markup: string, attribution?: string, name?: string }} IconSvgDef */
/** @typedef {{ ref: string }} IconRefDef */
/** @typedef {IconSvgDef | IconRefDef} IconDef */

/** @type {Record<string, IconDef>} */
export const APP_ICONS = {
  swap: {
    viewBox: "0 0 24 24",
    markup: `<path fill="currentColor" d="m6.14 11.86l-2.78 2.79c-.19.2-.19.51 0 .71l2.78 2.79c.31.32.85.09.85-.35V16H13c.55 0 1-.45 1-1s-.45-1-1-1H6.99v-1.79c0-.45-.54-.67-.85-.35m14.51-3.21l-2.78-2.79c-.31-.32-.85-.09-.85.35V8H11c-.55 0-1 .45-1 1s.45 1 1 1h6.01v1.79c0 .45.54.67.85.35l2.78-2.79c.2-.19.2-.51.01-.7"/>`,
    attribution: ICON_ATTRIBUTIONS.materialIcons,
    name: "round-swap-horiz",
  },
};
