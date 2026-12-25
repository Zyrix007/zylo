# Case Study: Multi-Agent Zylo Build (`ac_1` & `ac_2`) with ZyroG2i PCM

> **Scope:** Factual engineering record covering `ac_1` (Event Stream contract) and `ac_2` (Ruleset Manifest contract) of **Zylo** (`proj_a1da0261-612d-44ec-b7b0-540895d6b7a3`, primary task `task_e3ccf0fc-1997-4f58-a70d-28c205afe07b`) on branch `zylo/v1` of [`Zyrix007/zyrog2i-pcm-deployment-mcp-`](https://github.com/Zyrix007/zyrog2i-pcm-deployment-mcp-).
> Every commit hash, line count, test count, and receipt ID below is taken directly from `git log`, `npm test`, and `pcm_context_bundle_get`. Runtime failover and context-window percentages are recorded verbatim from the Termux/Qwen Code verification session.

---

## Executive Summary

Between `2026-12-24T05:34Z` and `2026-12-25T04:17Z`, three independent AI agents built, red-teamed, and verified the first two mandatory contracts of `zylo-core` — a zero-runtime-dependency TypeScript core isolated inside `zylo/` — at **\$0 model cost** using **ZyroG2i PCM** over Streamable HTTP as the single shared source of truth.

- **2 of 7 acceptance criteria completed & verified (`ac_1`, `ac_2`)**; task is now at `v10` (`current_stage: ac_3_ready`).
- **8 commits** on `zylo/v1`, **22 files changed**, **5,379 insertions** (`0` changes to `main` or PCM's `src/`).
- **73/73 tests passing** across **19 suites** (`0` failures, `typecheck` exit `0`).
- **6 real code defects/hardening gaps caught** before closing `ac_1` and `ac_2` (1 validator error-code defect in `ac_1`; 5 precedence, `undefined`-masking, error-path, and schema-freeze defects in `ac_2`), plus **8 broken verifier test fixtures** audited and repaired in `ac_1`.
- **1 live mid-sprint provider failover** (Cloudflare Workers AI `429` → OpenRouter `nvidia/nemotron-3.5-super-vl:free`) resumed the exact verification task via PCM with **zero re-briefing and zero lost state**.

---

## The Problem: Transcript Rot in Multi-Agent Builds

Multi-agent software builds typically pass context by copying chat transcripts between tools. That breaks down quickly:

1. **Transcript bloat & drift:** Re-pasting prior conversations consumes context budget before an agent reads a single file, and stale decisions survive alongside newer edits.
2. **Provider lock-in & fragile relays:** When a free-tier model hits a `429` rate limit mid-cycle, switching providers usually forces a manual re-briefing of architecture constraints, pending defects, and exact commit state.
3. **Weak verification discipline:** Without an external state ledger enforcing optimistic concurrency (`expected_version`) and explicit role handoffs, a builder agent can quietly mark its own work complete without adversarial audit.

Zylo used **ZyroG2i PCM** (a remote Streamable HTTP MCP server backed by SQLite WAL) as an external state machine so every agent started cold from the same structured task spec, rules memory, and bounded receipt log.

---

## Architecture & Role Rotation

All coordination followed [`AGENTS.md`](../../AGENTS.md) (derived from PCM project memory `mem_4e4a5b9d-ced7-4ab1-bd40-772d6fcdd39e`):

- **Strict isolation:** Zylo code lives exclusively on branch `zylo/v1` under `zylo/` (plus root `AGENTS.md`). PCM's `src/` and `main` remain untouched so the live Railway server is never affected.
- **HTTP/MCP boundary only:** Agents call `https://zyrog2i-pcm-mcp-production.up.railway.app/api/mcp` with `$PCM_API_KEY` Bearer auth and zero imports into PCM internals.
- **Dynamic role rotation (`builder` ↔ `tester/verifier`):** The builder leaves the acceptance criterion at `met: false` and writes a concise `working_note` handoff plus `assignments`. The opposing agent runs adversarial verification before flipping `met: true`.

```text
┌───────────────────────────┐
│  Gemini (OAuth)           │  Architecture specs, task updates,
│  Spec & Coordination      │  project batch updates (ac_2, ac_3)
└─────────────┬─────────────┘
              │ PCM task v3 / v8 / batch update
              ▼
┌───────────────────────────┐
│  Antigravity (API Key)    │  Implements single AC inside zylo/,
│  Builder + Self-Red-Team  │  runs baseline + hostile self-audit
└─────────────┬─────────────┘
              │ zylo/v1 commits + working_note + assignments
              ▼
┌───────────────────────────┐
│  Qwen Code (Termux CLI)   │  Initially @cf/zai-org/glm-4.7-flash (429)
│  Independent Verifier     │  Hot-swapped -> nvidia/nemotron-3.5-super-vl:free
└─────────────┬─────────────┘
              │ Adversarial tests + git push + PCM ac_2 met: true
              ▼
     ZyroG2i PCM (v10)        Single source of truth (18 project receipts;
     ac_3_ready               bounded bundle returns 5 recent / omits 8 of 13)
```

### Live Mid-Sprint Provider Failover & Context Telemetry

Recorded directly from the Termux/Qwen Code verification session during `ac_2` (outside git logs):

- **3-model \$0 relay:** Gemini (spec & architecture) → Antigravity (builder + self-red-team) → Qwen Code running `nvidia/nemotron-3.5-super-vl:free` via OpenRouter (independent verifier).
- **Zero-re-briefing failover:** Cloudflare Workers AI (`@cf/zai-org/glm-4.7-flash`) hit `429` rate limits at turn 1. Hot-swapping Qwen Code to OpenRouter resumed the exact `ac_2` verification turn directly from PCM with zero re-briefing and zero lost state.
- **Context efficiency (200K window):** Nemotron started at **21.2%** context used after loading the codebase and rules, peaked at **37.9%** while running **12 empirical red-team probes** and appending **10 adversarial tests** (`cf73baf`), and finished the entire audit, `git push`, and PCM task update at **46.2%** context used.
- **Bounded PCM bundle pruning:** Calling `pcm_context_bundle_get` with `project_id` + `task_id` automatically returned **5** recent receipts and omitted **8** older receipts (**13** total task-scoped receipts; `truncated: true`), while setting `unrelated_projects_excluded: true`, `unrelated_tasks_excluded: true`, `archived_memories_excluded: true`, and `full_receipt_history_excluded: true`. *(Project-wide full audit via `include_all_project_entities: true` contains 18 receipts total.)*

---

## Verified Numbers Table

### Summary Metrics

| Metric | Verified Value | Source |
| :--- | :--- | :--- |
| Model relay cost | **\$0** (free tiers / built-in sessions) | Termux/Qwen Code runtime record |
| Branch commits ahead of `origin/main` | **8** (`542b002` .. `cf73baf`) | `git log origin/main..HEAD` |
| Cumulative diff vs `origin/main` | **22 files, +5,379 / −0 lines** (`main` & PCM `src/` untouched) | `git diff origin/main..HEAD --shortstat` |
| Total automated tests passing | **73/73** across **19 suites** (`0` fail) | `cd zylo && npm test` on `cf73baf` |
| Runtime dependencies (`zylo-core`) | **0** (`devDependencies`: `@types/node`, `typescript`) | `zylo/package.json` |
| `ac_1` defects caught | **1** validator code fix + **8** verifier test fixture fixes | `0e92bd1` / `mem_1bc25271` |
| `ac_2` defects caught (self-red-team) | **5** real bugs/hardening gaps fixed before handoff | `a244cb2` / `mem_a8757ade` |
| `ac_2` independent verifier additions | **12** empirical probes run, **10** new tests added (`0` new bugs found) | `cf73baf` / `rcpt_6c5ce79d` |
| Nemotron context usage (200K window) | **21.2%** start → **37.9%** peak → **46.2%** finish | Termux/Qwen Code runtime record |
| PCM bounded bundle pruning | **5** returned, **8** omitted (**13** total task receipts; **18** project-wide) | `pcm_context_bundle_get` |
| PCM task version progression | `v1` → **`v10`** (`current_stage: ac_3_ready`) | `pcm_context_bundle_get` |

### Test Breakdown on `cf73baf`

| Test File | Suites | Tests | Result |
| :--- | :---: | :---: | :---: |
| `zylo/tests/events.test.ts` (`ac_1` baseline) | 1 | 7 | 7 pass, 0 fail |
| `zylo/tests/adversarial.test.ts` (`ac_1` adversarial) | 10 | 36 | 36 pass, 0 fail |
| `zylo/tests/manifest.test.ts` (`ac_2` baseline) | 1 | 5 | 5 pass, 0 fail |
| `zylo/tests/manifest.adversarial.test.ts` (`ac_2` red-team: 15 self-audit + 10 Qwen) | 7 | 25 | 25 pass, 0 fail |
| **Total** | **19** | **73** | **73 pass, 0 fail** |

### Defects Caught & Hardened

| AC | Commit | Finding | Resolution |
| :--- | :--- | :--- | :--- |
| `ac_1` | `0e92bd1` | `requireEnum` / `optionalEnum` returned `INVALID_ENUM` for non-string values (e.g. `type: 12345`) instead of `INVALID_TYPE`. | Split type check from enum membership check in `zylo/src/events/validate.ts`. |
| `ac_1` | `0e92bd1` | 8 broken fixtures/assertions in Qwen's initial `adversarial.test.ts` (`c3d4cb2`): missing `type`/`payload` in 4 stream tests, mismatched IDs in zero-seq/finale tests, `MIN_SAFE_INTEGER` expected valid, `__pyobject__` expected `FORBIDDEN_KEY`, misleading `scene_change` message. | Fixed fixtures/assertions and added explicit empty-narration, leap-year, `+05:30` offset, and `__proto__`/`constructor`/`prototype` tests. |
| `ac_2` | `a244cb2` | Gravity-override precedence bug: partial base + `{ gravity: 'freefall' }` let stale base fields overwrite new gravity defaults. | Unified `resolveRulesetManifest` into a 2-step pipeline (`presetOrInput` → `overrides.gravity` → `overrides`). |
| `ac_2` | `a244cb2` | Explicit `undefined` properties on `presetOrInput` could be silently masked by `overrides`. | Rejected `value === undefined` in `assertSafePartialKeys` with `INVALID_TYPE`. |
| `ac_2` | `a244cb2` | `deepCloneJson` reported `"__proto__"` instead of nested path on `FORBIDDEN_KEY`. | Propagated `basePath` recursively into `deepCloneJson`. |
| `ac_2` | `a244cb2` | `deepCloneJson` reported `""` instead of nested path on circular references in `style_module.options`. | Propagated `basePath` recursively (including array indices). |
| `ac_2` | `a244cb2` | `ZYLO_RULESET_MANIFEST_JSON_SCHEMA` was compile-time `as const` only (runtime-mutable). | Wrapped exported schema with runtime `deepFreeze`. |

---

## Key Takeaways

1. **External state beats chat transcripts for multi-agent reliability.** When Cloudflare returned `429` mid-sprint, OpenRouter picked up directly from PCM's task record and `working_note` without re-reading prior chats.
2. **Bounded retrieval protects verifier context windows.** Returning 5 recent receipts instead of full history kept Nemotron under half of its 200K context window even after executing 12 probes, writing 10 tests, pushing to Git, and updating PCM.
3. **Self-red-teaming before handoff compounds with independent verification.** Antigravity's hostile pass (`a244cb2`) caught 5 real implementation bugs before handoff, freeing Qwen Code (`cf73baf`) to probe precedence boundaries, schema permissiveness, and re-validation invariants with zero remaining defects found.
4. **Role separation catches bad tests too.** In `ac_1`, auditing the verifier's own adversarial file (`c3d4cb2` → `0e92bd1`) caught 8 broken fixtures/expectations alongside 1 real validator precision bug, preventing false confidence or bogus contract changes.

---

## Reproducibility

### Git Commit Log (`origin/main..cf73baf`)

| Commit | Author | Timestamp | Files / Diff | Message |
| :--- | :--- | :--- | :--- | :--- |
| [`542b002`](https://github.com/Zyrix007/zyrog2i-pcm-deployment-mcp-/commit/542b002c91d4ad0387f4ca69d2337d45da883a03) | Antigravity | `2026-12-24 12:03:36 +0000` | 1 file (`+47`) | `docs(zylo): add AGENTS.md with PCM connection and handoff rules` |
| [`5109b6b`](https://github.com/Zyrix007/zyrog2i-pcm-deployment-mcp-/commit/5109b6b63f8899115cdf8528cb2ba6878172c223) | Antigravity | `2026-12-24 12:32:05 +0000` | 12 files (`+1964`) | `feat(zylo): implement ac_1 typed Event Stream contract and baseline tests` |
| [`c3d4cb2`](https://github.com/Zyrix007/zyrog2i-pcm-deployment-mcp-/commit/c3d4cb24aa60462888034c205595463be342af79) | Zyrix007 | `2026-12-24 20:54:28 +0530` | 1 file (`+566`) | `test(zylo): add ac_1 adversarial edge-case tests` |
| [`0e92bd1`](https://github.com/Zyrix007/zyrog2i-pcm-deployment-mcp-/commit/0e92bd166239c7ec83b3a17949ec85b3e3fc4ad9) | Antigravity | `2026-12-24 15:48:06 +0000` | 2 files (`+145 / -27`) | `fix(zylo): report INVALID_TYPE for non-string enums and fix adversarial tests for ac_1` |
| [`bf9b485`](https://github.com/Zyrix007/zyrog2i-pcm-deployment-mcp-/commit/bf9b485f8ce8a923255b813f269edded707fcce1) | Zyrix007 | `2026-12-24 18:32:07 +0000` | 3 files (`+207`) | `chore(zylo): adopt Apache-2.0 license for zylo-core (resolves oq_1)` |
| [`361c0cf`](https://github.com/Zyrix007/zyrog2i-pcm-deployment-mcp-/commit/361c0cfb44ee757f3abe0c3a938d39427822bd09) | Zyrix007 | `2026-12-24 19:30:22 +0000` | 9 files (`+1690 / -1`) | `feat(zylo): implement ac_2 Ruleset Manifest schema, presets, resolver, and baseline tests` |
| [`a244cb2`](https://github.com/Zyrix007/zyrog2i-pcm-deployment-mcp-/commit/a244cb26c01d04772a6ca6bdb6d8912bb6ea9fba) | Zyrix007 | `2026-12-24 20:15:53 +0000` | 3 files (`+776 / -85`) | `fix(zylo): red-team ac_2 Ruleset Manifest precedence, undefined guards, error paths, and schema freeze` |
| [`cf73baf`](https://github.com/Zyrix007/zyrog2i-pcm-deployment-mcp-/commit/cf73baffa31d1ef2cdff9930561ce5289eba3a71) | Zyrix007 | `2026-12-25 09:19:45 +0530` | 1 file (`+97`) | `test(zylo): add ac_2 red-team edge-case tests for manifest resolve/validate` |

### PCM Audit Receipts (`proj_a1da0261-612d-44ec-b7b0-540895d6b7a3`, 18 total)

| Receipt ID | Timestamp (UTC) | Actor | Operation | Milestone |
| :--- | :--- | :--- | :--- | :--- |
| `rcpt_931ee659-f2ba-4c46-8d7e-45d81ff48416` | `2026-12-24T05:34:45.474Z` | Gemini | `project_create` | Created Zylo project (`v1`) |
| `rcpt_8f6489a5-18b8-46e1-b563-01424520eb12` | `2026-12-24T06:45:54.057Z` | Gemini | `task_create` | Created `task_e3ccf0fc` (`v1`) |
| `rcpt_9fe29dbd-c3d5-4677-889e-6d49a6128233` | `2026-12-24T06:52:13.459Z` | Gemini | `task_update` | Added `ac_7` optional Actor-Refiner module (`v1→v2`) |
| `rcpt_4c10419a-74af-47bb-81c0-b5ee32a347aa` | `2026-12-24T06:57:21.046Z` | Gemini | `memory_create` | Saved `agent_handoff_rules` (`mem_4e4a5b9d`) |
| `rcpt_df21c25b-f5e6-4c75-8651-65726bb2b81b` | `2026-12-24T09:52:55.640Z` | Gemini | `task_update` | Pivoted to OSS headless engine first (`v2→v3`) |
| `rcpt_d7df4ffc-7dc2-4084-b738-36432306f6b9` | `2026-12-24T09:52:58.650Z` | Gemini | `task_create` | Split Phase 2 Android task (`task_d238ff20`) |
| `rcpt_4b90c8ee-5211-4cf9-b50d-d4448c055caf` | `2026-12-24T12:35:33.463Z` | Antigravity | `task_update` | `ac_1` built (`5109b6b`), handed to `qwen-code` (`v3→v4`) |
| `rcpt_5cb27afd-9b09-4617-8d54-a56c4ef771d7` | `2026-12-24T12:35:38.001Z` | Antigravity | `memory_create` | Created `ac_1` handoff note (`mem_a74e6b0f`) |
| `rcpt_3a032684-8d05-413a-9c85-af655b1717bc` | `2026-12-24T15:50:27.805Z` | Antigravity | `task_update` | Marked `ac_1` `met: true` (`0e92bd1`, 43/43 pass; `v4→v5`) |
| `rcpt_8357af0c-c766-4df6-8ada-b0e588a447b4` | `2026-12-24T15:50:33.643Z` | Antigravity | `memory_create` | Recorded `ac_1` verdict (`mem_1bc25271`) |
| `rcpt_a4f558c6-1407-41a2-8527-6fdb12dad30f` | `2026-12-24T18:33:23.454Z` | Antigravity | `task_update` | Resolved `oq_1`: Apache-2.0 (`bf9b485`; `v5→v6`) |
| `rcpt_4df7968f-7912-4745-b4e2-11b6c3537156` | `2026-12-24T19:00:35.493Z` | Gemini | `project_batch_update` | Locked `ac_2` Ruleset Manifest spec (3 entities updated) |
| `rcpt_e19519b9-ac6c-4381-b4d0-4f827e3f7952` | `2026-12-24T19:13:42.341Z` | Gemini | `task_update` | Assigned Antigravity as `ac_2` builder (`v7→v8`) |
| `rcpt_9007df34-be7d-4e1c-9722-e4b5a9972853` | `2026-12-24T19:31:46.023Z` | Antigravity | `task_update` | `ac_2` built (`361c0cf`), handed to `qwen-code` (`v8→v9`) |
| `rcpt_b71cf9c5-92d1-43bb-9851-c49767733886` | `2026-12-24T19:31:50.002Z` | Antigravity | `memory_create` | Created `ac_2` handoff note (`mem_a8757ade`) |
| `rcpt_fb0c025e-6d8d-422f-a1b3-c3ce69fe4d2f` | `2026-12-24T20:16:56.819Z` | Antigravity | `memory_update` | Updated `mem_a8757ade` with red-team fixes (`a244cb2`, 63/63 pass) |
| `rcpt_6c5ce79d-ebc1-4234-b0ae-50fc20dffaae` | `2026-12-25T03:50:42.844Z` | `qwen-cli-mcp-client-zyrog2i-pcm` | `task_update` | Verified `ac_2`, added 10 tests (`cf73baf`, 73/73 pass), flipped `met: true` (`v9→v10`) |
| `rcpt_910e6b4e-d77e-4442-a74b-4fd42ce827fa` | `2026-12-25T04:17:06.808Z` | Gemini | `project_batch_update` | Locked `ac_3` spec, assigned Antigravity as `ac_3` builder (2 entities updated) |

### Local Verification Command

```bash
git checkout zylo/v1
cd zylo && npm install && npm run typecheck && npm test
```
