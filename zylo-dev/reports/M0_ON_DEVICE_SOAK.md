# M0 On-Device Soak Report — Android/Termux Gemma-4-E4B-it

## Provenance

- Commit: `d6746b2` (HEAD)
- Device: Android/Termux arm64
- Node: v26.15.1
- Inference endpoint: OlliteRT Beta `127.0.0.1:8000/v1`
- Model: `Gemma-4-E4B-it` thinking-OFF
- `timeout_ms`: `240000`
- Verified against frozen `src/` (`zylo-core` at `c573d9e`) and frozen `zylo-dev/src/ipc.ts` (`e511fbf`) — both zero diff at HEAD.
- Test suite: 277/277 passing, 86 suites, 0 failures.
- Report source: `./soak-20.json` (real on-device run, copied verbatim to `zylo-dev/reports/m0-soak-20-android-gemma4.json`).

## Telemetry

| Field | Value |
|---|---|
| status | PASS |
| honest_status | ON_DEVICE_ANDROID_TERMUX_RECORDED |
| on_device_verified | true |
| mode | real_endpoint |
| turns_requested | 20 |
| turns_completed | 20 |
| turns_failed | 0 |
| last_completed_turn | 20 |
| resumed_from_turn | null |
| resume_count | 0 |
| total_tokens_used | 56731 |
| latency_ms min | 29482 |
| latency_ms p50 | 44080 |
| latency_ms p95 | 62145 |
| latency_ms max | 89244 |
| latency_ms mean | 47486.15 |
| memory_rss_mb start | 67.02 |
| memory_rss_mb peak | 67.02 |
| memory_rss_mb end | 29.61 |
| memory_rss_mb delta | -37.41 |
| thermal start_max_c | null |
| thermal peak_max_c | null |
| thermal end_max_c | null |
| thermal zones_sampled | 0 |
| base_map_immutable | true |
| observer_violations | 0 |
| canon_violations_rejected | 0 |
| thinking_blocks_observed | false |
| thinking_blocks_stripped | 0 |
| thinking_chars_stripped | 0 |
| rate_limit_429_count | 0 |
| errors | [] |
| thinking_params_sent | false |
| environment platform | android |
| environment arch | arm64 |
| environment is_android_termux | true |

Thermal fields are null because the non-root Android device has no readable `/sys/class/thermal` zones.

## Raw prose excerpts

None available. The `soak-20.json.state/` directory stores turn metadata only (`checkpoint.jsonl`, `state.json`, profiles, and the world scaffold). The `current_report/`, `episodes/`, and `memories/` directories are empty. No generated turn prose exists on disk in this folder, so no verbatim excerpts are included.

## Caveats

a) Soak length adjusted from 100 to 20 turns due to ~45–60s/turn real phone inference time. `--turns` remains configurable to 50/100/500.

b) `soak-20.json.state/checkpoint.jsonl` retained 20 records from a prior aborted attempt (turns 1–8 ok, turns 9–20 `fetch failed` when OlliteRT dropped). `resume=false` kept `soak-20.json` strictly scoped to the clean 20/20 run; prior-attempt records were not counted in the report.

c) User-reported Thinking-ON stress-test caveat (source file removed): 10/15 ok (92–193s/turn), 5x 240s timeouts (33%), and raw-prose vector echo plus token stuttering (`"the the the"`) when approximately four full ~500-word raw turns (~3.2k tokens) were injected back into context. Documents why crystallized PCM summaries and episodes matter for small local models.

d) WebView/Doze foreground-service soak remains tracked separately in M2 (T5); CLI soak does not substitute for WebView lifecycle testing.
