---
paths:
  - "app/convert/binary.js"
---

# Shared binary codec with pbi-embedder

[`pbi-embedder`](https://github.com/filcuk/pbi-embedder) and [`pbi-tabulator`](https://github.com/filcuk/pbi-tabulator) both encode payloads for Power Query as Base64, optionally compressed via `CompressionStream` / `DecompressionStream`. The code is duplicated because the two apps deploy separately with no build step and cannot import from each other.

| Concern | This repo | pbi-embedder |
| ------- | --------- | -- |
| File | `app/convert/binary.js` | `app/tools/convert.js` |
| Shared | `bytesToBase64`, `base64ToBytes`, stream-based compress / decompress wrapper | same |
| Codec | `deflate-raw` | `gzip` |

## When you change these helpers

1. Keep the **shared** part (Base64 conversion, stream wrapper, error handling for unsupported or corrupt input) behaviourally identical in both repos.
2. If the sibling checkout exists at `../pbi-embedder`, apply the equivalent change there; otherwise tell the user the sibling needs the same change.
3. Codec choice and table / JSON shaping are app-specific — do not mirror those.
4. Do not add a cross-repo import, git submodule, or package for this without asking (see **Confirm before complexity** in `AGENTS.md`).

## Long-term home

These helpers are a candidate to upstream into the SMA1 framework (e.g. `app/utils/binary.js`, codec as a parameter) so both forks receive them through `sync:framework`. Once that exists, migrate both apps to it and delete this rule.
