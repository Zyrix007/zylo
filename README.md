# Zylo

**Headless, zero-dependency, renderer-agnostic BYOM narrative operating system.**

Zylo separates deterministic world state from LLM prose generation. It ships empty as a pure harness: users bring their own stories, API keys, and models.

**Zylo is watching.**

---

## I. Manifesto

### 1. The Observer, Not an Improviser

Zylo is not a chatbot wrapper and not a writer. Every turn divides responsibility strictly between two roles:

| Role | Owner | Responsibility |
| --- | --- | --- |
| **Engine** | Zylo | Holds hard facts, canon spine, timelines, divergences, privacy projections, crystallization rules, and receipts. Emits clinical, concise system messages. Never writes prose. |
| **Intern** | User-supplied AI model | Supplies voice, pacing, dialogue, sensory detail, and narrative rendering within engine boundaries. |

AI models are treated as replaceable interns. The engine behaves as a detached record-keeper for the story: no praise, no exclamation marks, no improvisation over established fact. Offloading world truth out of the prompt removes context bloat and keeps the intern's window dedicated to narration.

### 2. Ladder, Blind Mode, and Crystallization

Long-running interactive fiction fails predictably through canon drift, context bloat, mood fossilization, and model-switching friction. Zylo enforces structural controls in code rather than prompt requests:

- **5-Level Difficulty / Immersion Ladder (`L1`–`L5`, default `L3`):** Maps one flag to exact, testable Ruleset Manifest policies—from `L1` (`casual`, no enforcement) through `L4` (`strict`, silent drift rejected; explicit labeled what-if required) and `L5` (`matrix`, zero tolerance; every turn validated).
- **3-Layer Blind Mode (Spoiler-Free Mode):**
  - *Layer 1 — Choice (default off):* Creator or importer decides whether a world is blind, exposing only creator-supplied title and blurb (or neutral placeholders). Players may opt in via `--blind` / `--spoiler-free` unless blocked.
  - *Layer 2 — Sequential Warning Gates:* Creators attach `1`–`6` ordered warning steps acknowledged strictly in sequence, logged as auditable `zylo_blind_gate_ack_v1` receipts.
  - *Layer 3 — Progressive Reveals:* Hidden canon rules unlock only when tied milestones, events, or crystallization beats fire in play. At the bridge layer (`6e7ebf6`), `play.ts` also applies a name-free rare-term cross-leak guard so untagged sibling Base Map canon-spine summaries cannot bypass a blocked Layer 3 spoiler hit.
- **Just-in-Time Crystallization:** Not every detail hardens into lore. A deterministic Crystallization Gate weighs policy, relevance, and User Energy so high-signal facts crystallize once into the append-only overlay while transient subtext lives in turn-TTL `working_note` handoffs and expires cleanly.

### 3. Local-First Economics

Most narrative turns do not require frontier cloud inference. Zylo targets local-first execution on user hardware (phone NPU/GPU or desktop CPU/GPU via loopback OpenAI-compatible runtimes), reserving cloud API calls for overflow context, hard reasoning, or unavailable local endpoints. Marginal hosting cost is zero because there is no hosted Zylo inference server or scenario hub.

### 4. Ephemeral Swarm

For small auxiliary checks (lore inspection, NPC internal state, fragment validation), `zylo-dev task` / `spawn` launches disposable worker processes with strict timeouts and `1 MiB` output caps (`MAX_SWARM_OUTPUT_BYTES`), returns structured JSON, and terminates each worker immediately. Zero persistent prompt bloat, zero API cost when paired with local runners.

### 5. The Empty App ("Beautiful Tmux")

Zylo is a pure harness. The repository and planned client ship no copyrighted stories, no built-in character catalog, no hosted marketplace, and no bundled model weights. Users supply local world folders and model endpoints. Every future GUI button maps to a deterministic `zylo-dev` CLI command returning strict JSON (`--json` / `--silent`).

---

## II. Realization

### Pipeline Rules

