# AGENTS.md

Rules for AI agents working in this microapp repository (Power BI Tabulator).

## Product

Bidirectional converter between tabular data, DAX, and Power Query M.

| Path | Role |
| ---- | ---- |
| [`app/converter-app.js`](app/converter-app.js) | UI orchestration (source/target, dialects, live convert) |
| [`app/convert/`](app/convert/) | Pure parse/generate modules (no DOM) |
| [`app/convert/index.js`](app/convert/index.js) | Facade: `parse(lang, text)`, `generate(lang, dialect, table)` |
| [`app/components/tabular-input.js`](app/components/tabular-input.js) | Editable typed grid (canonical model shape) |

Canonical table shape: `{ columns: [{ id, label, type, outputType? }], rows: [{ id, cells }] }` with types `text` | `number` | `logical`. Optional `outputType` is the exact DAX/M type used when generating (see `app/convert/output-types.js`). When source is tabular and target is DAX/M, the Configuration section lets users override per-column output types; auto-detected until manually changed (then locked). Column type overrides are hidden for M `from-records` (no type clause). **Align output**, **Minimised output**, **Comma first**, and **Full definition** live on the output code-block toolbar (defaults off; persisted). Full definition (`app/convert/full-output.js`) prefixes DAX with `Name =` (table name field, DAX only) and wraps M in `let Source = … in Source`. Source DAX/M uses the input code-block toolbar for Clear, Copy, Paste, and Maximize. The **swap** button between Source and Target exchanges them and carries the current table over (e.g. DAX → Tabular, then swap to edit it). The tabular input **breaks out centered** to the canvas when columns exceed the page body (toggle to constrain; control only while overflowing).

DAX dialects: `datatable`, `constructor`, `union-row`. 
M dialects: `table`, `from-records`, `binary-from-text`.

