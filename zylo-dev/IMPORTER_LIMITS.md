# Zylo Dev Importer Limits & Proven Boundaries (`ac_2`)

Every importer in `zylo-dev` (`zylo-dev import`) is clean-room, Apache-2.0, zero-runtime-dependency, and backed solely by Node.js 22 built-ins (`node:crypto`, `node:fs`, `node:path`, `node:zlib`). Every hard boundary below is enforced in code (`zylo-dev/src/import-*.ts`) and verified empirically by runnable adversarial tests in `zylo-dev/tests/importers.test.ts`.

## Hard Resource & Safety Caps

| Limit | Value | Enforcement / Error Code |
|---|---|---|
| Single source file size (`MAX_IMPORT_FILE_BYTES`) | 16 MiB (`16,777,216` bytes) | `FILE_TOO_LARGE` (matches `node-fs.ts` `MAX_STORE_FILE_BYTES`) |
| Cumulative multi-file wiki dump size (`MAX_IMPORT_TOTAL_BYTES`) | 64 MiB (`67,108,864` bytes) | `IMPORT_TOO_LARGE` |
| Serialized `base_map.json` / `import_report.json` size | 16 MiB | Falls back to compact JSON with `COMPACT_BASE_MAP_SERIALIZATION` warning, else fails with `BASE_MAP_TOO_LARGE` |
| PNG chunk count (`MAX_PNG_CHUNKS`) | `10,000` chunks | `PNG_TOO_MANY_CHUNKS` |
| PNG zlib decompression budget (`MAX_PNG_DECOMPRESSED_BYTES`) | 16 MiB per chunk **and** cumulative across all `zTXt`/`iTXt` chunks | `PNG_DECOMPRESSION_LIMIT` (via `zlib.inflateSync` `maxOutputLength`) |
| Markdown directory recursion (`MAX_MARKDOWN_DEPTH`) | `10` levels | `MAX_DIR_DEPTH_EXCEEDED` |
| Markdown file count (`MAX_MARKDOWN_FILES`) | `500` files | `TOO_MANY_FILES` |
| Total BaseMap nodes (`MAX_IMPORT_NODES`) | `5,000` nodes | `TOO_MANY_NODES` |
| Input JSON nesting depth (`MAX_IMPORT_JSON_DEPTH`) | `32` levels (matches `scanJsonSafety`) | `MAX_DEPTH` |
| `node.data` subtree nesting depth (`MAX_BASE_MAP_VALUE_DEPTH`) | `24` levels | Preserved verbatim as `{ __zylo_encoding: 'json_string', ... }` with `DEEP_FIELD_WRAPPED` warning so `base_map.json` always passes `zylo-dev check --strict` |

## Format & Semantic Boundaries (Not Supported / Deliberately Inert)

1. **No AGPL-3.0 code reuse or runtime dependencies:** Parsers implement open community formats clean-room without copying SillyTavern source.
2. **Strict PNG conformance:** Rejects bad signatures, missing/duplicate `IHDR`, truncated headers/bodies, invalid chunk types, CRC-32 mismatches, trailing bytes after `IEND`, non-zero compression methods, conflicting duplicate `chara`/`ccv3` chunks, malformed base64, invalid UTF-8 bytes, and BOM-prefixed JSON. Identical duplicate `chara`/`ccv3` chunks are deduplicated with a warning; non-card text chunks (e.g. `Software`, `Parameters`, case-variant `Chara`) are preserved in `world_facts.png_text_metadata`.
3. **No binary asset extraction:** Character Card V3 `assets[]` URIs (e.g. `embeded://`, `data:`, HTTP URLs) are **not** fetched or unpacked to disk; their metadata is preserved verbatim and flagged in `provenance.unsupported_fields`.
4. **No script, macro, or prompt execution:** SillyTavern `system_prompt` / `post_history_instructions`, `{{char}}` macros, Perchance `{a|b}` / `[x = ...]` generators, HTML, `<script>` tags, and Markdown image embeds are never executed or evaluated; they are stored as inert canon strings and flagged in `provenance.unsupported_fields` / `warnings`.
5. **No historical transcript replay into `CurrentReport`:** Perchance `threads` and `messages` are preserved as inert archived `event` nodes (`structural: false`) rather than replayed into `current_report/`.
6. **YAML-lite frontmatter subset:** Supports flat `key: value`, booleans, numbers, inline `[a, b]` arrays, and simple `- item` lists. Nested maps, anchors/aliases (`&`/`*`), multi-line scalars (`|`/`>`), and tags (`!!`) are **not** parsed into structured trees; the raw frontmatter text is preserved verbatim in `raw_frontmatter` and flagged in provenance.
7. **Non-Markdown & hidden files in wiki dumps:** Files without `.md`/`.markdown` extensions and dotfiles/dotdirs (e.g. `.git`) are skipped (not parsed as HTML/MediaWiki XML/images) and explicitly listed in `provenance.unsupported_fields` and `warnings`.
8. **Conservative deterministic classification:** Lorebook entries and Markdown sections default to `world_fact` unless an explicit `kind`/`type`, recognized tag (`character`, `npc`, `location`, `place`, `event`), or explicit title prefix (`Character:`, `Location:`, `Event:`) is present. Classification basis is recorded per node.
9. **Fresh or guarded `--force` writes only (no incremental CRDT merge):** Re-importing into a non-empty world directory requires `--force` (acquiring an exclusive `wx` `.zylo_lock`, refusing `/`, `os.homedir()`, `os.tmpdir()`, symlinks, and active locks, while preserving unrelated user files such as `renderer.json`).
10. **Strict filesystem confinement:** Symlinks (at `--source`, nested inside wiki directories, at `--dir`, or at `--report`), FIFOs, sockets, and special files are rejected without following or blocking.
11. **Ambiguous JSON refuses to guess:** In `--format auto`, JSON files matching zero or multiple non-V2/V3 format signatures fail with `AMBIGUOUS_FORMAT` rather than guessing silently.
12. **No automated live-world fixture scraping or cloud fetches:** `zylo-dev import` is strictly offline and local-file-based.
