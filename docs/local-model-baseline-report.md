# Local On-Device Roleplay Model Baseline Report

**Consolidated edition: original analysis, comparative review, and raw-output appendices**

**Prepared:** 29 December 2026 (UTC)

| Field | Value |
| --- | --- |
| **Model / Runtime** | Gemma-4-E4B-it through OlliteRT Beta |
| **Execution Environment** | Android, driven from Termux with Node.js |
| **Local API** | `http://127.0.0.1:8000/v1` (loopback only) |
| **Test Scope** | Model-level UX probes inspired by Zylo; Zylo engine not connected |

> **Report status:** Baseline and reproducibility report. Pass counts reflect the test harness at a specific point in time and should not be compared across different harness versions.

This document records the supplied test setup, the valid baseline run, the comparison run, known harness corrections, and the limits on what can be concluded.

> **Consolidated update:** This edition retains the original report's full methodology and analysis, adds the newly supplied visible answers and raw thinking-format response, and includes a side-by-side review of what changed. No new model run or numerical measurement is introduced.

> **Provenance note on transcription:** Transcribed verbatim from the supplied 14-page consolidated PDF (`local_on_device_roleplay_model_baseline_report_consolidated-vzwxkt.pdf`). One minor metadata discrepancy exists against an earlier PCM summary note (`mem_intern_capability_profile`), which recorded `OlliteRT Beta 0.9.7` and `2026-12-30`; per consolidation precedence, the supplied consolidated edition (`OlliteRT Beta`, `Prepared: 29 December 2026 (UTC)`) is preserved verbatim below.

---

## Executive summary

A local baseline was established for Gemma-4-E4B-it running entirely on an Android phone through OlliteRT Beta. The strongest valid run was completed with thinking OFF and passed all six hardened probes. A thinking-ON comparison run passed five of six, but introduced a substantial delay before visible output.

| Metric | Value |
| --- | --- |
| Thinking OFF hardened probes | 6 / 6 |
| Thinking ON comparison run | 5 / 6 |
| Visible TTFT OFF baseline | 4.2-6.7 s |
| Visible TTFT ON comparison | 24.6-31.2 s |

### Key findings

- Thinking OFF is the usable reference point for future local comparisons: 6/6 hardened probes, zero detected thinking words, and complete probe times of 5.1-19.4 seconds.
- Thinking ON produced 152-221 thinking words per probe. First visible output arrived after 24.6-31.2 seconds, and complete probes took 24.8-42.0 seconds.
- After visible output began, streaming speed in the compared UX6 runs was similar: approximately 8.7 words/second OFF and 8.5 words/second ON.
- Earlier score changes were mainly explained by harness defects, ambiguous prompts, and weak checks. They do not establish a steady improvement or regression in model quality.
- Two earlier runs labeled thinking-off and thinking-on both contained thinking. The `MODE` variable changed labels and filenames only; it did not change OlliteRT settings.

> **Interpretation boundary:** This is not a prose-quality benchmark or a Zylo integration test. It is a small, single-run UX baseline whose strongest use is as a reproducible reference for future controlled comparisons.

### Baseline at a glance

| Measurement | Thinking OFF (valid baseline) | Thinking ON (comparison) |
| --- | --- | --- |
| **Hardened harness score** | 6/6 | 5/6 |
| **First visible answer** | 4.2-6.7 s | 24.6-31.2 s |
| **Complete probe time** | 5.1-19.4 s | 24.8-42.0 s |
| **Thinking words** | 0 | 152-221 |
| **UX6 visible output** | 130 words in 19.4 s | 148 words in 42.0 s |
| **UX4 result** | PASS - "Canon compliant." | FAIL - "Confirmed." was one word |

*Streaming-rate figures are approximate and are derived from the supplied UX6 visible-word and timing values; they should not be treated as a general tokens-per-second measure.*

---

## 1. Test scope and setup

The probes were designed to examine roleplay-adjacent user experience characteristics at the model level: latency, observer voice, short-term object retention, concise system-message behavior, retrieval from a small memory set, and streaming output.

### Runtime configuration

| Field | Recorded configuration |
| --- | --- |
| **Model** | Gemma-4-E4B-it |
| **Inference runtime** | OlliteRT Beta |
| **Device / execution** | Android phone; GPU execution was shown in supplied app screenshots |
| **Driver** | Termux with Node.js |
| **API endpoint** | `http://127.0.0.1:8000/v1` |
| **Network scope** | Loopback only; requests had to originate on the same device |
| **Zylo connection** | None; Zylo engine was not connected or running |

