/**
 * BYOM endpoint probe-before-claim adapter (`oq_ui_2`, B1/B2 compliant).
 *
 * - Single URL + optional memory-only API key input.
 * - Live `GET /models` probe with AbortController timeout.
 * - Detects LiteRT-LM serve routes and surfaces explicit sampler-divergence policy
 *   (`top_k > 1`, `temperature`, `seed`, `max_completion_tokens`).
 * - Never logs or retains raw API keys in errors or returned probe snapshots.
 */
import {
  isLoopbackHostname,
  isOfmGatewayUrl,
  redactSecrets,
  type FetchLike,
} from 'zylo-bridge';
import type { SseRuntimeProfileId } from './sse-client.js';
import type { NativeBridge } from '../native/bridge.js';
import { BYOM_PROBE_COPY } from '../ui/observer-copy-b.js';

export type ByomProbeStatus = 'unprobed' | 'probing' | 'hired' | 'rejected';

export interface ByomProbeInput {
  readonly baseUrl: string;
  readonly apiKey?: string;
  readonly vaultKeyRef?: string;
  readonly nativeBridge?: NativeBridge;
  readonly runtimeHint?: SseRuntimeProfileId;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly fetchFn?: FetchLike;
}

export interface ByomProbeResult {
  readonly status: 'hired' | 'rejected';
  readonly base_url: string;
  readonly models_url: string;
  readonly runtime: SseRuntimeProfileId;
  readonly is_loopback: boolean;
  readonly is_ofm_gateway: boolean;
  readonly models: readonly string[];
  readonly sampler_divergence_required: boolean;
  readonly sampler_policy_note: string | null;
  readonly http_status: number | null;
  readonly error_code: string | null;
  readonly message: string;
  readonly guidance: string | null;
  readonly elapsed_ms: number;
}

function normalizeBaseUrl(raw: string): { url: URL; modelsUrl: string } {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('INVALID_URL: Endpoint URL is required.');
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('INVALID_URL: Only http and https endpoint URLs are allowed.');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const modelsPath = cleanPath.endsWith('/models')
    ? cleanPath
    : cleanPath.endsWith('/v1')
      ? `${cleanPath}/models`
      : cleanPath.endsWith('/api')
        ? `${cleanPath}/tags`
        : `${cleanPath}/models`;
  const modelsUrl = `${parsed.origin}${modelsPath}`;
  return { url: parsed, modelsUrl };
}

function inferRuntime(url: URL, hint?: SseRuntimeProfileId): SseRuntimeProfileId {
  if (hint) return hint;
  const port = url.port;
  if (port === '8000') return 'litert_lm';
  if (port === '11434') return 'ollama';
  if (port === '8080') return 'llama_cpp';
  return 'openai_ofm';
}

function parseModelIds(body: unknown): string[] {
  if (typeof body !== 'object' || body === null) return [];
  const rec = body as Record<string, unknown>;
  const data = rec['data'];
  if (Array.isArray(data)) {
    return data
      .map((item) => (typeof item === 'object' && item !== null ? (item as Record<string, unknown>)['id'] : null))
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
  }
  const models = rec['models'];
  if (Array.isArray(models)) {
    return models
      .map((item) => {
        if (typeof item === 'string') return item;
        if (typeof item === 'object' && item !== null) {
          const r = item as Record<string, unknown>;
          return typeof r['name'] === 'string' ? r['name'] : typeof r['id'] === 'string' ? r['id'] : null;
        }
        return null;
      })
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
  }
  return [];
}

/**
 * Probes an endpoint with `GET /models` (or Ollama `/api/tags`) before claiming availability.
 */