Base64 / deflate helpers in `app/convert/binary.js` are duplicated in [`pbi-embedder`](https://github.com/filcuk/pbi-embedder) (`app/tools/convert.js`). Follow [`.claude/rules/shared-binary-codec.md`](.claude/rules/shared-binary-codec.md) when changing them.

## Confirm before complexity

Ask the user before adding:

- External dependencies (npm packages, CDN libraries, frameworks)
- Build tools or bundlers (Vite, Webpack, Rollup, etc.)
- Non-trivial architecture (state managers, routers, SSR)

Prefer the simplest approach that fits the existing template.

## Stay vanilla

- Plain HTML, CSS, and JavaScript ES modules
- No build step unless explicitly approved
- No `package.json` unless the user requests it

## Reuse the design system

- Use CSS custom properties from `app/tokens.css` (`--bg`, `--surface`, `--input-bg`, `--accent`, etc.)
- Use existing component classes: `.btn`, `.btn-primary`, `.banner`, `.code-block`, `.theme-toggle`
- Add or edit inline UI icons in `app/utils/icons-framework.js` (catalogue) or `app/utils/icons-app.js` (fork) only — do not duplicate SVG paths in HTML
- Do not introduce parallel styling systems (Tailwind, CSS-in-JS, component libraries)

## Page boot conventions

Every HTML entry point should:

1. Optional `window.__MICROAPP__` bridge **before** theme-init (theme key, app icons)
2. Include blocking `app/theme-init.js` in `<head>` (prevents theme flash)
3. Link `app/styles.css` (fork entry: `tokens.css` → `css/framework.css` → `css/app.css`)
4. Call `initShell()` from `app/shell/shell.js` as the first step in the page module

`initShell()` renders shared chrome via `renderPageShell()` (`app/shell/render-shell.js`), then boots icons, external links, heading links, theme toggle, sticky chrome offsets, tooltips, and page navigation. Do **not** duplicate footer, theme toggle, or `#page-nav` markup in HTML.

Optional `renderPageShell({ repoUrl, appUrl, brandUrl, brandName, alsoSee, alsoSeeUrl, alsoSeeTopics })` overrides for forks. Pass `alsoSee: false` or `alsoSee: []` to hide the footer related-apps menu when there is no remote list. Set `alsoSeeUrl` to a JSON URL (topic sections and/or flat links) to load a shared live list; local `alsoSee` is the fallback. Set `alsoSeeTopics` to a string array to show only those topics (case-insensitive; ungrouped flat links always remain). Set `appUrl` to this app’s public site URL so a matching entry in the list is omitted.

## Module conventions

| Pattern | Use for |
| -------- | ------- |
| `initX({ … })` | Single instance (dropdown, code-block, toggle, …) |
| `initXs(root)` | Scan a subtree for blocks (e.g. `initCodeBlocks`, `initToggles`) |
| `initShell()` | Standard page boot (footer, theme, page nav, tooltips, external links, heading links, also-see) |
| `initAlsoSee(root)` | Footer “also see” related-apps menu — no-op when disabled |
| `initExternalLinks(root)` | Append arrow-outward icon to external links |
| `initHeadingLinks(root)` | Copy-link button on `main :is(h2, h3)[id]` headings |
| `initCodeBlocks(root)` / `initCodeBlock(el)` | Prism code blocks with copy, modes, toolbar toggles |
| `initExpandableSurface(el)` / `initExpandableSurfaces(root)` | Maximize `[data-expandable-surface]` to a page-width overlay |
| `showBanner()` / `hideBanner()` | Show or hide `.banner` elements; respects `data-banner-expire` |
| `initPageNav()` / `initPageNavPanel()` | Page nav only — requires `PAGE_NAV_MARKUP` from `app/shell/render-shell.js` |
| `initStickyChrome()` / `setStickyHeader()` / `setStickySectionHeadings()` | Optional sticky site header and section headings (`data-sticky-header`, `data-sticky-section-headings`) |
| `setHidden()` / `parseBooleanAttr()` | Toggle visibility — always sets **both** `.hidden` class and `hidden` attribute; parse HTML boolean `data-*` values |
| `initPopupMenu()` | Anchored popup menus (dropdown, also-see, tabular-input type menu) |
| `initDropdown()` | Single-select dropdown menu |
| `initAboutDialog()` | Tagline “What?” dialog with optional Huh? stages |
| `initTutorial()` | Spotlight guided tour (popover steps) |
| `initToggle()` / `initToggles()` | On/off switch control; optional `data-toggle-tristate` for off → on → mixed |
| `initSegmentedControl()` / `initSegmentedControls()` | Segmented control (toggle button group) |
| `initTable()` / `initTables()` | Data table with optional sortable columns and row selection |
| `initTabularInput()` / `initTabularInputs()` | Editable typed grid; paste (in-place / replace); reset; add/remove rows and columns; rename / type |
| `onDocumentClickOutside()` / `onDocumentEscape()` | Shared document listeners — do not add per-instance `document` listeners for these |

This fork pins a **partial** catalogue in [`framework.lock.json`](framework.lock.json). Restore extra components with the **restore-component** skill rather than copying files by hand.

### Document listeners

`app/utils/document-listeners.js` registers **one** click and one keydown handler on `document`. Modules register callbacks:

- **Click outside:** all handlers run on every click (menus close when click is outside)
- **Escape:** handlers sorted by priority (higher first). Return `true` when handled. Menus / popovers use `50`.

When a module registers listeners, store and call the returned unsubscribe in `destroy()` if provided.

### Visibility

Always use `setHidden()` from `app/utils/dom.js` when showing/hiding elements programmatically. Do not toggle `.hidden` alone.

### Icons

- Declare icons with `data-icon="name"` and optional `data-icon-class="…"` in HTML
- Call `initIcons()` (via `initShell()`) to inject SVGs
- **Agents must not invent or generate SVG paths** — see [`.cursor/rules/icons.mdc`](.cursor/rules/icons.mdc)
- Framework catalogue: [`app/utils/icons-framework.js`](app/utils/icons-framework.js) (`FRAMEWORK_ICONS`; synced). Fork additions: [`app/utils/icons-app.js`](app/utils/icons-app.js) (`APP_ICONS`; never overwritten). Public API: [`app/utils/icons.js`](app/utils/icons.js) (`createIcon` / `initIcons`; app wins on key clash)
- If an icon is missing, use the **add-icon** skill or ask the user to add it to `icons-app.js` (blank stub with empty `markup` is documented in that file’s header). Reuse existing ids or `{ ref: "other-icon" }` when appropriate
- Source SVGs from [Icônes — Google Material Icons (Round variant)](https://icones.js.org/collection/ic?s=info&variant=Round); copy path markup into `FRAMEWORK_ICONS` / `APP_ICONS` and set `attribution` when required
- For sourced icons, set `name` to the original collection id (e.g. `round-info`) — metadata for traceability; omit for custom or in-house icons. The object key remains the app id used in `data-icon`
- To alias one app id to another, use `{ ref: "other-icon" }` instead of duplicating markup (e.g. `lines: { ref: "note" }`)
- Third-party icons that require a license notice: set `attribution` on the icon definition (use `ICON_ATTRIBUTIONS` for common sets). Rendered as an SVG comment via `createIcon()` / `initIcons()`

## CSS structure

| File | Contents |
| ---- | -------- |
| `app/styles.css` | Fork entry — `@import` only (`tokens.css` → `css/framework.css` → `css/app.css`) |
| `app/tokens.css` | Reset, `:root` tokens, dark theme, base typography, `.hidden`, reduced-motion |
| `app/css/framework.css` | Generated index of selected framework partials (do not hand-edit) |
| `app/css/app.css` | Fork-owned styles (imports `converter.css`; never overwritten by sync) |
| `app/css/converter.css` | Converter toolbar and two-pane layout |
| `app/css/layout.css` | Page shell, sections, page nav, footer, theme toggle |
| `app/css/code-block.css` | Code blocks and expandable surfaces |
| `app/css/controls-buttons.css` | Toolbar, buttons |
| `app/css/controls-fields.css` | Fields / `.input` |
| `app/css/controls-widgets.css` | Toggle, segmented control |
| `app/css/controls-menus.css` | Dropdown menus |
| `app/css/overlays.css` | Banners, tooltips |
| `app/css/table.css` | Data table layout, sort controls, and selection column |
| `app/css/controls-tabular-input.css` | Editable typed grid (tabular input) |

Keep HTML linking only `styles.css`. Fork rules go in `app/css/app.css` or `converter.css`. Do not hand-edit `framework.css` or merge partials back into a monolith.

## JS module layers

Modules live under `app/shell/`, `app/utils/`, and `app/components/` (no build step). Use this mental model when adding or trimming files:

| Layer | Examples | Role |
| ----- | -------- | ---- |
| Entry | `main.js`, `converter-app.js`, `theme-init.js`, `config.js`, `version.js` | Loaded directly from HTML |
| Convert | `app/convert/*` | DAX/M parse and generate (no DOM) |
| Shell | `app/shell/shell.js`, `render-shell.js`, `theme.js`, `page-nav.js`, `sticky.js`, … | Shared page chrome via `initShell()` |
| Infrastructure | `app/utils/dom.js`, `document-listeners.js`, `clipboard.js`, `icons.js` (merge), `icons-framework.js`, `icons-app.js`, `menu.js`, `brand-icon.js` | Shared helpers and registries |
| Components | `app/components/code-block.js`, `tabular-input.js`, `toggle.js`, … | One `initX` (or `initXs`) per feature — import only what you need |

Respect `prefers-reduced-motion: reduce` — transitions live in components; global overrides are in `tokens.css`. JS scroll behaviour should use `prefersReducedMotion()` from `app/utils/dom.js`.

## Development

After cloning, run `npm ci`, then:

```bash
npm run lint
npm test
npm run verify:framework
```

CI runs lint and tests on push and pull requests (`.github/workflows/ci.yml`). Pin and sync the framework with [`framework.lock.json`](framework.lock.json) (`npm run sync:framework` / `npm run verify:framework`).

## Keep GitHub Pages deployable

- Entry HTML files live at the repo root (`index.html`, optional pages like `demo.html`)
- Shared assets live under `app/`
- Avoid features that require a backend or server-only APIs
- ES modules need a local server for development (`npx serve .`) — document if adding fetch-based features

## Match aesthetics

Match the established look (based on [pqm-stepper](https://github.com/filcuk/pqm-stepper)):

- GitHub-inspired palette and 6px border radii
- System UI font stack
- Light / dark / auto theme via `data-theme` on `:root`
- Blocking `app/theme-init.js` in `<head>` to prevent flash of wrong theme

## Accessibility

- Dialogs: focus trap, Escape to close (via document listener), restore focus, `aria-modal` and labelled titles
- Toggle buttons: `aria-pressed` where state toggles
- Tooltips: `aria-describedby` linking trigger to `#tooltip` on show/hide; keyboard focus support
- Prefer semantic HTML (`header`, `main`, `footer`, `button`)
- Popup menus: `aria-expanded` on toggle buttons
- Page nav: outer `<nav aria-label="Page navigation">`; jump buttons have `aria-label`; section links are plain anchors with hash `href`; use `data-page-nav-tier` on group headings for nested nav lists

## When extending this template

1. Read `USAGE.md` for the framework catalogue and fork instructions
2. Check [`framework.lock.json`](framework.lock.json) for which components this app actually ships
3. Keep changes focused — one concern per file when possible
4. Update `USAGE.md` when you add or change a reusable component, module API, or deploy workflow (see `.cursor/rules/usage-docs.mdc`)
5. Update `AGENTS.md` if you add a new `initX` pattern to the module conventions table