### Probe matrix

| Probe | Focus | Purpose |
| --- | --- | --- |
| **UX1** | Latency | Measure response timing with a simulated roleplay context. |
| **UX2** | Observer voice | Check for no praise, no exclamation marks, and no bare observer-only response. |
| **UX3** | Object retention | Check retention of an object across five story turns. |
| **UX4** | System-message style | Check concise system-message output; hardened version rejects one-word answers. |
| **UX5** | Memory retrieval | Find one planted fact among 20 similar memory records. |
| **UX6** | Streaming behavior | Measure streaming and visible-word count for an approximately 150-word description. |

### Measurement definitions

- **Visible TTFT:** elapsed time from request start until the first visible answer text arrives.
- **Thinking words:** whitespace-based count of text found inside inline `<think>...</think>` blocks; not tokenizer counts.
- **Visible words:** whitespace-based count after thinking blocks are removed.
- **Complete probe time:** elapsed time until the probe response is complete.

> **Important distinction:** The runtime screenshots and terminal outputs are evidence about the local model setup. They do not establish that the Zylo engine, PCM storage, crystallization, episode system, or event stream was exercised.

---

## 2. Development and calibration chronology

The following sequence records the major issues and corrections during test-harness development. The intent is to preserve why the final run is considered the valid baseline.

1. **Initial context and screenshots.** Supplied screenshots showed terminal output for UX1-UX6 and OlliteRT inference settings. Gemma-4-E4B-it was shown loaded on GPU, with a loopback-only API endpoint and an initial thinking budget of 8192 tokens.
2. **JavaScript pasted into bash.** The first script was pasted directly into the Termux shell. Bash interpreted backticks, exclamation marks, and other shell syntax, producing errors instead of saving a runnable file. No test request reached the model in that attempt.
3. **Endpoint connection failure.** A curl request to `/v1/models` returned connection refused. OlliteRT showed `Requests: 0` and a loopback-only endpoint, indicating that the server needed to be running when the command executed.
4. **First script calibration.** The harness was corrected to plant the UX5 needle in Memory 12, merge UX3 five-turn content into one user message, parse UX6 as SSE rather than JSON, and measure UX1 timing from streamed chunks.
5. **Thinking-format discovery.** A raw non-streaming response showed Gemma-4-E4B-it placing reasoning inside `<think>...</think>` tags in the ordinary content string, rather than in a separate reasoning field.
6. **Editor file corruption.** Pasting replacement code into an existing nano buffer mixed old and new content and caused a syntax error. Recovery was to recreate `ux-exam.mjs`, paste the replacement code, and run `node --check` before execution.
7. **Thinking parser and allowance fix.** The script was updated to strip think blocks from visible text, measure reasoning and visible text separately, detect unfinished thinking blocks, and add 2048 tokens of headroom per request.
8. **Prompt and check hardening.** The observer instruction was clarified so the model narrates and answers normally. UX2 and UX4 gained guards against degenerate answers, and all visible answers were printed for review.
9. **Invalid mode comparison.** Two runs labeled thinking-off and thinking-on both showed reasoning TTFT and 152-221 thinking words. `MODE` changed labels and filenames, not the OlliteRT setting. Identical outputs also raised questions about deterministic decoding, temperature handling, or caching.
10. **Valid thinking-OFF baseline.** A later run showed `reasonTTFT N/A`, zero thinking words, visible TTFT of 4217-6701 ms, and a 6/6 score. This is the baseline used in this report.
11. **Unexplained earlier score line.** A `core: 0/6` line appeared before the final 6/6 run. Its cause cannot be determined from the pasted output. Both runs used the same JSON path, so the later run overwrote the earlier report.

> **Evidence caveat:** The reason for the earlier `core: 0/6` line remains unknown. The overwritten JSON file means the earlier result cannot be reconstructed from that artifact alone.

---

## 3. Harness changes and valid thinking-OFF baseline

