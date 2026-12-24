# zylo-core

Headless, renderer-agnostic core for **Zylo** — a BYOM (Bring Your Own Model) stateful narrative and interactive roleplay engine backed by ZyroG2i PCM over HTTP/MCP.

This directory is intentionally isolated from PCM internals (`../src/`) so it can be extracted cleanly into a standalone open-source repository.

## Implemented Acceptance Criteria

- **`ac_1` — Typed Event Stream Contract (`v1.0.0`)** *(awaiting `tester/verifier` verification)*
  - `src/events/types.ts`: Discriminated union types for `dialogue`, `narration`, `emotion_shift`, `scene_change`, `micro_checkpoint`, `episode_closed`, and `world_delta`, plus `ZyloRendererAdapter` contract.
  - `src/events/validate.ts`: Strict zero-dependency runtime validator (`validateEvent`, `parseEvent`, `isZyloEvent`, `validateEventStream`) enforcing closed object shapes, JSON safety, prototype-pollution protection, valid UTC timestamps, cross-field invariants, and stream-level ordering/scoping.
  - `src/events/schema.ts`: Canonical Draft 2020-12 JSON Schema (`ZYLO_EVENT_STREAM_JSON_SCHEMA`) for cross-language adapters (Android/Kotlin, Ren'Py/Python, Godot/GDScript, Three.js, Roblox/Luau).

## Commands

```bash
npm install
npm run typecheck
npm test
```

## License

Apache-2.0 — Copyright 2026 Zylo contributors. See [`LICENSE`](./LICENSE).