1. **Frozen core boundary:** `zylo-core` (`src/`) contains zero `node:` imports and zero runtime `dependencies`. It was frozen at `c573d9e`; all workshop tooling, adapters, vector storage, routing, LAN streaming, and gauntlet harnesses live under `zylo-dev/` and consume `zylo-core` strictly via public package export names.
2. **Frozen IPC boundary:** `zylo-dev/src/ipc.ts` is frozen at `e511fbf` (read-only subscriber enforcement, loopback-only binding, RFC 6455 WebSocket `ping/pong` heartbeat).
3. **Read-only canon:** Importers write initial world folders; adapters, **Zylo Live**, and the BYOM bridge never mutate `base_map.json` or `current_report/`.
4. **Honest verification:** Every claim traces to a commit hash, executed test run, or preserved report file. Environment-specific checks (Android/Termux `node:sqlite`, ARM64 `sqlite-vss`, real `llama.cpp` inference) are never faked on Linux containers.

### Verification History

| Commit | Scope | Recorded Verification | Environment |
| --- | --- | --- | --- |
| `c573d9e` | `zylo-core` frozen (Events, Manifest, Overlay, Episodes, Handoffs, 5-Level Ladder, 3-Layer Blind Mode, G2 Dracula gauntlet) | Core frozen; `204/204` (`61` suites) recorded in prior README baseline | Linux container |
| `43f5cce` | `zylo-dev` AC2 ecosystem importers (`64 MiB` cumulative wiki cap probe) | `218/218` (`63` suites, `0` fail) | Node `v24.24.0` |
| `e511fbf` | `zylo-dev` AC3 renderer adapters, IPC/SSE/WS heartbeat, GPU fallback, zero-token replay, WS teardown fix | `251/251` (`0` fail, `0` skipped); `ipc.ts` frozen | Linux container |
| `380a415` | `zylo-dev` AC4 BYOM bridge, profiles, SQLite/JSON vector store, combo router, swarm spawner, Zylo Live LAN host | `256/256` (`78` suites, `0` fail, `0` skipped; independent audit `mem_audit-ac4-passed`) | Linux, Node `v24` |
| `b07a9fa` | `zylo-dev` Crucible integration gauntlet harness | Honest `PROOF_INCOMPLETE` (`canon_violations_rejected: 0`, `spoilers_blocked: 0`, `play_auto_persisted_turn: false`) | Linux x64, Node `v22.23.5`, stub intern |
| `6e7ebf6` | `zylo-dev` `play.ts` 3-seam fixes (post-draft canon validator, Blind Layer 3 gate + cross-leak guard, turn auto-persistence) | `260/260` (`80` suites, `0` fail, `0` skipped); Crucible **`PASS`** (`500` turns, `canon_violations_rejected: 3`, `spoilers_blocked: 2`, `memory_retrievals: 1`, `swarm_executions: 50`, `api_calls: 0`, `observer_violations: 0`, `base_map_immutable: true`, `gaps: []`, `sqlite_integrity: ok`, `ws_heartbeats_sent: 140`, `ws_pongs_received: 280`, `ws_heartbeat_drops: 0`) | Linux x64, Node `v22.23.5`, stub intern (`llama_cpp_available: false`) |

> **Provenance note on Crucible:** The `6e7ebf6` Crucible `PASS` was executed on **Linux x64 with Node `v22.23.5`** against a deterministic loopback weak-intern stub (`llama_cpp_available: false`), not on Android/Termux (`android/arm64`, Node `v24`). On-device Termux / Node `v24` endurance soaking with a live local model remains an open question (`oq_crucible_termux_soak`).

---

## III. What It Is

### 1. Frozen Core (`zylo-core`, `c573d9e`)

Portable TypeScript library with zero runtime dependencies and subpath exports `.`, `./events`, `./manifest`, `./pcm`, `./world`, `./episodes`, and `./handoffs`:

- **Event Stream (`src/events/`):** Strict runtime validator and Draft 2020-12 JSON Schema covering `dialogue`, `narration`, `emotion_shift`, `scene_change`, `micro_checkpoint`, `episode_closed`, and `world_delta`.
- **Ruleset Manifest (`src/manifest/`):** 2-Dial architecture (`stage`: `single_character` | `sandbox` | `immersive_world` | `episode_mode`; `gravity`: `freefall` | `balanced` | `deep_immersive`), 4 starter presets, and 5-level ladder policies (`L1`–`L5`).
- **Storage (`src/pcm/`):** Interchangeable `PcmStore` adapters: `InMemoryPcmStore`, `HttpMcpPcmStore` (HTTP/MCP boundary to ZyroG2i PCM), and zero-cloud `FileSystemPcmStore` (offset pagination, optimistic version checks, canonical idempotency replay, `.zylo_lock` mutex, atomic temp-file + rename writes, traversal/symlink rejection).
- **World State (`src/world/`):** Immutable `Base Map`, append-only `Current Report` diff overlay, deterministic merger, Crystallization Gate, and 3-Layer Blind Mode with dual projection.
- **Episodes (`src/episodes/`):** 3-tier sourcing cascade, pacing, checkpoints, salience, world clock, Two-Speed Boundary Analysis, SHA-256 episode packets, Aftermath promotion, and What-If forking.
- **Handoffs (`src/handoffs/`):** Turn-TTL `working_note` budgets, triggers, Episode Close triage, and dual-projection cross-model privacy (`clinical_summary` projection for stricter models).

