# Zylo Eye — Runtime Payload Profiles, Loopback CORS, and Size Notes

Status: Lane A contract (`task_p2_m1_eye_web_ui`).
Zero runtime dependencies. Zero edits to frozen `zylo-core` (`c573d9e`) or `zylo-dev/src/ipc.ts` (`e511fbf`).

## 1. Per-Runtime Streaming Payload Profiles (Amendment A1)

`apps/eye/src/adapters/sse-client.ts` adapts `zylo-bridge`'s `buildOpenAiPayload(...)` (zero forked message formatting) to each runtime's exact contract. It never blanket-sends LiteRT-LM sampler fields to OpenAI or OFM endpoints.

| Profile ID | Target Runtime | Default Path | Stream | Token Limit Field | `top_k` / `seed` Sent by Default | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `litert_lm` | LiteRT-LM / OlliteRT serve | `/v1/chat/completions` | `true` (SSE) | `max_completion_tokens` (default `1024`) | Yes (`top_k > 1` enforced, default `40`; `seed`, default `42`) | Avoids upstream LiteRT-LM `0.11.0` GPU greedy-sampler bug (`#2080`). `stripThinkingControlParams` enforced; no `max_tokens`. |
| `openai_ofm` | OpenAI / OFM gateway | `/v1/chat/completions` | `true` (SSE) | `max_tokens` (if supplied) | No (`allowGatewaySamplerFields: true` required if gateway documents support) | Never sends `top_k` or `seed` by default. |
| `ollama` | Ollama chat API | `/api/chat` | `true` (NDJSON) | `options.num_predict` | Yes (nested under `options.{top_k,seed,temperature,num_predict}`) | No top-level `temperature`, `max_tokens`, `top_k`, or `seed`. |
| `llama_cpp` | llama.cpp server | `/v1/chat/completions` | `true` (SSE) | `n_predict` | Yes (when supplied) | Flat payload with `stripThinkingControlParams` enforced; no `max_tokens`. |

### Reused `zylo-bridge` Helpers (Amendment A2)

Imported strictly via `<script type="importmap">` in `apps/eye/index.html` (`"zylo-core": "../../dist/index.js"`, `"zylo-bridge": "../../zylo-dev/dist/bridge.js"`):

- `buildOpenAiPayload`
- `stripThinkingControlParams`
- `FORBIDDEN_LOCAL_THINKING_PARAMS`
- `stripInlineThinking`
- `redactSecrets`
- `validateRendererConfig`
- `buildBaseMapVectorDocs`, `openMemoryVectorStore`, `openIndexedDbVectorStore`, `openOpfsVectorStore`

`StreamingThinkStripper` provides chunk-safe incremental stripping and is parity-tested against `stripInlineThinking` on assembled text (including chunk splits, nested blocks, orphan closing tags, and unclosed trailing `<think>`).

## 2. Per-Runtime Loopback CORS Matrix

| Runtime | Default Loopback URL | Browser Origin CORS | Recommended Setup |
| --- | --- | --- | --- |
| OlliteRT / LiteRT-LM serve | `http://127.0.0.1:8000` | Verify `Access-Control-Allow-Origin` on target build; vary by version | If browser blocks CORS, launch `dev-server.mjs --proxy-target http://127.0.0.1:8000` and target `/proxy/v1/chat/completions` (dev only). In Tauri (M2), Rust host loopback avoids browser CORS. |
| OFM Gateway | `http://127.0.0.1:18900` or `18899` | Loopback gateway may omit browser CORS headers | Use `dev-server.mjs --proxy-target http://127.0.0.1:18900` in browser dev, or native HTTP transport in Tauri. |
| Ollama | `http://127.0.0.1:11434` | Controlled via `OLLAMA_ORIGINS` (e.g., `http://127.0.0.1:4173`) | Set `OLLAMA_ORIGINS` explicitly for loopback origin, or use `dev-server.mjs --proxy-target http://127.0.0.1:11434`. |
| llama.cpp `llama-server` | `http://127.0.0.1:8080` | Depends on build/flags | Use `dev-server.mjs --proxy-target http://127.0.0.1:8080` during web-only development. |

## 3. Dev-Only Same-Origin Loopback Proxy

`apps/eye/dev-server.mjs` is a Node 22 dev-only helper. It is never imported by `apps/eye/src/`, never emitted into `apps/eye/dist/`, and excluded from Tauri APKs (enforced by `zylo-dev/scripts/audit-core-node-imports.mjs`).

```bash
# Build core, bridge, and eye first:
npm run build
npx tsc -p apps/eye/tsconfig.json

# Serve apps/eye with same-origin proxy to local OlliteRT:
node apps/eye/dev-server.mjs --port 4173 --proxy-target http://127.0.0.1:8000
```

Security invariants:
- Binds strictly to `127.0.0.1`.
- `--proxy-target` accepts `http://` loopback hosts (`127.0.0.1`, `localhost`, `[::1]`) only.
- Static serving restricted to `apps/eye/`, `dist/`, and `zylo-dev/dist/`.
- Refuses serving `apps/eye/dev-server.mjs`.
- Never logs `Authorization` headers or API keys.

## 4. Measured Prefill & Silent-Thinking Timing

Aligned with `zylo-dev/reports/M0_ON_DEVICE_SOAK.md` (`d6746b2`):
- Local prefill baseline: `11-18s` TTFB (display honest elapsed time only; zero synthetic progress bars).
- Silent-thinking pauses (`60-70s+`) are tolerated without freezing the UI; cancellation uses `AbortController`.
- Default local SSE timeout: `240_000 ms` (`DEFAULT_LOCAL_SSE_TIMEOUT_MS`). Default API SSE timeout: `120_000 ms`.

## 5. Blind Mode Authority (Amendment A3)

UI helpers in `apps/eye/src/adapters/store.ts` delegate directly to frozen `zylo-core` (`isBlindModeActive`, `evaluateBlindReveals`).
Source citation for Layer 2 (`1-6` sequential warning gates) and Layer 3 (condition-bound reveals): `mem_decision-blind-mode@v3` (`proj_a1da0261-612d-44ec-b7b0-540895d6b7a3`, enforced in `src/manifest/types.ts:218-219`, `src/manifest/validate.ts:576-614`, `src/world/blind.ts:233-277`). Zero invented gate semantics in UI.

## 6. T3 APK Size Budget Ledger

- Target release APK cap: `<= 25 MB` measured on the per-ABI **`arm64-v8a`** release APK (LTO + strip), not the universal APK.
- `apps/eye/` static asset cap (enforced by CI bundle-graph audit): `<= 1 MiB` uncompressed (`index.html`, `styles/**`, `dist/**/*.js`).
- `apps/eye/dev-server.mjs` is excluded from `apps/eye/dist/` and release bundles.