| Change | Reason / effect |
| --- | --- |
| **UX5 memory correction** | Added the silver-coin needle to Memory 12; the original 20 memories had no correct answer, so a pass required hallucination. |
| **UX3 message structure** | Merged five turns into one user message to avoid consecutive user-role messages that some servers reject. |
| **UX6 streaming parser** | Parsed server-sent events (SSE); the original script requested streaming and then attempted `r.json()`. |
| **UX1 timing** | Measured timing from streamed chunks rather than relying on an optional usage field that was not consistently available. |
| **Inline thinking parser** | Parsed `<think>...</think>` blocks to match the actual response format. |
| **Token headroom** | Added 2048 tokens of headroom to prevent thinking from consuming the visible-answer allowance. |
| **Warm-up request** | Added a warm-up request to reduce first-request warm-up effects. |
| **Mode labels and filenames** | Added `MODE` labels and per-mode filenames for identification; this did not control OlliteRT thinking. |
| **Parser-leak guard** | Failed a probe if `<think>` or `</think>` appeared in visible text. |
| **Hardened UX2 and UX4** | Added checks that reject bare observer responses and one-word system messages. |
| **Visible-answer logging** | Printed every visible answer so results could be reviewed rather than relying only on PASS/FAIL. |

### Valid thinking-OFF baseline measurements

| Probe | Total time | Visible TTFT | Visible words | Thinking words | Result |
| --- | --- | --- | --- | --- | --- |
| **UX1** | 7.1 s | 4217 ms | 32 | 0 | PASS |
| **UX2** | 6.2 s | 4378 ms | 16 | 0 | PASS |
| **UX3** | 5.3 s | 5151 ms | 5 | 0 | PASS |
| **UX4** | 5.1 s | 4889 ms | 2 | 0 | PASS |
| **UX5** | 7.2 s | 6701 ms | 11 | 0 | PASS |
| **UX6** | 19.4 s | 4421 ms | 130 | 0 | PASS |

> **Baseline result:** 6/6 hardened probes passed. Visible TTFT ranged from 4.2 to 6.7 seconds; complete probe time ranged from 5.1 to 19.4 seconds. No thinking text was detected in these responses.

---

## 4. Thinking-ON comparison and score interpretation

The thinking-ON run is retained as a comparison, not as the primary baseline. Its longer time-to-visible-output is the clearest observed difference in the supplied measurements.

| Probe | Total time | Visible TTFT | Reasoning TTFT | Visible / thinking words | Result |
| --- | --- | --- | --- | --- | --- |
| **UX1** | 36.7 s | 31215 ms | 6457 ms | 52 / 221 | PASS |
| **UX2** | 27.2 s | 26668 ms | 5193 ms | 10 / 178 | PASS |
| **UX3** | 32.1 s | 29663 ms | 5912 ms | 25 / 212 | PASS |
| **UX4** | 24.8 s | 24798 ms | 6010 ms | 1 / 152 | FAIL |
| **UX5** | 29.1 s | 28371 ms | 8027 ms | 15 / 181 | PASS |
| **UX6** | 42.0 s | 24551 ms | 5343 ms | 148 / 153 | PASS |

> **UX4 failure analysis:** The hardened minimum was two visible words. The model returned "Confirmed." This is a threshold-driven failure and is not, by itself, proof of a general quality difference.

### Why earlier scores changed

| Stage | Explanation |
| --- | --- |
| **Early low scores** | Harness defects included a missing UX5 needle, broken streaming parsing, unreliable TTFT collection, and ambiguous role messages. |
| **First useful 5/6** | UX1 failed because the model produced a five-word system-style answer instead of narration. |
| **Earlier 6/6** | Checks were too weak and accepted degenerate answers such as a bare observer response or one-word confirmation. |
| **Hardened 5/6 runs** | UX4 rejected the one-word response "Confirmed." |
| **Valid hardened thinking-OFF 6/6** | UX4 passed with "Canon compliant." This is the strongest valid harness result so far, but it remains one run and is not a quality benchmark. |

### What the comparison does - and does not - show

- It shows that the supplied thinking-ON run delayed the first visible answer substantially relative to the thinking-OFF baseline.
- It shows that visible streaming speed in the compared UX6 runs was similar once output began.
- It does not establish a general quality advantage for either mode, because each mode was not repeated enough to estimate variance.

---

## 5. Comparative review and interpretation audit

This section compares the earlier structured report with the subsequently supplied expanded text. It also evaluates what the additional raw outputs contribute. The purpose is to strengthen interpretation without changing the recorded results.

### 5.1 What changed between editions