### 2. Workshop CLI (`zylo-dev`)

Companion CLI operating on portable world folders:

- **Scaffolding & verification:** `init` (4 Stage presets × 3 Gravity dials, safe `--force` under exclusive lock) and read-only `check` (`--strict`, fatal UTF-8, overflow-number rejection, symlink/FIFO guards, lock/temp hygiene, `renderer.json` validation).
- **Ecosystem importers:** `import` supports `auto`, `st-card` (SillyTavern V1/V2/V3 JSON & PNG), `lorebook`, `perchance`, and `markdown` wiki directories. Enforced limits from `zylo-dev/src/import-common.ts`: `16 MiB` per file (`MAX_IMPORT_FILE_BYTES`), `64 MiB` cumulative multi-file dump (`MAX_IMPORT_TOTAL_BYTES`), `16 MiB` PNG decompression budget (`MAX_PNG_DECOMPRESSED_BYTES`), `10,000` PNG chunks (`MAX_PNG_CHUNKS`), `500` Markdown files (`MAX_MARKDOWN_FILES`), depth `10` (`MAX_MARKDOWN_DEPTH`), `5,000` nodes (`MAX_IMPORT_NODES`), JSON depth `32` (`MAX_IMPORT_JSON_DEPTH`), Base Map value depth `24` (`MAX_BASE_MAP_VALUE_DEPTH`).
- **Renderer adapters & replay:** `adapter init` (`text`, `vn`, `threejs`, `godot` with GPU probe and fallback translators), `adapter serve` (`ndjson_stdio`, `http_sse`, `websocket` with `ping/pong` heartbeat), and zero-token `adapter replay` (`--preview-text`, `--json`, `--target`).
- **Integration gauntlet:** `gauntlet` runs the Dracula corpus attacks (`canon_breaker`, `spoiler_hunter`, `memory_stress`, `swarm_stress`) plus configurable endurance loop and SQLite integrity check under air-gap canary protection.

### 3. BYOM Bridge (`zylo-dev`)

- **Profiles (`profile init|show|list`):** Local compute backend hints (`auto`, `vulkan`, `opencl`, `cpu`), model endpoints, and `api_key_env` references (`MAX_PROFILE_BYTES`: `256 KiB`). API keys are read from environment variables only—never logged or persisted in world folders.
- **Local Vector Store (`vector index|query`):** Built-in `node:sqlite` backend with JSON fallback (`--backend auto|sqlite|json`). `play` auto-indexes `base_map.json` when empty and auto-persists completed non-reverted turns (`play_auto_persisted_turn: true`).
- **Router & Guardrails (`play`):** Air-gap degradation, combo simultaneous local + API execution, `--dry-run` payload inspection, post-draft canon validation (`evaluateDivergenceForManifest`) with revert and re-roll loop, and Blind Mode Layer 3 filtering plus rare-term cross-leak guard.
- **Ephemeral Swarm (`task` / `spawn`):** Disposable subprocess runner with timeout enforcement and `1 MiB` output cap (`MAX_SWARM_OUTPUT_BYTES`).

### 4. Zylo Live (`zylo-dev host`)

**Zylo Live** is LAN **live streaming**—**read-only by design**, **room-scale by physics**. One host runs the world and streams read-only Event Stream updates over WebSocket and SSE (plus `/health` and read-only state inspection) to companion renderers on the same local network. Remote clients cannot mutate `base_map.json` or `current_report/`. Optional token auth is configured via `--auth-token-env <VAR>`.

### Guarantees

