# Zylo Phase 2 / M0 — Runtime-Agnostic Bridge Contract

Zero runtime dependencies. Apache-2.0 clean-room. Zero edits to frozen `zylo-core` (`c573d9e`) or `zylo-dev/src/ipc.ts` (`e511fbf`).

## 1. Shared Runtime-Agnostic Entrypoints (Zero `node:` Imports)

Future `apps/eye/` (Tauri 2.0 WebView) and the optional Node 22 Termux CLI share the exact same modules:

- `zylo-dev/src/bridge.ts` — `runBridgeTurn`, `extractBaseMapCanonSignals`, `detectDraftCanonIssues`, `filterBlindVectorHits`, plus full re-export of all pure runtime-agnostic submodules.
- `zylo-dev/src/router.ts` — local-first routing (`L1`/`L2`/`L4`/`L5`/prose -> local thinking-OFF intern; API tier reserved for `>4k` context overflow, explicit heavy-reasoning escalation, explicit combo, or local unavailable), `stripInlineThinking`, `stripThinkingControlParams`, OFM gateway compatibility (`127.0.0.1:18900/18899`, `provider/model`, `combo:<name>`, world-scoped `X-Session-Id`, `>16K` `max_tokens`, T6 `120_000ms` default API / `90_000ms` local timeout, bounded HTTP 429 Observer backoff).
- `zylo-dev/src/prompt-orchestrator.ts` — Habit #7 dynamic soft pacing (`~450-500` target, `200-1500` soft range, never a hard rejection cap), Suggestion Box persistent writing rules, active-in-scene-only Per-Character Profiles (outside immutable `base_map.json`), and `mem_7a07ef93` Dual-Projection (`full_detail` for `permissive`, `clinical_summary` or withhold for `standard`/`strict`).
- `zylo-dev/src/pipeline.ts` — `SingleLaneInferenceMutex` (live preempts background, guarantees `maxConcurrentLocal <= 1`) and opt-in `ReadTimePipelineScheduler` (`offscreen_character_update`, `vector_prefetch`, `ripple_check`, `cloud_micro_helper`).
- `zylo-dev/src/vector-core.ts` — shared `VectorStore` interface and pure-TS exact-cosine implementations (`openIndexedDbVectorStore`, `openOpfsVectorStore`, `openMemoryVectorStore`, `openPortableJsonVectorStore`), matching AC4 `node:sqlite`/JSON ranking and tie-break semantics identically (`score = toFixed(6)`, `score DESC, id ASC`). Storage speed must not be confused with retrieval quality (UX5 remains the quality frontier per `qwen_rev_4`).
- `zylo-dev/src/bridge-importers.ts` + `import-core.ts` + `import-card.ts` + `import-lorebook.ts` + `import-perchance.ts` — pure clean-room importers sharing zero `node:` imports.
- `zylo-dev/src/crypto-shim.ts` — clean-room FIPS 180-4 SHA-256 shim (`sha256HexPure`) validated against `node:crypto` test vectors (`qwen_rev_1a`).
- `zylo-dev/src/pcm-async-audit.ts` — runtime async audits for `PcmStore` and `FsAdapter`, plus `createAsyncIpcPcmStoreAdapter(invoke)` for Tauri Rust `TauriPcmStore` IPC.

## 2. CI `node:` Bundle-Graph Audit (`qwen_rev_1a`)

Run:

```bash
node zylo-dev/scripts/audit-core-node-imports.mjs --json
```

This audits both static and dynamic runtime imports across:
- `zylo-core:src` (`src/index.ts` and all subpackage entrypoints)
- `zylo-core:dist` (`dist/index.js`)
- `bridge:src` (`zylo-dev/src/bridge.ts` and transitive local imports)
- `bridge:dist` (`zylo-dev/dist/bridge.js` and transitive local imports)

Exits `0` only when zero `node:` builtins, bare Node builtins, or `require()` builtin calls exist. If a future change ever detects a Node builtin in `zylo-core`, resolve via a Bridge platform shim (never edit frozen `zylo-core`).

## 3. Async `PcmStore` & `FsAdapter` Compatibility (`qwen_rev_1b`)

All 6 `PcmStore` methods (`appendDecision`, `listDecisions`, `createMemory`, `updateMemory`, `forgetMemory`, `searchMemories`) and all 7 `FsAdapter` methods (`readFileUtf8`, `writeFileAtomicUtf8`, `appendFileUtf8`, `createFileExclusiveUtf8`, `deleteFile`, `listFiles`, `ensureDir`) return `Promise<...>`. Zero synchronous adapter methods were found in `zylo-core`. Verified at runtime by `auditAsyncPcmStore` and `auditAsyncFsAdapter` in `zylo-dev/tests/m0_bridge.test.ts`.

## 4. On-Device Soak Command (`ac_5`)

Working default per `oq_m0_2`: `100` turns (`500` as overnight follow-up; `50` quick check).

```bash
# On Android/Termux against live OlliteRT (Gemma-4-E4B-it thinking-OFF):
node zylo-dev/dist/cli.js soak --turns 100 --base-url http://127.0.0.1:8000/v1 --model gemma-4-e4b-it --report ./soak-100.json --json

# Linux harness verification ONLY (explicitly records on_device_verified: false):
node zylo-dev/dist/cli.js soak --turns 100 --stub --json
```

Open questions `oq_ac4_termux_recheck` and `oq_crucible_termux_soak` remain OPEN until executed on real Android/Termux hardware against real OlliteRT inference. WebView/Doze soak is tracked separately at M2 (T5).