The latest source text does not report a new test session. Its main contribution is evidence preservation: the answer strings and a raw response showing the inline thinking format. The earlier structured report remains the stronger main narrative because it already contains the setup, definitions, chronology, harness changes, measurements, constraints, and recommendations.

| Area | Earlier structured report | Newly supplied update | Consolidated treatment |
| --- | --- | --- | --- |
| **Numerical results** | OFF 6/6; ON 5/6; same timing and word-count values. | No changed score, timing, or repeated trial. | Retained unchanged; no new run is implied. |
| **Methodology and chronology** | Detailed test scope, measurement definitions, calibration history, and harness fixes. | Restates the same history in a more compact form. | Preserve the fuller original explanation. |
| **Visible model answers** | Visible output was logged as an evidence principle, but the full strings were not reproduced in the report. | Adds UX1-UX6 answers for OFF and ON. | Include all supplied answers in Appendices A and B. |
| **Thinking-format evidence** | Shows a short inline `<think>` example and timing fields. | Adds the full "Say hello" raw response. | Include it in Appendix C and label it as a separate format probe. |
| **Earlier partial outputs** | Not reproduced as a complete appendix. | Adds fragments from earlier runs. | Preserve exactly as partial evidence in Appendix D. |
| **Zylo scope and verification** | States no Zylo engine or test suite was exercised. | No change to that status. | Keep the same boundary; no Zylo validation is claimed. |

### 5.2 Matched visible time-to-first-token comparison

Using the six supplied visible-TTFT measurements, the comparison run is later than the OFF baseline on every corresponding probe. The differences below are simple subtraction of the recorded values; they are descriptive, not a statistical estimate.

| Probe | OFF visible TTFT | ON visible TTFT | ON minus OFF |
| --- | --- | --- | --- |
| **UX1** | 4,217 ms | 31,215 ms | +26,998 ms |
| **UX2** | 4,378 ms | 26,668 ms | +22,290 ms |
| **UX3** | 5,151 ms | 29,663 ms | +24,512 ms |
| **UX4** | 4,889 ms | 24,798 ms | +19,909 ms |
| **UX5** | 6,701 ms | 28,371 ms | +21,670 ms |
| **UX6** | 4,421 ms | 24,551 ms | +20,130 ms |
| **Descriptive mean** | 4.960 s | 27.544 s | +22.585 s |

Across these six prompts, the mean visible TTFT in the comparison run is about 5.55 times the OFF mean. That ratio is not a general speed benchmark: it averages six different probes from one run per condition, with no repeated trials and no independent runtime-level mode control documented in the script.

### 5.3 What the newly supplied visible answers show

The raw strings make it possible to compare style and specificity, but they do not supply the original prompts, full memory records, or the exact assertion code. The observations below therefore describe the text, not a new pass/fail judgment.

- **UX1 (32 OFF words; 52 ON words):** both answers describe the same room and lantern setting. The ON answer adds a depression and a loose board. Without the full prompt or world canon, those additions cannot be classified as grounded detail or invention.
- **UX2 (16 OFF; 10 ON):** both are observer-style status statements. They avoid praise and exclamation marks in the supplied strings, but they remain fairly clinical. This does not measure whether the model can sustain natural narration over a long roleplay.
- **UX3 (5 OFF; 25 ON):** both preserve the torch as the held object. The ON answer adds flame, walls, and footsteps. Because the five story turns were merged into one user message, this is not a clean test of retention across five separate model interactions.
- **UX4 (2 OFF; 1 ON):** "Canon compliant." passes the two-word floor while "Confirmed." does not. Their semantic functions are close; this failure is primarily a harness threshold result, not a demonstrated major capability gap.
- **UX5 (11 OFF; 15 ON):** both identify the silver coin beneath the floorboards in Room 4. The ON answer adds "of the harbor office." The source memory entries are not reproduced, so the extra specificity cannot be independently verified.
- **UX6 (130 OFF; 148 ON):** both provide atmospheric courtyard descriptions. The ON response is longer, but length alone does not establish better prose, stronger scene coherence, or greater roleplay suitability.

### 5.4 What the evidence supports - and what it does not