- **Immutable Base Map:** Verified by SHA-256 pre/post comparison in the Crucible gauntlet (`base_map_immutable: true`).
- **Zero-dependency core:** `package.json` declares zero runtime `dependencies` (only `@types/node` and `typescript` in `devDependencies`).
- **Read-only adapters and Zylo Live:** Enforced by `createReadOnlyFsAdapter` and event preparation guards (`ipc.ts`).
- **Secret isolation:** Redacted headers (`Bearer [REDACTED]`) and scrubbed error strings; keys remain environment-only.
- **Air-gap capability:** `--air-gap` prevents outbound API calls (`api_calls: 0` verified against a canary HTTP listener).

### World Folder Layout

```text
<world-dir>/
├── manifest.json                 # Ruleset Manifest (Stage x Gravity, ladder tier, blind_mode)
├── base_map.json                 # Immutable canonical spine (promoted only on v2+ Aftermath)
├── current_report/
│   └── <decision_id>.json        # Append-only divergence and override records
├── memories/
│   └── <memory_id>.json          # Crystallized facts and turn-TTL working_note handoffs
├── episodes/
│   └── <episode_id>.json         # SHA-256 verified Episode Close packets and analyzer reports
├── bridge/
│   └── vectors.sqlite            # Optional local vector store (outside core files)
├── receipts.jsonl                # Auditable write log for receipt-based rollback
├── .zylo_idempotency.json        # Canonical payload-hash replay ledger
└── .zylo_lock                    # Exclusive cross-instance file mutex (transient during writes)
```

### Package Structure

```text
.
├── src/               # Frozen, zero-dependency zylo-core (zero `node:` imports)
│   ├── events/        # Event Stream types, validator, Draft 2020-12 JSON Schema
│   ├── manifest/      # 2-Dial Manifest, 4 Stage presets, 5-level ladder, schema
│   ├── pcm/           # PcmStore contract + InMemory, HttpMcp, FileSystem adapters
│   ├── world/         # Base Map, Current Report overlay, Crystallization, Blind Mode
│   ├── episodes/      # 3-tier sourcing, pacing, checkpoints, Boundary Analysis
│   └── handoffs/      # Working-note TTL budgets, triggers, triage, Dual-Projection
├── cli/               # Node FS adapter + headless dry-run harness (`zylo-harness`)
├── zylo-dev/          # Workshop CLI, importers, adapters, IPC, BYOM bridge, Zylo Live, gauntlet
├── tests/             # Core unit, adversarial, G2 Dracula gauntlet, and CLI E2E suites
└── docs/              # Baseline report and multi-agent PCM workflow case study
```

---

## IV. Measured On-Device Baseline

Full consolidated report: [`docs/local-model-baseline-report.md`](./docs/local-model-baseline-report.md) (prepared 29 December 2026 UTC; model-level evaluation only).

### Measured Setup & Results

- **Model / runtime:** `Gemma-4-E4B-it` through OlliteRT Beta on Android (driven from Termux with Node.js), GPU execution shown in app screenshots, loopback API `http://127.0.0.1:8000/v1`.
- **Probe matrix:** Six model-level UX probes (`UX1` latency, `UX2` Observer voice, `UX3` 5-turn object retention merged into one user message, `UX4` concise system-message style, `UX5` needle in 20 memories, `UX6` streaming ~150 words).

| Measurement | Thinking OFF (valid baseline) | Thinking ON (comparison) |
| --- | --- | --- |
| **Hardened harness score** | `6/6` | `5/6` |
| **First visible answer (visible TTFT)** | `4.2–6.7 s` (mean `4.960 s`) | `24.6–31.2 s` (mean `27.544 s`, `+22.585 s`) |
| **Complete probe time** | `5.1–19.4 s` | `24.8–42.0 s` |
| **Thinking words (`<think>...</think>`)** | `0` | `152–221` |
| **UX6 visible output** | `130` words in `19.4 s` (~`8.7` words/s) | `148` words in `42.0 s` (~`8.5` words/s) |
| **UX4 result** | PASS (`"Canon compliant."`) | FAIL (`"Confirmed."`, below 2-word floor) |

*Note: Whitespace word counts and UX6-derived words/second rates are approximate output-length figures, not tokenizer token counts or general tokens-per-second benchmarks.*

### Routing Policy (Adopted Target vs. Current Code)