export async function probeByomEndpoint(input: ByomProbeInput): Promise<ByomProbeResult> {
  const startedAt = Date.now();
  const secrets = input.apiKey ? [input.apiKey] : [];
  const fetchFn: FetchLike = input.fetchFn ?? globalThis.fetch;

  let parsedUrl: URL;
  let modelsUrl: string;
  try {
    const norm = normalizeBaseUrl(input.baseUrl);
    parsedUrl = norm.url;
    modelsUrl = norm.modelsUrl;
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err), secrets);
    return {
      status: 'rejected',
      base_url: input.baseUrl.trim(),
      models_url: '',
      runtime: input.runtimeHint ?? 'openai_ofm',
      is_loopback: false,
      is_ofm_gateway: false,
      models: [],
      sampler_divergence_required: false,
      sampler_policy_note: null,
      http_status: null,
      error_code: 'INVALID_URL',
      message: msg,
      guidance: BYOM_PROBE_COPY.econnrefused_guidance,
      elapsed_ms: Date.now() - startedAt,
    };
  }

  const runtime = inferRuntime(parsedUrl, input.runtimeHint);
  const loopback = isLoopbackHostname(parsedUrl.hostname);
  const ofm = isOfmGatewayUrl(parsedUrl.origin);
  const samplerDivergenceRequired = runtime === 'litert_lm';
  const ctrl = new AbortController();
  let timedOut = false;

  const onExtAbort = (): void => ctrl.abort(input.signal?.reason);
  if (input.signal) {
    if (input.signal.aborted) {
      return {
        status: 'rejected',
        base_url: parsedUrl.origin + parsedUrl.pathname.replace(/\/+$/, ''),
        models_url: modelsUrl,
        runtime,
        is_loopback: loopback,
        is_ofm_gateway: ofm,
        models: [],
        sampler_divergence_required: samplerDivergenceRequired,
        sampler_policy_note: samplerDivergenceRequired ? BYOM_PROBE_COPY.litert_note : null,
        http_status: null,
        error_code: 'ABORTED',
        message: 'Probe canceled by caller.',
        guidance: null,
        elapsed_ms: Date.now() - startedAt,
      };
    }
    input.signal.addEventListener('abort', onExtAbort, { once: true });
  }

  const timeoutMs = input.timeoutMs ?? 8_000;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          ctrl.abort(new Error('timeout'));
        }, timeoutMs)
      : null;

  try {
    if (input.nativeBridge?.isNative && !input.fetchFn) {
      const nativeHeaders: Record<string, string> = {
        Accept: 'application/json',
        ...(!input.vaultKeyRef && input.apiKey ? { Authorization: `Bearer ${input.apiKey}` } : {}),
      };
      const nativeResp = await input.nativeBridge.httpProbeEndpoint({
        url: modelsUrl,
        ...(input.vaultKeyRef ? { vaultKeyRef: input.vaultKeyRef } : {}),
        timeoutMs,
        headers: nativeHeaders,
      });
      if (nativeResp) {
        if (!nativeResp.ok) {
          const safe = redactSecrets(
            `HTTP ${nativeResp.status}${nativeResp.bodyPreview ? `: ${nativeResp.bodyPreview.slice(0, 180)}` : ''}`,
            secrets,
          );
          return {
            status: 'rejected',
            base_url: parsedUrl.origin + parsedUrl.pathname.replace(/\/+$/, ''),
            models_url: modelsUrl,
            runtime,
            is_loopback: nativeResp.isLoopback,
            is_ofm_gateway: ofm,
            models: [],
            sampler_divergence_required: samplerDivergenceRequired,
            sampler_policy_note: samplerDivergenceRequired ? BYOM_PROBE_COPY.litert_note : null,
            http_status: nativeResp.status,
            error_code: nativeResp.rateLimited ? 'RATE_LIMIT_429' : 'HTTP_ERROR',
            message: safe,
            guidance: nativeResp.status === 403 || nativeResp.status === 0 ? BYOM_PROBE_COPY.cors_guidance : null,
            elapsed_ms: nativeResp.elapsedMs,
          };
        }
        let parsedBody: unknown = {};
        try {
          parsedBody = JSON.parse(nativeResp.bodyPreview);
        } catch {
          parsedBody = {};
        }
        const models = parseModelIds(parsedBody);
        return {
          status: 'hired',
          base_url: parsedUrl.origin + parsedUrl.pathname.replace(/\/+$/, ''),
          models_url: modelsUrl,
          runtime,
          is_loopback: nativeResp.isLoopback,
          is_ofm_gateway: ofm,
          models,
          sampler_divergence_required: samplerDivergenceRequired,
          sampler_policy_note: samplerDivergenceRequired ? BYOM_PROBE_COPY.litert_note : null,
          http_status: nativeResp.status,
          error_code: null,
          message: `${BYOM_PROBE_COPY.state_hired} Models reported: ${models.length}.`,
          guidance: null,
          elapsed_ms: nativeResp.elapsedMs,
        };
      }
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(input.apiKey ? { Authorization: `Bearer ${input.apiKey}` } : {}),
    };
    const res = await fetchFn(modelsUrl, {
      method: 'GET',
      headers,
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      const safe = redactSecrets(`HTTP ${res.status}${bodyText ? `: ${bodyText.slice(0, 180)}` : ''}`, secrets);
      return {
        status: 'rejected',
        base_url: parsedUrl.origin + parsedUrl.pathname.replace(/\/+$/, ''),
        models_url: modelsUrl,
        runtime,
        is_loopback: loopback,
        is_ofm_gateway: ofm,
        models: [],
        sampler_divergence_required: samplerDivergenceRequired,
        sampler_policy_note: samplerDivergenceRequired ? BYOM_PROBE_COPY.litert_note : null,
        http_status: res.status,
        error_code: res.status === 429 ? 'RATE_LIMIT_429' : 'HTTP_ERROR',
        message: safe,
        guidance: res.status === 403 || res.status === 0 ? BYOM_PROBE_COPY.cors_guidance : null,
        elapsed_ms: Date.now() - startedAt,
      };
    }

    const json = (await res.json().catch(() => ({}))) as unknown;
    const models = parseModelIds(json);
    return {
      status: 'hired',
      base_url: parsedUrl.origin + parsedUrl.pathname.replace(/\/+$/, ''),
      models_url: modelsUrl,
      runtime,
      is_loopback: loopback,
      is_ofm_gateway: ofm,
      models,
      sampler_divergence_required: samplerDivergenceRequired,
      sampler_policy_note: samplerDivergenceRequired ? BYOM_PROBE_COPY.litert_note : null,
      http_status: res.status,
      error_code: null,
      message: `${BYOM_PROBE_COPY.state_hired} Models reported: ${models.length}.`,
      guidance: null,
      elapsed_ms: Date.now() - startedAt,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safe = redactSecrets(rawMsg, secrets);
    const isRefused = /ECONNREFUSED|Failed to fetch|fetch failed/i.test(safe);
    const errCode = timedOut ? 'TIMEOUT' : isRefused ? 'ECONNREFUSED' : 'FETCH_ERROR';
    return {
      status: 'rejected',
      base_url: parsedUrl.origin + parsedUrl.pathname.replace(/\/+$/, ''),
      models_url: modelsUrl,
      runtime,
      is_loopback: loopback,
      is_ofm_gateway: ofm,
      models: [],
      sampler_divergence_required: samplerDivergenceRequired,
      sampler_policy_note: samplerDivergenceRequired ? BYOM_PROBE_COPY.litert_note : null,
      http_status: null,
      error_code: errCode,
      message: safe,
      guidance: isRefused && loopback ? BYOM_PROBE_COPY.econnrefused_guidance : BYOM_PROBE_COPY.cors_guidance,
      elapsed_ms: Date.now() - startedAt,
    };
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (input.signal) input.signal.removeEventListener('abort', onExtAbort);
  }
}
