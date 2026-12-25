# zylo-core

Headless, renderer-agnostic core for **Zylo** — a BYOM (Bring Your Own Model) stateful narrative and interactive roleplay engine backed by ZyroG2i PCM over HTTP/MCP.

This directory is intentionally isolated from PCM internals (`../src/`) so it can be extracted cleanly into a standalone open-source repository.

## Phase 1 — Shipped (ac_1 → ac_6)

All acceptance criteria verified green on branch `zylo/v1`:

| Criterion | Status | Tests |
|-----------|--------|-------|
| `ac_1` — Typed Event Stream Contract | met | `43/43` pass |
| `ac_2` — Ruleset Manifest Contract | met | `73/73` pass |
| `ac_3` — Base Map + Current Report Diff Overlay & PCM Bridge | met | `97/97` pass |
| `ac_4` — Adaptive Episode Sourcing, Pacing & Boundary Analysis | met | `156/156` pass |
| `ac_5` — Working-Note TTL, Handoff Triggers & Triage | met | `161/161` pass |
| `ac_6` — CLI/JSON Dry-Run Harness + FileSystemPcmStore | met | `187/187` pass (incl. ac_6 additions) |

### `ac_6` — FileSystemPcmStore (zero-cloud local folder adapter)

A third, zero-dependency `PcmStore` implementation (`src/pcm/fs.ts`) reading/writing directly to a user-chosen local root directory, with full parity to `InMemoryPcmStore` and `HttpMcpPcmStore` (offset pagination, version-conflict checks, idempotency keys, `forgetMemory` purge).

Portable, human-inspectable folder layout:

```
manifest.json
base_map.json
current_report/<decision_id>.json
memories/<memory_id>.json
episodes/<episode_id>.json
receipts.jsonl
.zylo_idempotency.json
```

Key guarantees:
- atomic temp-file + rename writes,
- serialized async write queue preventing concurrent clobbering,
- an exclusive `.zylo_lock` file serializing multiple store instances sharing one `rootDir`,
- entity/receipt/idempotency rollback if a follow-up write fails mid-operation,
- caller-supplied `namespace` rejection & prototype-pollution guards,
- immutable Base Map promotion (`BASE_MAP_IMMUTABLE` on same/lower version or different `base_map_id`).

### CLI/JSON dry-run harness (`cli/`)

Headless, button-driven lifecycle exercised against `FileSystemPcmStore` (Save, Load/Rollback via receipts, Model Switch handoffs, Episode Close, cold-restart rehydration):

```bash
# Build the CLI binary
npm run build:cli

# Full dry-run scenario (Save → Model Switch → TTL sweep → Episode Close → triage → cold restart → rollback)
node dist-cli/cli/run.js --mode dry-run --dir <world-dir>

# Inspect a world directory (manifest, base map, counts, effective state)
node dist-cli/cli/run.js --mode inspect --dir <world-dir>

# Rollback to a receipt or index
node dist-cli/cli/run.js --mode rollback --dir <world-dir> --receipt <receipt-id>
node dist-cli/cli/run.js --mode rollback --dir <world-dir> --up-to-index -1

# Export a portable world snapshot
node dist-cli/cli/run.js --mode export --dir <world-dir> --out snapshot.json
```

### Zero runtime dependencies

`package.json` declares no `dependencies` — only `@types/node` and `typescript` as devDependencies. `zylo/src/` contains zero `node:` imports and zero imports from PCM internals; everything crosses the PCM boundary strictly over HTTP/MCP.

## Local verification

```bash
npm install
npm run typecheck   # tsc -p tsconfig.test.json --noEmit && tsc -p tsconfig.cli.json --noEmit
npm run build       # tsc -p tsconfig.json
npm run build:cli   # tsc -p tsconfig.cli.json
npm run build:tests # tsc -p tsconfig.test.json
npm test            # build + build:cli + build:tests + node --test dist-test/tests/*.test.js
```

Expected: `187` tests passing across `54` suites, `0` failed.

## License

Apache-2.0 — Copyright 2026 Zylo contributors. See [`LICENSE`](./LICENSE).

See [`docs/pcm-workflow-case-study.md`](./docs/pcm-workflow-case-study.md) for an evidence-backed write-up of the multi-agent `ac_1` and `ac_2` build workflow using ZyroG2i PCM.