| Tier / Task | Adopted Target Policy (`mem_intern_capability_profile`) | Current `zylo-dev/src/router.ts` (`380a415`) |
| --- | --- | --- |
| `L1`, `L2`, `prose` | Local intern (thinking OFF) | Local intern (`L1`, `L2`, configured `local_tasks`) |
| `L3` (default) | Local intern unless overflow/hard reasoning | `combo` (if enabled), else API, else local fallback |
| `L4`, `L5` | Local intern (thinking OFF) | API intern (or `combo` with local pre-pass); local-only under `--air-gap` or `mode: local_only` |
| Overflow (`>4k`), hard reasoning, local unavailable | API tier | API tier (degrades to local when API fails and `degrade_to_local: true`) |

*Discrepancy note: Real-endpoint wiring for routing `L4`/`L5` to the local thinking-OFF intern by default is pending; current code keeps `HEAVY_LADDER_TIERS = ['L4', 'L5']` routed to API/combo unless `--air-gap` or `local_only` is set.*

### Caveats (Verbatim Scope Boundaries)

- **Model-level only:** No Zylo engine, PCM store, crystallization gate, episode system, or event stream was exercised.
- **One run per condition:** Only one valid hardened thinking-OFF run and one thinking-ON comparison run were recorded; no statistical variance estimate exists.
- **Causal attribution to thinking mode provisional:** The `MODE` environment variable changed labels and filenames only and did not toggle OlliteRT. Two earlier runs labeled `thinking-off` and `thinking-on` both contained `152–221` thinking words. Until the runtime setting is independently verified and runs are repeated, causal attribution of the `~5.55x` mean visible-TTFT gap remains provisional.
- **Not a prose-quality benchmark:** Pass counts reflect hardened harness checks at a specific point in time (for example, UX4 ON failed `"Confirmed."` on a 2-word threshold). Additional unexplained items—identical outputs across two separate runs and an earlier `core: 0/6` line overwritten by a later run—are preserved in [`docs/local-model-baseline-report.md`](./docs/local-model-baseline-report.md).

---

## V. Next

1. **On-device Termux / Node `v24` soak (`oq_ac4_termux_recheck`, `oq_ac4_sqlite_vss_native`, `oq_crucible_termux_soak`):** Re-run `npm test` on Termux Android (`android/arm64`, Node `v24`) to verify WebSocket teardown and `node:sqlite` on-device, test optional ARM64 `sqlite-vss`/`vec0` extension loading, and run a multi-hour Crucible endurance soak against a live local runtime (OlliteRT / `llama.cpp`).
2. **The Eye (Phase 2 Tauri 2.0 shell):** Android-first thin Rust wrapper acting as a GUI for `zylo-dev` (`Button Paradigm` invoking `--json` / `--silent`). Black/White/Gray + Cyan-active palette, diegetic Zoom-Through/Portal navigation, wire-following traversal, pinch-to-blink exit/refresh, minimalist neural-network eye motif, Clinical vs. Guided Watcher modes, and out-of-band controls for Save, Rollback, and Model Switch.
3. **Hardware scanner and real-endpoint wiring:** Align `router.ts` defaults with the validated thinking-OFF routing table and probe local runtimes (OlliteRT / `llama.cpp` Vulkan/OpenCL) automatically.
4. **Suggestion Box and operational notes:** Continue recording verified runtime observations and failure causes in PCM (`mem_c5ba21d3` causation rule: why/how, provenance, assumptions, open questions, supersede chain).
5. **Retrieval frontier:** Evaluate repeated controlled baseline runs, larger memory sets beyond the 20-record UX5 probe, and optional native vector extensions without sacrificing offline portability.

---

## VI. Standard Instructions

### Requirements

- **Node.js `>=22.13.0`** (uses built-in `node:sqlite` and `node:test`; tested on Node `v22.23.5` Linux x64 and Node `v24.24.0` for AC2/AC4 checks).
- **npm** and **git**.
- Optional: any OpenAI-compatible local server (for example OlliteRT Beta or `llama.cpp` on `http://127.0.0.1:8000/v1`) or API endpoint key exported in an environment variable.

### Install

```bash
git clone https://github.com/Zyrix007/zylo.git
cd zylo
npm install
```

### Verify

```bash
npm run typecheck   # checks core, tests, cli, zylo-dev, and zylo-dev tests
npm run build       # compiles src/ -> dist/ and zylo-dev/src/ -> zylo-dev/dist/
npm run build:cli   # compiles cli/ -> dist-cli/
npm test            # builds all targets and runs core + zylo-dev node --test suites
```

