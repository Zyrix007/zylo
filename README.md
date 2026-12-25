# zylo-core

Headless, renderer-agnostic core for **Zylo** — a BYOM (Bring Your Own Model) stateful narrative and interactive roleplay engine backed by ZyroG2i PCM over HTTP/MCP.

This directory is intentionally isolated from PCM internals (`../src/`) so it can be extracted cleanly into a standalone open-source repository.

## Implemented Acceptance Criteria

- **`ac_1` — Typed Event Stream Contract (`v1.0.0`)** *(verified — `43/43` pass)*
  - `src/events/types.ts`: Discriminated union types for `dialogue`, `narration`, `emotion_shift`, `scene_change`, `micro_checkpoint`, `episode_closed`, and `world_delta`, plus `ZyloRendererAdapter` contract.
  - `src/events/validate.ts`: Strict zero-dependency runtime validator (`validateEvent`, `parseEvent`, `isZyloEvent`, `validateEventStream`) enforcing closed object shapes, JSON safety, prototype-pollution protection, valid UTC timestamps, cross-field invariants, and stream-level ordering/scoping.
  - `src/events/schema.ts`: Canonical Draft 2020-12 JSON Schema (`ZYLO_EVENT_STREAM_JSON_SCHEMA`) for cross-language adapters (Android/Kotlin, Ren'Py/Python, Godot/GDScript, Three.js, Roblox/Luau).
- **`ac_2` — Ruleset Manifest Contract (`v1.0.0`)** *(awaiting `tester/verifier` verification)*
  - `src/manifest/types.ts`: Versioned types for the 2-dial (`stage` + `gravity`) manifest, `source_and_depth`, `crystallization`, `micro_checkpoint_trigger`, `handoff_note_ttl_turns`, `world_clock_mode`, `narration_guardrails`, optional `style_module` slot (`ac_7`), and `boundary_analysis` switchboard.
  - `src/manifest/validate.ts`: Strict zero-dependency runtime validator (`validateRulesetManifest`, `parseRulesetManifest`, `isRulesetManifest`) enforcing closed shapes, `INVALID_TYPE` vs `INVALID_ENUM`, prototype-pollution rejection, JSON safety, and contradictory trigger invariants.
  - `src/manifest/presets.ts`: Deeply frozen `GRAVITY_DEFAULTS`, 4 starter `RULESET_PRESETS` (`single_character`, `sandbox`, `immersive_world`, `episode_mode`), and `resolveRulesetManifest(presetOrInput, overrides?)`.
  - `src/manifest/schema.ts`: Draft 2020-12 JSON Schema (`ZYLO_RULESET_MANIFEST_JSON_SCHEMA`) with 1:1 parity and `allOf` conditional trigger constraints.

## Commands

```bash
npm install
npm run typecheck
npm test
```

## License

Apache-2.0 — Copyright 2026 Zylo contributors. See [`LICENSE`](./LICENSE).

See [`docs/pcm-workflow-case-study.md`](./docs/pcm-workflow-case-study.md) for an evidence-backed write-up of the multi-agent `ac_1` and `ac_2` build workflow using ZyroG2i PCM.