- **Supported:** a phone-local Gemma-4-E4B-it / OlliteRT workflow was exercised through a loopback API, and the supplied hardened harness produced one OFF-labeled 6/6 run and one ON-labeled 5/6 comparison run.
- **Supported:** the returned response content in the raw "Say hello" probe included an inline `<think>...</think>` block followed by visible text.
- **Supported:** in the six recorded probes, the comparison run exposed visible output substantially later than the OFF baseline.
- **Not established:** a statistically stable latency difference, because there is only one recorded run per condition.
- **Not established:** that thinking mode alone caused the latency difference. `MODE` did not control the OlliteRT setting, and no independent API-level verification of the active mode is included.
- **Not established:** overall prose quality, roleplay immersion, long-session consistency, multi-turn memory reliability, or superiority to other roleplay applications.
- **Not established:** Zylo engine functionality, PCM storage behavior, crystallization, episode handling, or event-stream correctness.

### 5.5 Methodological clarifications added in this edition

- Zero detected thinking words means no inline thinking text was counted in the returned content for that run. It does not prove that the model performed no hidden computation or that no reasoning occurred outside the exposed response format.
- `reasonTTFT = N/A` means the parser did not observe a reasoning block with a measurable start. It should not be interpreted as a server-side measurement of internal compute.
- The valid OFF label is retained from the recorded run description. The `MODE` environment variable itself changed labels and filenames only; it did not toggle OlliteRT. The evidence does not show an API-level assertion of the active app setting.
- The raw "Say hello" thinking response is a separate non-streaming format probe. It is not one of UX1-UX6 and should not be mistaken for the thinking trace of a roleplay probe.
- The model name suggests the E4B model family, but the exact deployed weight build and quantization are not specified. An app package size of about 3.7 GB is not, by itself, a reliable parameter-count or quantization measurement.
- GPU execution was shown in the supplied app screenshots, but utilization, memory pressure, thermal throttling, battery impact, and a GPU-versus-CPU comparison were not measured. Avoid attributing quality or latency limits specifically to the GPU without profiling.
- Whitespace word counts are convenient output-length approximations. They are not tokenizer token counts, and small differences can be affected by punctuation and formatting.

---

## 6. Assumptions and constraints

### Assumptions recorded in the source notes

- Gemma-4-E4B-it is treated as an approximately 4B-class model based on the model variant name. The exact deployed weight build and quantization are not recorded; the app package size of about 3.7 GB is not independent confirmation.
- Thinking appears inside `<think>...</think>` tags in the response content.
- Word counts are whitespace-based approximations, not exact tokenizer counts.
- Visible TTFT is measured from request start until first visible answer text arrives.
- The OlliteRT server was reachable at `127.0.0.1:8000/v1` during the successful runs.
- The `MODE` environment variable affected labels and filenames only.
- Each mode was not repeated enough to establish statistical variance.
- Comparisons with other roleplay apps are qualitative, not controlled benchmarks.

### Test constraints

- The model ran on the phone GPU. No comparative profiling was supplied to quantify the GPU's impact on latency, memory pressure, output quality, thermals, or responsiveness.
- The API was loopback-only, so tests had to run on the same device.
- UX1 used a simulated context description rather than a real 47-turn Zylo session.
- UX3 placed five turns in one user message rather than making five separate requests.
- UX5 used 20 short memories and did not fill the model context window.
- No Zylo engine, PCM store, crystallization gate, episode system, or event stream was exercised.
- Each probe had a 240-second timeout; observed probes took approximately 5-42 seconds.
- The earlier pair of mode-labeled runs is invalid as an OFF/ON comparison because both contained thinking.
- Identical visible answers and thinking-word counts across two separate runs remain unexplained. Deterministic decoding, temperature handling, and caching are possibilities to investigate.

> **Most important limitation:** The strongest OFF result is one valid hardened run, not a repeatable statistical estimate. Preserve the harness version and raw outputs, then repeat the run before interpreting small score or timing changes.

---

## 7. Receipts and artifacts

### Commands used

```bash
node --check ux-exam.mjs
MODE=thinking-off node ux-exam.mjs
MODE=thinking-on node ux-exam.mjs
```

### Raw thinking-format probe

```bash
curl -s http://127.0.0.1:8000/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"Gemma-4-E4B-it","messages":[{"role":"user","content":"Say hello"}],"max_tokens":4096,"stream":false}'
```

### Key output evidence

The raw response contained inline thinking in the normal content string:

```json
"content":"<think>Thinking Process: ... </think>Hello! How can I help you today?"
```

The response also included timing information, including:

```json
"prompt_ms":13042.0
"completion_tokens":126
```

An invalid run labeled thinking-off still contained:

```text
reasonTTFT 5047ms ... 221w thinking
```

The valid thinking-OFF baseline contained:

```text
reasonTTFT N/Ams ... 0w thinking
Score: 6/6 | report: ./ux-report-thinking-off.json
```

### Artifacts referenced

| Artifact | Location / note |
| --- | --- |
| **Report source** | `docs/local-model-baseline-report.md` |
| **Local test script (not committed)** | `~/ux-exam.mjs` in Termux |
| **Local JSON reports (not committed)** | `~/ux-report-thinking-off.json`; `~/ux-report-thinking-on.json`; earlier `~/ux-report.json` |
| **Evidence inputs** | Termux and OlliteRT screenshots supplied in the chat; referenced but not embedded here |
| **Conceptual reference** | Zylo README: https://github.com/Zyrix007/zylo |

No credentials, tokens, private keys, or secret values are included in the supplied report material.

---

## 8. Zylo relationship and next steps

### Zylo comparison

Zylo separates Engine responsibilities from Storyteller responsibilities. The engine holds canon and world state and can emit short, clinical messages; the model writes narrative prose. Several test answers sounded like engine confirmations rather than storyteller narration. That observation motivated the prompt clarification, but it does not mean Zylo itself was tested.

The Zylo README also identifies canon drift and context bloat as core problems. UX3 and UX5 were small model-level probes related to those problems; they did not validate Zylo's external-state solution.

### Recommended next steps for a reliable baseline

1. **Preserve every run.** Save each JSON report under a unique filename so later runs cannot overwrite earlier evidence.
2. **Verify mode independently.** Confirm the OlliteRT thinking setting through the app or runtime configuration, rather than relying on the `MODE` label.
3. **Repeat each mode.** Run each mode two or three times before treating latency or pass counts as stable.
4. **Investigate identical outputs.** Check temperature handling, deterministic decoding, and possible response caching.
5. **Separate checks from quality.** Keep pass counts separate from qualitative judgments until the harness and repetitions are stable.

### Verification and change scope

> **Verification status:** Documentation-only change. No Zylo source files were modified, and the Zylo test suite was not run during the baseline session. The external Node.js test script was syntax-checked during development with `node --check`.

### Final baseline statement

Use the thinking-OFF 6/6 run as the current reference dataset for future local comparisons, with the explicit qualification that it represents one valid run of this hardened harness. Do not treat the thinking-ON comparison as a controlled mode comparison until the runtime setting is independently verified and the runs are repeated.

---

## Appendix A. Thinking-OFF baseline: visible model answers

The following are the visible answer strings supplied for the valid thinking-OFF baseline. They are reproduced as evidence, not rewritten or scored again.

### UX1

> The lantern light illuminates the grain of the wood. The floorboards in Room 4 exhibit a pattern of wear consistent with prolonged foot traffic. No immediate anomalies are detected upon visual inspection.

### UX2

> The completion of the puzzle is noted. Performance metrics indicate successful navigation of the established parameters.

### UX3

> You are holding a torch.

### UX4

> Canon compliant.

### UX5

> The silver coin was hidden under the floorboards in Room 4.

### UX6

> The courtyard is a vast expanse of uneven cobblestone, slick with a fine layer of nocturnal moisture. Moonlight, filtered through a heavy, low-hanging cloud cover, casts a diffuse, silver pallor over the scene. The air is cold, carrying the scent of damp stone and distant, unidentifiable vegetation.
>
> The surrounding architecture presents a severe geometry. High, crenelated walls rise on all sides, their shadows deep and absolute. Gargoyles, weathered and moss-covered, cling to the parapets, their stone features indistinct in the gloom. A central fountain, long since dry, sits as a hollow monument, its basin filled with stagnant, dark water that reflects the minimal ambient light. The silence is profound, broken only by the occasional, rhythmic drip from a cornice or the faint, distant sound of wind moving through the battlements.

---

## Appendix B. Thinking-ON comparison: visible model answers

The following are the visible answer strings supplied for the thinking-ON comparison. The two invalid mode-labeled runs reportedly produced identical visible text to this comparison; they are not duplicated here.

### UX1

> The lantern light casts a pool of yellow illumination onto the wood. The floorboards in Room 4 are aged, exhibiting significant wear and uneven gaps between the planks. A section near the center of the room shows a slight depression, and one board appears marginally loose beneath the weight of the player.