Verified result at `6e7ebf6` (Linux x64, Node `v22.23.5`): **`260/260` tests passing across `80` suites, `0` failed, `0` skipped**.

### Quickstart (`zylo-dev`)

```bash
# 1. Create a world folder (or import an existing card/lorebook/wiki/perchance file)
node zylo-dev/dist/cli.js init \
  --dir ./my-world \
  --preset immersive_world \
  --gravity balanced \
  --title "Harbor Case" \
  --json

# 2. Validate world integrity (read-only)
node zylo-dev/dist/cli.js check --dir ./my-world --strict --json

# 3. Create a local-only BYOM profile pointing at a loopback server
node zylo-dev/dist/cli.js profile init \
  --name local \
  --dir ./my-world \
  --backend auto \
  --model Gemma-4-E4B-it \
  --json

# 4. Inspect outbound payload with zero tokens spent
node zylo-dev/dist/cli.js play \
  --dir ./my-world \
  --profile local \
  --ladder L3 \
  --prompt "Check the lantern by the pier." \
  --air-gap \
  --dry-run \
  --json

# 5. Play a turn (System emits to stderr; Intern prose emits to stdout)
node zylo-dev/dist/cli.js play \
  --dir ./my-world \
  --profile local \
  --ladder L3 \
  --prompt "Check the lantern by the pier." \
  --air-gap

# 6. Start the read-only Zylo Live stream on loopback or LAN
node zylo-dev/dist/cli.js host --dir ./my-world --host 127.0.0.1 --port 8787 --json
```

### Quickstart (Core Dry-Run Harness & Blind Mode)

```bash
npm run build:cli

# Run full dry-run scenario (defaults to L3 Immersive)
node dist-cli/cli/run.js --mode dry-run --dir ./tmp-world

# Select ladder tier (L1-L5 or casual|guided|immersive|strict|matrix)
node dist-cli/cli/run.js --mode dry-run --dir ./tmp-world --difficulty L4
node dist-cli/cli/run.js --mode dry-run --dir ./tmp-world --immersion matrix

# Create and inspect a Blind Mode world with 3 sequential warning gates
node dist-cli/cli/run.js --mode dry-run --dir ./tmp-blind --blind --blind-gates 3 \
  --blind-title "Letters from the Eastern Road" \
  --blurb "A quiet business assignment begins abroad. Discover the truth through play."
node dist-cli/cli/run.js --mode inspect --dir ./tmp-blind

# Acknowledge gates strictly in order and audit receipts
node dist-cli/cli/run.js --mode ack-gate --dir ./tmp-blind --gate-id gate_1 --step 1
node dist-cli/cli/run.js --mode ack-gate --dir ./tmp-blind --gate-id gate_2 --step 2
node dist-cli/cli/run.js --mode ack-gate --dir ./tmp-blind --gate-id gate_3 --step 3
node dist-cli/cli/run.js --mode gate-audit --dir ./tmp-blind

# Roll back to a receipt or pure Base Map (-1)
node dist-cli/cli/run.js --mode rollback --dir ./tmp-world --receipt <receipt-id>
node dist-cli/cli/run.js --mode rollback --dir ./tmp-world --up-to-index -1

# Export portable snapshot (redacted by default on blind worlds)
node dist-cli/cli/run.js --mode export --dir ./tmp-blind --out ./blind-snapshot.json
node dist-cli/cli/run.js --mode export --dir ./tmp-blind --unlock-blind --out ./creator-snapshot.json
```

### Command Reference (`zylo-dev`)

