# Zylo

**Zylo** is a headless, zero-dependency, renderer-agnostic **BYOM (Bring Your Own Model)** narrative and interactive roleplay engine. It separates deterministic world state from LLM prose rendering so long-running stories stay consistent, rewindable, and portable—whether you run completely offline in a local folder or sync over HTTP/MCP with ZyroG2i PCM.

> **Facts, not orders.** Zylo treats lore, canon events, and past choices as *world truth* rather than rigid scripting—leaving creative pacing, emotional nuance, and player agency to you and your chosen model.

---

## Why Zylo Exists

Interactive roleplay with LLMs tends to break down in four predictable ways:

1. **Canon drift:** Models forget established facts, invent conflicting history, or overwrite earlier events.
2. **Context bloat:** Stuffing entire transcripts into every prompt wastes tokens and crowds out character voice.
3. **Mood fossilization:** Temporary emotional beats harden into permanent character traits or lore.
4. **Model-switching friction:** Switching between permissive/local writer models and stricter frontier models either leaks raw explicit text into strict contexts (triggering refusals) or drops story continuity altogether.

Zylo addresses all four by storing structured world truth outside the prompt, filtering what becomes canon, expiring short-lived subtext automatically, and projecting the right view of state to whichever model or renderer is active.

---

## The Philosophy: Engine vs. Storyteller

Zylo is deliberately **not** a writer. Every session splits responsibility cleanly between two roles:

| Role | Who owns it | What it does |
|------|-------------|--------------|
| **The Engine** (Rulebook & DM's Notes) | **Zylo** | Holds hard facts, canon lore, world state, timelines, divergences, privacy filters, and boundaries. Ruthless about facts—never writes prose. |
| **The Storyteller** (Voice & Soul) | **Your AI Model** | Brings the voice, pacing, emotion, sensory descriptions, dialogue, and the *"why"* behind every moment. |

- **How they balance:** Zylo protects the lore—blocking silent drift, contradictory history, and hallucinations—while the model stays completely free to improvise and create within those boundaries.
- **Why this matters:** When an LLM has to memorize an entire novel, wiki, or 200-turn transcript inside its context window, token budgets bloat and character voice flattens. Offloading world truth to Zylo frees the model's context window so it can spend 100% of its attention on being a great storyteller.

---

## Core Concepts

### 1. Immutable Base Map + Current Report Diff Overlay
Every world starts from a deeply frozen **Base Map**—the canonical spine of characters, locations, events, and world facts (*Point A → Point B*). During play, Zylo **never overwrites the Base Map**. Every player choice, divergence, ripple effect, and confirmed fact is appended side-by-side to a **Current Report** diff overlay with full lineage and auditable receipts.

At read time, Zylo deterministically merges `Base Map + Current Report` into the effective world state. Because history is append-only and receipt-indexed, you can inspect any divergence, replay state at any earlier turn, or roll back cleanly without corrupting canon.

### 2. Just-in-Time Crystallization
Not every improvised detail deserves to become permanent lore. A deterministic **Crystallization Gate** evaluates candidate facts against the active policy, relevance check, and **User Energy** (how much attention or repetition the player gives a detail):

- High-signal facts crystallize once (deduplicated by canonical key) into the Current Report.
- Low-signal flavor waits as a short-lived note or is discarded—until player focus pushes it over threshold.
- Crystallization stays **on by default** even in 1-on-1 character mode (`personal_and_props`), keeping improvised personal details and props consistent across long sessions.

### 3. 2-Dial Ruleset Manifest (`Stage` × `Gravity`)
One headless engine drives every style of play through a validated JSON configuration rather than forked codepaths:

| Dial | Options | What it controls |
|------|---------|------------------|
| **Stage** | `single_character`, `sandbox`, `immersive_world`, `episode_mode` | Starting preset shape, POV, max active NPCs per turn, source origin (`blank`, `character_sheet`, `lorebook`, `wiki_import`), and world clock defaults. |
| **Gravity** | `freefall`, `balanced`, `deep_immersive` | Canon adherence (`loose_inspiration` → `strict_bible`), crystallization policy, checkpoint cadence, handoff TTL length, and which Boundary Analyzers run. |

The manifest also reserves an optional plug-in slot for future style/refiner modules.

#### 5-Level Difficulty / Immersion Ladder (Default: `L3` Immersive)
For one-flag presets instead of tuning every dial by hand, Zylo maps named immersion tiers (internal IDs `L1`–`L5`) to exact, testable Ruleset Manifest policies. Power users can still override any individual dial after selecting a tier.

| ID | Immersion Name | Canon Adherence | Divergence Tolerance | Crystallization Mode | Ripple Radius | Pacing Source |
|----|----------------|-----------------|----------------------|----------------------|---------------|---------------|
| `L1` | **Casual** (`casual`) | `low` | `high` (no enforcement) | `off_or_minimal` (`off`) | `local` | `player_driven` |
| `L2` | **Guided** (`guided`) | `medium` | `medium` (flagged in receipts) | `major_beats` (`structural_only`) | `regional` | `episode_suggested` |
| `L3` | **Immersive** (`immersive`, *default*) | `high` | `medium` (ripples downstream) | `episode_boundaries` (`personal_and_props`) | `full` | `episode_boundaries` |
| `L4` | **Strict Bible** (`strict`) | `very_high` | `low` (silent drift rejected; explicit what-if required) | `scene_level` (`strict`) | `deep` | `episode_strict` |
| `L5` | **The Matrix** (`matrix`) | `maximum` | `zero` (every turn checked; zero silent drift) | `continuous` (`strict`, relevance filter off) | `total` | `engine_controlled` |

#### 3-Layer Blind Mode (Spoiler-Free Mode)
Creators or importers can hide original canon details from players while keeping the full immutable **Base Map** intact internally for validation, crystallization, and divergence tracking:

- **Layer 1 — Choice (Default Off):** Stored in `manifest.json` under `blind_mode` (`enabled`, `title`, `blurb`, `allow_player_opt_in`, `persist_on_export`). If `title` or `blurb` is omitted, player views fall back to neutral placeholders—never `manifest.name`, `manifest.description`, or `base_map.title`. Players may also opt into spoiler-free view or export on non-blind worlds via `--blind` / `--spoiler-free` (`playerOptIn: true`) without mutating `manifest.json` or `base_map.json`, unless the creator explicitly sets `allow_player_opt_in: false`.
- **Layer 2 — Sequential Warning Gates (Soft Lock):** Creators can attach `1`–`6` sequential `warning_gates` (recommended `2`–`3`) that must be acknowledged **strictly in order** before Blind Mode can be lifted. Each acknowledgement writes an auditable `zylo_blind_gate_ack_v1` decision and receipt to `PcmStore`. Out-of-order (`OUT_OF_ORDER_GATE`) and duplicate (`DUPLICATE_GATE_ACK`) requests fail with zero writes; unacked or forged/reused receipts fail export unlocks (`BLIND_GATE_LOCKED` / `BLIND_GATE_RECEIPT_MISSING`). Player views expose only `next_gate` (never future gates or receipt IDs), while the audit view (`--mode gate-audit`) shows full step status and receipt IDs.
- **Layer 3 — Progressive Reveals:** Creators can attach `reveal_rules` tied to `crystallization`, `milestone`, or `event` triggers (`scene_change.to_scene_id`, `episode_closed.episode_id`, `world_delta.target_path` / `delta_id`, `micro_checkpoint.checkpoint_id`). Locked rules stay completely hidden from player views and are stripped from redacted exports; when a beat triggers in play, the engine auto-unlocks only the safe `{ label, summary, discovered_turn? }` entry with zero internal IDs or target paths.
- **Dual-projection & export persistence:** Player-facing blind views omit Base Map nodes, raw canon values, `previous_value`, `target_path`, internal IDs (`bmap_`, `dec_`, `mem_`, `rcpt_`), receipts, hidden counts, and lock metadata (`receipts_visible: false`, `lock_visible: false`). Exports stay blind-redacted by default (`persist_on_export: true`, `blind_redacted: true`, stripping `reveal_rules`, `base_map`, `decisions`, `memories`, `episodes`, `receipts`, `id`, `name`, `description`, and `style_module` while preserving `warning_gates`). Creators may explicitly unlock an unredacted export with `--unlock-blind` (`creatorUnlock: true`) once all Layer 2 gates are acknowledged.

### 4. Adaptive Episodes, Two-Speed Boundary Analysis, Aftermath & What-If Forking
Continuous play is grouped into **Episodes** sourced through a 3-tier priority cascade (user-authored blueprints → lorebook/imported material → engine-generated fallbacks):

- **Two-Speed Boundary Analysis:** Lightweight kernel counters track activity live during play without per-turn database churn. At Episode boundaries, configurable analyzers review User Energy, character drift, divergence ripples, working-note triage, hanging threads, secret-room isolation, and undo friction—producing a SHA-256 tamper-checked episode packet.
- **Aftermath (Base Map Promotion):** When a storyline reaches an ending, Zylo can bake the full effective state into a new immutable **Base Map v2** and reset the Current Report overlay to zero—locking in every ending consequence while allowing indefinite post-ending play with zero diff bloat.
- **What-If Forking:** Because Base Map v1 and every prior checkpoint/receipt stay immutable, players can rewind or branch alternate timelines from any save point without overwriting their main aftermath.

### 5. Turn-TTL Handoffs & Dual-Projection Cross-Model Privacy
- **Turn-expiring handoffs:** Fleeting emotional subtext lives in turn-limited `working_note` records instead of permanent lore. State flushes happen on natural boundaries—manual **Save**, **Model Switch**, major scene/vibe shifts, or **Episode Close**—and notes either expire cleanly or get promoted during Episode Close triage.
- **Dual-Projection:** When a permissive/local model writes a mature scene, it also emits a structured clinical summary alongside the unfiltered detail. Raw explicit prose stays strictly in local display logs and permissive-tier routing; when switching to a stricter frontier model for plotting, dialogue, or analysis, Zylo projects only the `clinical_summary` (emotional shifts, trust milestones, promises, physical aftermath, boundaries)—preserving continuity with zero refusal loops.

### 6. Zero-Cloud `FileSystemPcmStore`
`zylo-core` ships with three interchangeable storage adapters behind one `PcmStore` contract:

- `InMemoryPcmStore` — deterministic mock for offline unit tests and CI.
- `HttpMcpPcmStore` — remote HTTP/MCP client for ZyroG2i PCM (zero direct imports into PCM internals).
- `FileSystemPcmStore` — zero-cloud local folder adapter with full parity (offset pagination, optimistic version checks, canonical idempotency replay, permanent `forgetMemory` purge, atomic temp-file + rename writes, `.zylo_lock` cross-instance mutex, mid-operation rollback on write failure, namespace-smuggling/prototype-pollution guards, and traversal/symlink rejection).

Because worlds are plain files and JSONL logs, you can play fully offline, share or version-control a world via Git or zip, edit files directly from external tools, or migrate/sync snapshots bidirectionally with a cloud PCM server.

### 7. Typed Event Stream (Renderer-Agnostic)
Every engine output conforms to a strictly validated, Draft 2020-12 JSON Schema-backed **Event Stream** with seven event types:

`dialogue` · `narration` · `emotion_shift` · `scene_change` · `micro_checkpoint` · `episode_closed` · `world_delta`

Any UI—plain text, visual novel, Android WebView/Three.js, or external Godot/Ren'Py clients—can consume the same event contract without embedding narrative engine logic.

---

## World Folder Layout

Every `FileSystemPcmStore` directory uses a portable, human-inspectable structure:

```text
<world-dir>/
├── manifest.json                 # Active Ruleset Manifest (Stage × Gravity, ladder tier & blind_mode)
├── base_map.json                 # Immutable canonical spine (promoted only on v2+ Aftermath)
├── current_report/
│   └── <decision_id>.json        # Append-only divergence & override records
├── memories/
│   └── <memory_id>.json          # Crystallized facts & turn-TTL working_note handoffs
├── episodes/
│   └── <episode_id>.json         # SHA-256 verified Episode Close packets & analyzer reports
├── receipts.jsonl                # Auditable write log for inspection & receipt-based rollback
├── .zylo_idempotency.json        # Canonical payload-hash replay ledger
└── .zylo_lock                    # Exclusive cross-instance file mutex (transient during writes)
```

---

## CLI Harness Quickstart

Zylo includes a headless CLI/JSON dry-run harness (`cli/`) that exercises the full button-driven lifecycle—**Save**, **Load/Rollback via receipt**, **Model Switch** (with strict dual-projection verification), **TTL sweep**, **Episode Close** (Boundary Analysis + triage), cold-restart rehydration, and snapshot export—against a local `FileSystemPcmStore` folder.

Requires Node.js `>=22.13.0`.

```bash
# Install dev dependencies and build the CLI
npm install
npm run build:cli

# Run the full end-to-end dry-run scenario (defaults to L3 Immersive)
node dist-cli/cli/run.js --mode dry-run --dir ./tmp-world

# Select a ladder tier by internal ID (L1–L5) or immersion name (casual|guided|immersive|strict|matrix)
node dist-cli/cli/run.js --mode dry-run --dir ./tmp-world --difficulty L4
node dist-cli/cli/run.js --mode dry-run --dir ./tmp-world --immersion matrix

# Create a Blind Mode (spoiler-free) world with creator title + blurb and optional 1–6 warning gates
node dist-cli/cli/run.js --mode dry-run --dir ./tmp-blind --blind --blind-gates 3 \
  --blind-title "Letters from the Eastern Road" \
  --blurb "A quiet business assignment begins abroad. Discover the truth through play."

# Inspect manifest stage, base map ID, record counts, and merged effective state
# (returns a spoiler-free player view on blind worlds, or opt in on non-blind worlds with --spoiler-free)
node dist-cli/cli/run.js --mode inspect --dir ./tmp-world
node dist-cli/cli/run.js --mode inspect --dir ./tmp-world --spoiler-free

# Acknowledge Layer 2 warning gates strictly in order (receipt IDs omitted from player output)
node dist-cli/cli/run.js --mode ack-gate --dir ./tmp-blind --gate-id gate_1 --step 1
node dist-cli/cli/run.js --mode ack-gate --dir ./tmp-blind --gate-id gate_2 --step 2
node dist-cli/cli/run.js --mode ack-gate --dir ./tmp-blind --gate-id gate_3 --step 3

# Audit-only Layer 2 gate status including recorded receipt IDs
node dist-cli/cli/run.js --mode gate-audit --dir ./tmp-blind

# Roll back to a specific receipt or pure Base Map state (-1)
node dist-cli/cli/run.js --mode rollback --dir ./tmp-world --receipt <receipt-id>
node dist-cli/cli/run.js --mode rollback --dir ./tmp-world --up-to-index -1

# Export a portable single-file world snapshot (JSON)
# Blind worlds stay redacted by default; pass --unlock-blind once all warning gates are acknowledged
node dist-cli/cli/run.js --mode export --dir ./tmp-blind --out ./blind-snapshot.json
node dist-cli/cli/run.js --mode export --dir ./tmp-blind --unlock-blind --out ./creator-snapshot.json
```

All modes emit strict JSON to stdout and return exit code `1` with `{ "ok": false, "error": "..." }` on stderr for invalid flags, conflicting tier/blind flags, corrupt files, or unknown selectors.

---

## Package Structure & Exports

```text
.
├── src/               # Portable, zero-dependency core (zero `node:` imports)
│   ├── events/        # Event Stream types, runtime validator & Draft 2020-12 JSON Schema
│   ├── manifest/      # 2-dial Ruleset Manifest, 4 Stage presets, 5-level ladder, validator & JSON Schema
│   ├── pcm/           # PcmStore contract + InMemory, HttpMcp & FileSystem adapters
│   ├── world/         # Immutable Base Map, Current Report overlay, Crystallization Gate, Blind Mode & views
│   ├── episodes/      # 3-tier sourcing, pacing, checkpoints, salience, clock & Boundary Analysis
│   └── handoffs/      # Working-note TTL budgets, triggers, triage & dual-projection filtering
├── cli/               # Node.js FS adapter + headless dry-run harness CLI (tier & blind flags)
├── tests/             # Unit, adversarial, real-story gauntlet, sync & CLI E2E test suites
└── docs/              # Engineering notes & multi-agent workflow case study
```

Subpath exports published by `zylo-core` (`package.json`): `.`, `./events`, `./manifest`, `./pcm`, `./world`, `./episodes`, and `./handoffs`.

`package.json` declares **zero runtime `dependencies`**—only `@types/node` and `typescript` under `devDependencies`. All Node.js filesystem I/O lives exclusively in `cli/`, keeping `src/` and compiled `dist/` completely portable.

---

## Local Verification

```bash
npm install
npm run typecheck   # checks core, tests, cli, and zylo-dev
npm run build       # compiles portable core src/ -> dist/ and zylo-dev/src/ -> zylo-dev/dist/
npm run build:cli   # compiles Node FS adapter + CLI -> dist-cli/
npm run build:tests # compiles core test suite -> dist-test/
npm test            # full build + core and zylo-dev test suites
```

Expected: **`242` tests passing across `70` suites, `0` failed** (`204` tests / `61` suites in `zylo-core`, `38` tests / `9` suites in `zylo-dev`, Node `v22.23.5`).

---

## Roadmap

### Phase 1 — Headless Core & Local Harness *(Shipped)*
- Typed Event Stream contract & JSON Schema
- 2-Dial Ruleset Manifest (`Stage` × `Gravity`) & starter presets
- Immutable Base Map, append-only Current Report overlay, Crystallization Gate & HTTP/MCP PCM bridge
- Adaptive Episode sourcing, pacing, checkpoints & Two-Speed Boundary Analysis
- Turn-TTL `working_note` handoffs, triggers, Episode Close triage & Dual-Projection filtering
- Zero-cloud `FileSystemPcmStore` & headless CLI/JSON dry-run harness

### Upcoming
- **`zylo-dev` Workshop CLI:** A companion creator toolchain operating on the same portable world folders—`init` (scaffolding all 4 Stage presets), `import` (deterministic Perchance, SillyTavern V2/V3, Markdown, and Wiki conversion), `adapter` (Text, Visual Novel, Three.js, and Godot scaffolds plus a zero-token replay simulator), and `check` (pre-play contract validation).
- **Optional Style / Refiner Module:** A selective turn-router and per-NPC actor-refiner plug-in (firing only for 1–2 active NPCs per turn with epistemic isolation) paired with an opt-in Quick Polish toggle.
- **Phase 2 — Native Android Client:** A distraction-free, local-first BYOM mobile app consuming the locked core Event Stream with button-driven controls (*Save*, *Load/Rollback*, *Model Switch*, *Episode Close*, and a **Pure Harness** toggle that steps out of the narrative stack into raw chat/terminal mode). Creator workflows stay in your own Termux/`tmux` workshop pointed at the same local world folder with hot-reload on return. The optional app-shell presentation layer (*Clinical Mode* vs. *Guided Watcher Mode* with minimalist SVG neural-network eyes, static dual-voice error lookup, and a pre-baked *Save & Exit* observation ritual) remains strictly out-of-band from the core engine. Planned build & distribution: GitHub Actions CI APKs shipped via GitHub Releases and F-Droid (with Obtainium auto-updates).

---

## License & Notes

- **License:** Apache-2.0 — Copyright 2026 Zylo contributors. See [`LICENSE`](./LICENSE).
- **Engineering Case Study:** See [`docs/pcm-workflow-case-study.md`](./docs/pcm-workflow-case-study.md) for a factual write-up of how ZyroG2i PCM coordinated multi-agent development and verification across the early core modules.
- **Posture:** Zylo is a neutral, local-first BYOM software harness. There is no hosted scenario hub or user-data marketplace—you own your API keys, models, and world folders.