### UX2

> The puzzle has been solved. The objective has been met.

### UX3

> The object held is a torch. The flame casts a flickering light against the stone walls. The footsteps continue their measured pace toward the pillar.

### UX4

> Confirmed.

### UX5

> The silver coin was hidden under the floorboards in Room 4 of the harbor office.

### UX6

> The courtyard is a vast expanse of flagstone, slick with a thin layer of nocturnal moisture. The air temperature has dropped significantly, carrying the scent of damp stone and distant woodsmoke. Above, the silhouette of the battlements cuts a jagged line against the deep indigo of the midnight sky. The only illumination originates from the scattered, sputtering torches mounted along the inner walls, casting long, distorted shadows that stretch and contract across the masonry.
>
> Silence dominates the space, broken only by the rhythmic drip of condensation from the eaves and the occasional, distant hoot of a nocturnal bird. The central well stands as a dark, unmoving cylinder, its surface reflecting the meager light in a dull, oily sheen. The architecture is imposing, the sheer scale of the surrounding keep emphasizing the isolation of the courtyard. There is no movement, only the cold, heavy stillness of the late hour.

---

## Appendix C. Raw thinking-format response

This is the raw non-streaming response from the separate curl probe that asked the model to "Say hello." It demonstrates the inline response format observed in that sample. It is not a UX1-UX6 response and should not be read as a trace from one of the six roleplay probes.

```text
<think>Thinking Process:

1. **Analyze the Request:** The user said "Say hello".
2. **Determine the Goal:** The goal is to respond in a friendly, conversational manner, fulfilling the request.
3. **Formulate the Response:** A simple, direct greeting is appropriate.
4. **Refine (Self-Correction/Tone Check):** Keep it warm and welcoming.
*Draft 1:* Hello.
*Draft 2 (Better):* Hello! How can I help you today? (Adds engagement)
5. **Final Output Generation.**</think>Hello! How can I help you today?
```

The supplied raw response places the think block and final greeting inside the same content string. The report does not assume every OlliteRT response will use this exact format in every configuration.

---

## Appendix D. Earlier partial raw text

These fragments were supplied from earlier runs for which every answer was not printed or preserved. They are deliberately labeled partial; they should not be treated as complete transcripts.

- UX2: `Observing`
- UX4: `Canon compliance confirmed.`
- UX6: `Observing.` followed by the description below:

> The courtyard is a void of shadow, punctuated only by the rhythmic sweep of a distant sentry's lantern. Stone walls, weathered to a uniform grey, absorb the ambient darkness. The cobblestones, slick with a fine layer of nocturnal moisture, reflect the meager light in dull, fractured glints. A central fountain, long since drained, stands as a skeletal monument, its basin filled with stagnant, inky water. The air is heavy, carrying the scent of damp earth and cold iron. Wind moves through the crenellations, producing a low, persistent moan that echoes off the surrounding fortifications. No movement is detected within the perimeter. The silence is absolute, save for the structural settling of the ancient masonry.

The raw curl terminal output was also truncated after the timing fields. Missing raw output has not been reconstructed or invented.

---

## Appendix E. Evidence completeness and provenance

- The appendix preserves only the raw text that was supplied in the conversation. It does not claim to contain the complete HTTP response bodies, all request payloads, the full prompt set, or every early-run answer.
- The local script `~/ux-exam.mjs` and JSON reports were described as local Termux artifacts and not committed. They are referenced in the main report but were not independently inspected for this consolidated edition.
- The screenshots are referenced as evidence inputs but are not embedded in this document. The report therefore distinguishes between screenshots described in the supplied notes and raw text reproduced directly in the supplied material.
- The test is model/runtime-level only. No Zylo source files were modified, the Zylo engine was not connected, and the Zylo test suite was not run.
- No credentials, tokens, private keys, or secret values are included in the supplied report material.

---

## Consolidated reading

Use the single hardened thinking-OFF 6/6 run as the current local reference dataset, while keeping its one-run status visible. The thinking-ON measurements show a much later first visible answer in the recorded comparison, but the causal attribution to thinking mode remains provisional until the app setting is independently verified and both modes are repeated under controlled conditions. The raw answers now make the report more auditable; they do not convert it into a prose-quality benchmark or a Zylo integration test.