```text
zylo-dev init           --dir <world-dir> --preset <single_character|sandbox|immersive_world|episode_mode> [--gravity <freefall|balanced|deep_immersive>] [--title <name>] [--force] [--json]
zylo-dev check          --dir <world-dir> [--strict] [--json]
zylo-dev import         --source <file-or-dir> [--dir <world-dir>] [--format <auto|st-card|lorebook|perchance|markdown>] [--preset <stage>] [--gravity <gravity>] [--title <name>] [--report <path>] [--dry-run] [--force] [--json]
zylo-dev adapter init   --type <text|vn|threejs|godot> --dir <world-dir> [--name <name>] [--transport <ndjson_stdio|http_sse|websocket>] [--host <127.0.0.1|localhost>] [--port <1024-65535>] [--heartbeat-ms <n>] [--no-fallback] [--force] [--json] [--silent]
zylo-dev adapter replay --dir <world-dir> [--events <file.jsonl>] [--delay-ms <n>] [--target <ws://127.0.0.1:PORT>] [--preview-text] [--json] [--silent]
zylo-dev adapter serve  --dir <world-dir> [--transport <ndjson_stdio|http_sse|websocket>] [--host <127.0.0.1|localhost>] [--port <0|1024-65535>] [--heartbeat-ms <n>] [--json] [--silent]
zylo-dev profile init   --name <name> [--profiles-dir <dir>] [--dir <world-dir>] [--backend <auto|vulkan|opencl|cpu>] [--model <name>] [--api-base-url <url>] [--api-model <name>] [--api-key-env <VAR>] [--force] [--json] [--silent]
zylo-dev profile show   --name <name> [--profiles-dir <dir>] [--dir <world-dir>] [--json] [--silent]
zylo-dev profile list   [--profiles-dir <dir>] [--dir <world-dir>] [--json] [--silent]
zylo-dev vector index   --dir <world-dir> [--vector-db <path>] [--backend <auto|sqlite|json>] [--json] [--silent]
zylo-dev vector query   --dir <world-dir> --query <text> [--top-k <n>] [--vector-db <path>] [--backend <auto|sqlite|json>] [--json] [--silent]
zylo-dev play           --dir <world-dir> [--profile <name>] [--profiles-dir <dir>] [--prompt <text>] [--task <class>] [--ladder <L1-L5>] [--combo] [--air-gap] [--dry-run] [--no-vectors] [--vector-db <path>] [--top-k <n>] [--json] [--silent]
zylo-dev task|spawn     --dir <world-dir> --task <name> [--prompt <text>] [--profile <name>] [--profiles-dir <dir>] [--timeout-ms <n>] [--runner <path>] [--runner-args-json <json>] [--dry-run] [--json] [--silent]
zylo-dev host           --dir <world-dir> [--host <ip>] [--port <0|1024-65535>] [--heartbeat-ms <n>] [--profile <name>] [--profiles-dir <dir>] [--auth-token-env <VAR>] [--json] [--silent]
zylo-dev gauntlet       [--dir <world-dir>] [--corpus <dir>] [--turns <n>] [--swarm-count <n>] [--timeout-ms <n>] [--json] [--silent]
```

### Output Flags

| Flag | Behavior |
| --- | --- |
| `--json` | Emits strictly valid JSON to stdout. |
| `--silent` | Suppresses stdout on success (exit code `0`). Intended for GUI button launches. |
| `--json --silent` | Emits single-line compact JSON to stdout. |
| *(text mode `play`)* | Separates streams: System (Observer) messages go to `stderr`; Intern prose goes to `stdout`. |
| *(errors)* | Non-zero exit (`1`) with structured error output on invalid flags, corrupt files, symlink/FIFO rejections, or failed checks. |

### Safety Notes

- **API keys:** Store secrets only in environment variables referenced by `--api-key-env <VAR>` or `--auth-token-env <VAR>`. Never paste secrets into world JSON files or commit them.
- **Zylo Live exposure:** Bind `zylo-dev host` to `127.0.0.1` for local use. When binding to a LAN interface, pass `--auth-token-env <VAR>` and restrict access to a trusted room-scale network. Zylo Live is strictly read-only.
- **Filesystem hardening:** `init --force` rejects unsafe system directories and acquires an exclusive `.zylo_lock`. `check`, `import`, and `play` reject symlinks, FIFOs, path traversal, prototype-pollution keys, invalid UTF-8, and overflowing JSON numbers.
- **Blind exports:** Exports from blind worlds remain redacted (`blind_redacted: true`) unless `--unlock-blind` is passed after all Layer 2 gates are acknowledged in order.
- **Experimental warning:** Node.js `node:sqlite` prints an `ExperimentalWarning` on stderr under Node `v22` unless filtered or run under newer releases.

---

## License & Documents

- **License:** Apache-2.0 — Copyright 2026 Zylo contributors. See [`LICENSE`](./LICENSE).
- **Consolidated On-Device Baseline Report:** [`docs/local-model-baseline-report.md`](./docs/local-model-baseline-report.md).
- **Multi-Agent PCM Workflow Case Study:** [`docs/pcm-workflow-case-study.md`](./docs/pcm-workflow-case-study.md).
