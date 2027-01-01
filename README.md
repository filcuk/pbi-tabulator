# <img src="app/res/app-light.svg" alt="" width="40" height="40">  Power BI Tabulator

Convert between an editable table, DAX dynamic tables, and Power Query M.

![Screenshot of an example](/res/screenshot1.webp)

## Features

- **Source / target switches** — Tabular, DAX, or M on each side (same language on both sides is not allowed)
- **Tabular input** — typed columns (text, number, logical), paste from Excel/TSV (in-place or replace whole table)
- **DAX dialects** — `DATATABLE()`, table constructor via `SELECTCOLUMNS` + `{}`, and `UNION` / `ROW`
- **M dialects** — `#table`, `Table.FromRecords`, and Enter Data–style `Binary.FromText` + `Binary.Decompress`

## Documentation

| Guide | Contents |
| ----- | -------- |
| **[USAGE.md](USAGE.md)** | Template layout, GitHub Pages, and component catalogue |
| **[AGENTS.md](AGENTS.md)** | Rules for AI assistants working in this repo |
| **[DISCLAIMER.md](DISCLAIMER.md)** | LLM assistance notice |

## License

MIT - see [LICENSE](LICENSE).
