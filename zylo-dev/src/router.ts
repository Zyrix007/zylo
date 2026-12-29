import { ZyloDevError } from './errors.js';
import type { SingleLaneInferenceMutex } from './pipeline.js';
import {
  DEFAULT_API_MAX_TOKENS,
  DEFAULT_CONTEXT_OVERFLOW_TOKENS,
  DEFAULT_MAX_RATE_LIMIT_RETRIES,
  buildOfmSessionId,
  isOfmGatewayUrl,
  redactSecrets,
  type ByomProfile,
  type ProviderContentTier,
} from './profile-core.js';
import type { VectorSearchHit } from './vector-core.js';

export type InternTarget = 'local' | 'api' | 'combo' | 'none';
export type LadderTier = 'L1' | 'L2' | 'L3' | 'L4' | 'L5';

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface RouteDecision {
  readonly target: InternTarget;
  readonly primary: 'local' | 'api' | 'none';
  readonly secondary: 'local' | 'none';
  readonly task_class: string;
  readonly ladder: LadderTier;
  readonly reason: string;
  readonly air_gap_active: boolean;
  readonly provider_tier: ProviderContentTier;
  readonly escalated_reason?: 'context_overflow' | 'heavy_reasoning' | 'local_unavailable' | 'explicit_combo' | 'api_only';
  readonly estimated_context_tokens?: number;
}

export interface InternCallResult {
  readonly role: 'local' | 'api' | 'combo_merged' | 'none';
  readonly ok: boolean;
  readonly model: string | null;
  readonly endpoint: string | null;
  readonly text: string;
  readonly tokens_used: number;
  readonly latency_ms: number;
  readonly degraded_to_local: boolean;
  readonly degraded_from?: 'api';
  readonly escalated_from?: 'local';
  readonly fallback_reason: string | null;
  readonly local_aux_text?: string | null;
  readonly thinking_blocks_stripped?: number;
  readonly thinking_chars_stripped?: number;
  readonly unclosed_thinking_stripped?: boolean;
  readonly rate_limit_429_count?: number;
  readonly ofm_session_id?: string | null;
  readonly provider_tier?: ProviderContentTier;
}

export interface OutboundChatPayload {
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  readonly temperature: number;
  readonly stream: false;
  readonly max_tokens?: number;
}

export interface SeparatedPlayOutput {
  readonly system: {
    readonly persona: 'observer';
    readonly messages: readonly string[];
  };
  readonly intern: InternCallResult;
}

export type FetchLike = typeof fetch;

export interface ThinkStripResult {
  readonly text: string;
  readonly strippedCount: number;
  readonly unclosedStripped: boolean;
  readonly thinkingCharsRemoved: number;
}

/**
 * Parameters that must never be sent to OlliteRT (local thinking-OFF baseline).
 * Exported so both runtime guards and adversarial tests share one authority.
 */
export const FORBIDDEN_LOCAL_THINKING_PARAMS = [
  'thinking',
  'enable_thinking',
  'reasoning_effort',
  'include_thoughts',
  'think',
  'chat_template_kwargs',
  'reasoning',
  'thinking_budget',
] as const;

const THINK_OPEN_RE = /<think(?:\s[^>]*)?>/gi;
const THINK_CLOSE_RE = /<\/think\s*>/gi;

/**
 * Strips inline `<think>...</think>` blocks (case-insensitive, multiline, nested,
 * orphan closing tags, and unclosed trailing `<think>`) cleanly before canon validation.
 * Linear-time scanner (zero catastrophic regex backtracking).
 */
export function stripInlineThinking(raw: string): ThinkStripResult {
  if (!raw || (!raw.includes('<') && !raw.includes('>'))) {
    return { text: raw, strippedCount: 0, unclosedStripped: false, thinkingCharsRemoved: 0 };
  }

  const events: Array<{ index: number; end: number; kind: 'open' | 'close' }> = [];
  THINK_OPEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = THINK_OPEN_RE.exec(raw)) !== null) {
    events.push({ index: m.index, end: m.index + m[0].length, kind: 'open' });
  }
  THINK_CLOSE_RE.lastIndex = 0;
  while ((m = THINK_CLOSE_RE.exec(raw)) !== null) {
    events.push({ index: m.index, end: m.index + m[0].length, kind: 'close' });
  }

  if (events.length === 0) {
    return { text: raw, strippedCount: 0, unclosedStripped: false, thinkingCharsRemoved: 0 };
  }

  events.sort((a, b) => a.index - b.index || (a.kind === 'open' ? -1 : 1));

  let out = '';
  let cursor = 0;
  let depth = 0;
  let blockStart = -1;
  let strippedCount = 0;
  let unclosedStripped = false;
  let thinkingCharsRemoved = 0;
  let justStripped = false;

  const appendVisible = (chunk: string): void => {
    if (!chunk) return;
    if (justStripped && out.endsWith(' ') && chunk.startsWith(' ')) {
      out += chunk.slice(1);
    } else {
      out += chunk;
    }
    justStripped = false;
  };

  for (const ev of events) {
    if (ev.index < cursor) continue;
    if (ev.kind === 'open') {
      if (depth === 0) {
        appendVisible(raw.slice(cursor, ev.index));
        blockStart = ev.index;
      }
      depth += 1;
      cursor = ev.end;
    } else {
      if (depth > 0) {
        depth -= 1;
        cursor = ev.end;
        if (depth === 0 && blockStart >= 0) {
          thinkingCharsRemoved += ev.end - blockStart;
          strippedCount += 1;
          blockStart = -1;
          justStripped = true;
        }
      } else {
        // Orphan closing </think> tag: drop tag only, keep surrounding prose.
        appendVisible(raw.slice(cursor, ev.index));
        thinkingCharsRemoved += ev.end - ev.index;
        strippedCount += 1;
        cursor = ev.end;
        justStripped = true;
      }
    }
  }

  if (depth > 0 && blockStart >= 0) {
    // Unclosed trailing <think>: strip to end so partial reasoning never leaks.
    thinkingCharsRemoved += raw.length - blockStart;
    strippedCount += 1;
    unclosedStripped = true;
  } else {
    appendVisible(raw.slice(cursor));
  }

  // Collapse excessive blank lines left where thinking blocks sat.
  const cleaned = out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return {
    text: cleaned,
    strippedCount,
    unclosedStripped,
    thinkingCharsRemoved,
  };
}

/**
 * Removes any forbidden thinking-toggle parameters from an outbound local OlliteRT payload.
 */
export function stripThinkingControlParams<T extends Record<string, unknown>>(payload: T): T {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if ((FORBIDDEN_LOCAL_THINKING_PARAMS as readonly string[]).includes(k)) continue;
    clean[k] = v;
  }
  return clean as T;
}

export function estimateContextTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Aligns routing with mem_intern_capability_profile (2026-12-30 validated baseline):
 * - Local thinking-OFF intern handles L1/L2/L4/L5/prose by default.
 * - API tier is reserved for >4k context overflow, explicit heavy-reasoning escalation,
 *   explicit combo mode, or when local inference is unavailable.
 */
export function classifyInternRoute(
  profile: ByomProfile,
  opts: {
    task?: string;
    ladder?: LadderTier;
    forceCombo?: boolean;
    forceAirGap?: boolean;
    apiKeyPresent?: boolean;
    heavyReasoning?: boolean;
    contextTokens?: number;
    localAvailable?: boolean;
  },
): RouteDecision {
  const taskClass = (opts.task ?? 'story_turn').trim().toLowerCase() || 'story_turn';
  const ladder: LadderTier = opts.ladder ?? 'L3';
  const airGapActive = Boolean(opts.forceAirGap || profile.routing.air_gap);
  const isOfm = Boolean(profile.api.ofm_gateway || isOfmGatewayUrl(profile.api.base_url));
  // Localhost OFM gateway may operate without an explicit env key; remote APIs require one.
  const canUseApi =
    !airGapActive &&
    profile.api.enabled &&
    profile.routing.mode !== 'local_only' &&
    (Boolean(opts.apiKeyPresent) || isOfm);
  const canUseLocal =
    profile.local.enabled &&
    profile.routing.mode !== 'api_only' &&
    opts.localAvailable !== false;

  const localTier: ProviderContentTier = profile.local.content_tier ?? 'permissive';
  const apiTier: ProviderContentTier = profile.api.content_tier ?? 'strict';
  const overflowLimit = profile.routing.context_overflow_tokens ?? DEFAULT_CONTEXT_OVERFLOW_TOKENS;
  const contextTokens = opts.contextTokens ?? 0;
  const isContextOverflow = contextTokens > overflowLimit;

  const isExplicitApiTask =
    Boolean(opts.heavyReasoning) ||
    profile.routing.api_tasks.some((t) => t.toLowerCase() === taskClass);

  if (airGapActive) {
    if (canUseLocal) {
      return {
        target: 'local',
        primary: 'local',
        secondary: 'none',
        task_class: taskClass,
        ladder,
        reason: 'Air-gap mode active; routed exclusively to local intern.',
        air_gap_active: true,
        provider_tier: localTier,
      };
    }
    return {
      target: 'none',
      primary: 'none',
      secondary: 'none',
      task_class: taskClass,
      ladder,
      reason: 'Air-gap mode active and local intern disabled.',
      air_gap_active: true,
      provider_tier: localTier,
    };
  }

  if (profile.routing.mode === 'api_only') {
    if (canUseApi) {
      return {
        target: 'api',
        primary: 'api',
        secondary: 'none',
        task_class: taskClass,
        ladder,
        reason: `Routing mode api_only active for "${taskClass}" (${ladder}).`,
        air_gap_active: false,
        provider_tier: apiTier,
        escalated_reason: 'api_only',
        ...(contextTokens > 0 ? { estimated_context_tokens: contextTokens } : {}),
      };
    }
  }

  if (opts.forceCombo && canUseApi && canUseLocal) {
    return {
      target: 'combo',
      primary: 'api',
      secondary: 'local',
      task_class: taskClass,
      ladder,
      reason: 'Combo routing enabled; local intern handles fast pre-pass while API intern handles heavy reasoning.',
      air_gap_active: false,
      provider_tier: apiTier,
      escalated_reason: 'explicit_combo',
    };
  }

  if (isContextOverflow) {
    if (profile.routing.mode === 'combo' && canUseApi && canUseLocal && opts.forceCombo !== false) {
      return {
        target: 'combo',
        primary: 'api',
        secondary: 'local',
        task_class: taskClass,
        ladder,
        reason: `Context overflow (${contextTokens} > ${overflowLimit} tokens); escalated to API intern with local pre-pass.`,
        air_gap_active: false,
        provider_tier: apiTier,
        escalated_reason: 'context_overflow',
        estimated_context_tokens: contextTokens,
      };
    }
    if (canUseApi) {
      return {
        target: 'api',
        primary: 'api',
        secondary: 'none',
        task_class: taskClass,
        ladder,
        reason: `Context overflow (${contextTokens} > ${overflowLimit} tokens); escalated to API intern.`,
        air_gap_active: false,
        provider_tier: apiTier,
        escalated_reason: 'context_overflow',
        estimated_context_tokens: contextTokens,
      };
    }
    if (canUseLocal && profile.routing.degrade_to_local) {
      return {
        target: 'local',
        primary: 'local',
        secondary: 'none',
        task_class: taskClass,
        ladder,
        reason: `Context overflow (${contextTokens} > ${overflowLimit} tokens) with API unavailable; retained on local intern.`,
        air_gap_active: false,
        provider_tier: localTier,
        estimated_context_tokens: contextTokens,
      };
    }
  }

  if (isExplicitApiTask) {
    if (profile.routing.mode === 'combo' && canUseApi && canUseLocal && opts.forceCombo !== false) {
      return {
        target: 'combo',
        primary: 'api',
        secondary: 'local',
        task_class: taskClass,
        ladder,
        reason: `Heavy reasoning task "${taskClass}" (${ladder}) escalated to API intern with local pre-pass.`,
        air_gap_active: false,
        provider_tier: apiTier,
        escalated_reason: 'heavy_reasoning',
      };
    }
    if (canUseApi) {
      return {
        target: 'api',
        primary: 'api',
        secondary: 'none',
        task_class: taskClass,
        ladder,
        reason: `Heavy reasoning task "${taskClass}" (${ladder}) escalated to API intern.`,
        air_gap_active: false,
        provider_tier: apiTier,
        escalated_reason: 'heavy_reasoning',
      };
    }
    if (canUseLocal && profile.routing.degrade_to_local) {
      return {
        target: 'local',
        primary: 'local',
        secondary: 'none',
        task_class: taskClass,
        ladder,
        reason: `API intern unavailable or missing key; degraded heavy task "${taskClass}" to local intern.`,
        air_gap_active: false,
        provider_tier: localTier,
      };
    }
  }

  // Local-first default for L1/L2/L3(prose)/L4/L5 (mem_intern_capability_profile).
  if (canUseLocal && profile.routing.local_first !== false) {
    return {
      target: 'local',
      primary: 'local',
      secondary: 'none',
      task_class: taskClass,
      ladder,
      reason: `Local-first routing: "${taskClass}" (${ladder}) handled by local thinking-OFF intern.`,
      air_gap_active: false,
      provider_tier: localTier,
      ...(contextTokens > 0 ? { estimated_context_tokens: contextTokens } : {}),
    };
  }

  if (canUseApi) {
    return {
      target: 'api',
      primary: 'api',
      secondary: 'none',
      task_class: taskClass,
      ladder,
      reason: `Local intern unavailable; escalated "${taskClass}" (${ladder}) to API intern.`,
      air_gap_active: false,
      provider_tier: apiTier,
      escalated_reason: 'local_unavailable',
    };
  }

  return {
    target: 'none',
    primary: 'none',
    secondary: 'none',
    task_class: taskClass,
    ladder,
    reason: 'Neither local nor API intern is enabled.',
    air_gap_active: false,
    provider_tier: localTier,
  };
}

export function buildOpenAiPayload(
  model: string,
  systemContext: string,
  userPrompt: string,
  vectorHits: readonly VectorSearchHit[],
  temperature = 0.7,
  options?: { isLocal?: boolean; maxTokens?: number },
): OutboundChatPayload {
  const memoryBlock =
    vectorHits.length > 0
      ? `\n\nRetrieved local memory:\n${vectorHits.map((h) => `- [${h.id} score=${h.score}] ${h.text}`).join('\n')}`
      : '';
  const payload: OutboundChatPayload = {
    model,
    messages: [
      { role: 'system', content: `${systemContext}${memoryBlock}`.trim() },
      { role: 'user', content: userPrompt },
    ],
    temperature,
    stream: false,
    ...(options?.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
  };
  return options?.isLocal ? stripThinkingControlParams(payload as unknown as Record<string, unknown>) as unknown as OutboundChatPayload : payload;
}

function parseChatCompletionText(body: unknown): { text: string; tokensUsed: number } {
  if (typeof body !== 'object' || body === null) {
    throw new ZyloDevError('INVALID_INTERN_RESPONSE', 'Intern response is not a JSON object');
  }
  const rec = body as Record<string, unknown>;
  const choices = rec['choices'];
  let text = '';
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown> | undefined;
    const msg = first?.['message'] as Record<string, unknown> | undefined;
    if (typeof msg?.['content'] === 'string') {
      text = msg['content'];
    } else if (typeof first?.['text'] === 'string') {
      text = first['text'];
    }
  } else if (typeof rec['content'] === 'string') {
    // llama.cpp native /completion fallback shape
    text = rec['content'];
  }
  const usage = rec['usage'] as Record<string, unknown> | undefined;
  const totalTokens =
    typeof usage?.['total_tokens'] === 'number' && Number.isFinite(usage['total_tokens'])
      ? Math.max(0, Math.floor(usage['total_tokens']))
      : 0;
  return { text, tokensUsed: totalTokens };
}

function normalizeChatUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  if (trimmed.endsWith('/v1')) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

function parseRetryAfterMs(headerValue: string | null, attempt: number, maxBackoffMs: number): number {
  const baseMs = Math.min(maxBackoffMs, 500 * Math.pow(2, attempt));
  if (!headerValue) return baseMs;
  const trimmed = headerValue.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const sec = Number(trimmed);
    if (Number.isFinite(sec) && sec >= 0) {
      return Math.max(10, Math.min(maxBackoffMs, Math.round(sec * 1000)));
    }
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.max(10, Math.min(maxBackoffMs, delta));
  }
  return baseMs;
}

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof (timer as { unref?: () => void }).unref === 'function') {
      (timer as { unref: () => void }).unref();
    }
  });
}

interface HttpCallOutcome {
  text: string;
  tokensUsed: number;
  latencyMs: number;
  endpoint: string;
  rateLimit429Count: number;
  observerNotes: string[];
  thinking: ThinkStripResult;
}

async function callOpenAiCompatible(options: {
  baseUrl: string;
  payload: OutboundChatPayload;
  timeoutMs: number;
  apiKey: string | null;
  fetchFn: FetchLike;
  isLocal: boolean;
  ofmSessionId?: string | null;
  maxRateLimitRetries?: number;
  maxBackoffMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<HttpCallOutcome> {
  const endpoint = normalizeChatUrl(options.baseUrl);
  const outbound = options.isLocal
    ? stripThinkingControlParams(options.payload as unknown as Record<string, unknown>)
    : options.payload;
  const maxRetries = Math.max(0, Math.min(options.maxRateLimitRetries ?? DEFAULT_MAX_RATE_LIMIT_RETRIES, 3));
  const maxBackoffMs = Math.max(10, Math.min(options.maxBackoffMs ?? 15_000, 30_000));
  const sleepFn = options.sleepFn ?? sleepMs;
  const observerNotes: string[] = [];
  let rateLimit429Count = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    if (typeof (timer as { unref?: () => void }).unref === 'function') {
      (timer as { unref: () => void }).unref();
    }
    const started = Date.now();
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (options.apiKey) {
        headers['Authorization'] = `Bearer ${options.apiKey}`;
      }
      if (!options.isLocal && options.ofmSessionId) {
        headers['X-Session-Id'] = options.ofmSessionId;
      }
      const res = await options.fetchFn(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(outbound),
        signal: controller.signal,
      });

      if (res.status === 429) {
        rateLimit429Count += 1;
        const retryAfter = res.headers?.get?.('retry-after') ?? null;
        if (attempt < maxRetries) {
          const waitMs = parseRetryAfterMs(retryAfter, attempt, maxBackoffMs);
          observerNotes.push(`Rate limit received (HTTP 429). Waiting ${waitMs}ms before retry ${attempt + 1}/${maxRetries}.`);
          clearTimeout(timer);
          await sleepFn(waitMs);
          continue;
        }
        observerNotes.push('Rate limit persisted (HTTP 429). Stopping retries.');
        const errBody = await res.text().catch(() => '');
        const scrubbed = redactSecrets(errBody.slice(0, 240), [options.apiKey]);
        throw new ZyloDevError('INTERN_RATE_LIMITED', `HTTP 429 from ${endpoint}: ${scrubbed}`);
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        const scrubbed = redactSecrets(errBody.slice(0, 240), [options.apiKey]);
        throw new ZyloDevError('INTERN_HTTP_ERROR', `HTTP ${res.status} from ${endpoint}: ${scrubbed}`);
      }
      const body: unknown = await res.json();
      const parsed = parseChatCompletionText(body);
      const thinking = stripInlineThinking(parsed.text);
      return {
        text: thinking.text,
        tokensUsed: parsed.tokensUsed,
        latencyMs: Date.now() - started,
        endpoint,
        rateLimit429Count,
        observerNotes,
        thinking,
      };
    } catch (err) {
      if (err instanceof ZyloDevError && err.code === 'INTERN_RATE_LIMITED') {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      throw new ZyloDevError('INTERN_UNREACHABLE', redactSecrets(msg, [options.apiKey]));
    } finally {
      clearTimeout(timer);
    }
  }

  throw new ZyloDevError('INTERN_RATE_LIMITED', `HTTP 429 retries exhausted for ${endpoint}`);
}

export async function executeRoutedTurn(options: {
  profile: ByomProfile;
  route: RouteDecision;
  systemContext: string;
  userPrompt: string;
  vectorHits: readonly VectorSearchHit[];
  worldId?: string;
  env?: Readonly<Record<string, string | undefined>>;
  fetchFn?: FetchLike;
  localMutex?: SingleLaneInferenceMutex;
  maxBackoffMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<SeparatedPlayOutput> {
  const env = options.env ?? (typeof process !== 'undefined' && process.env ? process.env : {});
  const fetchFn = options.fetchFn ?? fetch;
  const apiKey = options.profile.api.api_key_env ? env[options.profile.api.api_key_env]?.trim() || null : null;
  const isOfm = Boolean(options.profile.api.ofm_gateway || isOfmGatewayUrl(options.profile.api.base_url));
  const ofmSessionId =
    isOfm && options.worldId
      ? buildOfmSessionId(options.worldId, options.profile.api.ofm_session_prefix)
      : null;
  const systemMessages: string[] = ['Observing.', options.route.reason];

  const apiPayload = buildOpenAiPayload(
    options.profile.api.model,
    options.systemContext,
    options.userPrompt,
    options.vectorHits,
    0.7,
    {
      isLocal: false,
      maxTokens: options.profile.api.max_tokens ?? DEFAULT_API_MAX_TOKENS,
    },
  );
  const localPayload = buildOpenAiPayload(
    options.profile.local.model,
    `${options.systemContext}\n[Role: fast local intern pass]`,
    options.userPrompt,
    options.vectorHits,
    0.4,
    {
      isLocal: true,
      ...(options.profile.local.max_tokens !== undefined ? { maxTokens: options.profile.local.max_tokens } : {}),
    },
  );

  const runLocal = (): Promise<HttpCallOutcome> => {
    const exec = (): Promise<HttpCallOutcome> =>
      callOpenAiCompatible({
        baseUrl: options.profile.local.base_url,
        payload: localPayload,
        timeoutMs: options.profile.local.timeout_ms,
        apiKey: null,
        fetchFn,
        isLocal: true,
        maxRateLimitRetries: 0,
      });
    return options.localMutex ? options.localMutex.runLive(exec) : exec();
  };

  const runApi = (): Promise<HttpCallOutcome> =>
    callOpenAiCompatible({
      baseUrl: options.profile.api.base_url,
      payload: apiPayload,
      timeoutMs: options.profile.api.timeout_ms,
      apiKey,
      fetchFn,
      isLocal: false,
      ofmSessionId,
      ...(options.profile.api.max_rate_limit_retries !== undefined
        ? { maxRateLimitRetries: options.profile.api.max_rate_limit_retries }
        : {}),
      ...(options.maxBackoffMs !== undefined ? { maxBackoffMs: options.maxBackoffMs } : {}),
      ...(options.sleepFn !== undefined ? { sleepFn: options.sleepFn } : {}),
    });

  const canEscalateToApi =
    !options.route.air_gap_active &&
    options.profile.api.enabled &&
    options.profile.routing.mode !== 'local_only' &&
    (Boolean(apiKey) || isOfm);

  if (options.route.target === 'none') {
    systemMessages.push('No intern available. Waiting for input.');
    return {
      system: { persona: 'observer', messages: systemMessages },
      intern: {
        role: 'none',
        ok: false,
        model: null,
        endpoint: null,
        text: '',
        tokens_used: 0,
        latency_ms: 0,
        degraded_to_local: false,
        fallback_reason: options.route.reason,
        provider_tier: options.route.provider_tier,
      },
    };
  }

  if (options.route.target === 'local') {
    try {
      const res = await runLocal();
      systemMessages.push(...res.observerNotes, 'Local intern responded.');
      if (res.thinking.strippedCount > 0) {
        systemMessages.push(`Inline thinking stripped (${res.thinking.strippedCount} block(s)).`);
      }
      return {
        system: { persona: 'observer', messages: systemMessages },
        intern: {
          role: 'local',
          ok: true,
          model: options.profile.local.model,
          endpoint: res.endpoint,
          text: res.text,
          tokens_used: res.tokensUsed,
          latency_ms: res.latencyMs,
          degraded_to_local: false,
          fallback_reason: null,
          thinking_blocks_stripped: res.thinking.strippedCount,
          thinking_chars_stripped: res.thinking.thinkingCharsRemoved,
          unclosed_thinking_stripped: res.thinking.unclosedStripped,
          rate_limit_429_count: res.rateLimit429Count,
          provider_tier: options.profile.local.content_tier ?? 'permissive',
        },
      };
    } catch (err) {
      const localReason = redactSecrets(err instanceof Error ? err.message : String(err), [apiKey]);
      if (canEscalateToApi) {
        systemMessages.push('Local intern unreachable. Escalating to API intern.');
        try {
          const apiRes = await runApi();
          systemMessages.push(...apiRes.observerNotes, 'API intern responded.');
          return {
            system: { persona: 'observer', messages: systemMessages },
            intern: {
              role: 'api',
              ok: true,
              model: options.profile.api.model,
              endpoint: apiRes.endpoint,
              text: apiRes.text,
              tokens_used: apiRes.tokensUsed,
              latency_ms: apiRes.latencyMs,
              degraded_to_local: false,
              escalated_from: 'local',
              fallback_reason: localReason,
              thinking_blocks_stripped: apiRes.thinking.strippedCount,
              thinking_chars_stripped: apiRes.thinking.thinkingCharsRemoved,
              unclosed_thinking_stripped: apiRes.thinking.unclosedStripped,
              rate_limit_429_count: apiRes.rateLimit429Count,
              ofm_session_id: ofmSessionId,
              provider_tier: options.profile.api.content_tier ?? 'strict',
            },
          };
        } catch (apiErr) {
          const apiReason = redactSecrets(apiErr instanceof Error ? apiErr.message : String(apiErr), [apiKey]);
          if (apiReason.includes('HTTP 429')) {
            systemMessages.push('Rate limit encountered (HTTP 429). Offline state preserved.');
          }
          systemMessages.push('API intern unreachable. Offline state preserved.');
          return {
            system: { persona: 'observer', messages: systemMessages },
            intern: {
              role: 'none',
              ok: false,
              model: options.profile.local.model,
              endpoint: normalizeChatUrl(options.profile.local.base_url),
              text: '',
              tokens_used: 0,
              latency_ms: 0,
              degraded_to_local: false,
              escalated_from: 'local',
              fallback_reason: `${localReason}; API escalation: ${apiReason}`,
              rate_limit_429_count: apiReason.includes('HTTP 429') ? 1 : 0,
              ofm_session_id: ofmSessionId,
            },
          };
        }
      }
      systemMessages.push('Local intern unreachable. Offline state preserved.');
      return {
        system: { persona: 'observer', messages: systemMessages },
        intern: {
          role: 'none',
          ok: false,
          model: options.profile.local.model,
          endpoint: normalizeChatUrl(options.profile.local.base_url),
          text: '',
          tokens_used: 0,
          latency_ms: 0,
          degraded_to_local: false,
          fallback_reason: localReason,
        },
      };
    }
  }

  if (options.route.target === 'combo') {
    const [apiSettled, localSettled] = await Promise.allSettled([runApi(), runLocal()]);

    if (apiSettled.status === 'fulfilled') {
      const localAux = localSettled.status === 'fulfilled' ? localSettled.value.text : null;
      const totalTokens =
        apiSettled.value.tokensUsed + (localSettled.status === 'fulfilled' ? localSettled.value.tokensUsed : 0);
      systemMessages.push(...apiSettled.value.observerNotes);
      systemMessages.push(
        localSettled.status === 'fulfilled'
          ? 'Combo interns responded.'
          : 'API intern responded. Local aux intern unreachable.',
      );
      return {
        system: { persona: 'observer', messages: systemMessages },
        intern: {
          role: 'combo_merged',
          ok: true,
          model: `${options.profile.api.model}+${options.profile.local.model}`,
          endpoint: apiSettled.value.endpoint,
          text: apiSettled.value.text,
          tokens_used: totalTokens,
          latency_ms: Math.max(
            apiSettled.value.latencyMs,
            localSettled.status === 'fulfilled' ? localSettled.value.latencyMs : 0,
          ),
          degraded_to_local: false,
          fallback_reason: null,
          local_aux_text: localAux,
          thinking_blocks_stripped:
            apiSettled.value.thinking.strippedCount +
            (localSettled.status === 'fulfilled' ? localSettled.value.thinking.strippedCount : 0),
          thinking_chars_stripped:
            apiSettled.value.thinking.thinkingCharsRemoved +
            (localSettled.status === 'fulfilled' ? localSettled.value.thinking.thinkingCharsRemoved : 0),
          unclosed_thinking_stripped:
            apiSettled.value.thinking.unclosedStripped ||
            (localSettled.status === 'fulfilled' && localSettled.value.thinking.unclosedStripped),
          rate_limit_429_count: apiSettled.value.rateLimit429Count,
          ofm_session_id: ofmSessionId,
          provider_tier: options.profile.api.content_tier ?? 'strict',
        },
      };
    }

    const apiReason = redactSecrets(
      apiSettled.reason instanceof Error ? apiSettled.reason.message : String(apiSettled.reason),
      [apiKey],
    );
    const hit429 = apiReason.includes('HTTP 429');
    if (hit429) {
      systemMessages.push('API rate limit encountered (HTTP 429). Backoff exhausted.');
    }
    if (localSettled.status === 'fulfilled' && options.profile.routing.degrade_to_local) {
      systemMessages.push('API unreachable. Routing degraded to local intern.');
      return {
        system: { persona: 'observer', messages: systemMessages },
        intern: {
          role: 'local',
          ok: true,
          model: options.profile.local.model,
          endpoint: localSettled.value.endpoint,
          text: localSettled.value.text,
          tokens_used: localSettled.value.tokensUsed,
          latency_ms: localSettled.value.latencyMs,
          degraded_to_local: true,
          degraded_from: 'api',
          fallback_reason: apiReason,
          thinking_blocks_stripped: localSettled.value.thinking.strippedCount,
          thinking_chars_stripped: localSettled.value.thinking.thinkingCharsRemoved,
          unclosed_thinking_stripped: localSettled.value.thinking.unclosedStripped,
          rate_limit_429_count: hit429 ? (options.profile.api.max_rate_limit_retries ?? DEFAULT_MAX_RATE_LIMIT_RETRIES) + 1 : 0,
          ofm_session_id: ofmSessionId,
          provider_tier: options.profile.local.content_tier ?? 'permissive',
        },
      };
    }

    systemMessages.push('API and local interns unreachable. Offline state preserved.');
    return {
      system: { persona: 'observer', messages: systemMessages },
      intern: {
        role: 'none',
        ok: false,
        model: null,
        endpoint: null,
        text: '',
        tokens_used: 0,
        latency_ms: 0,
        degraded_to_local: true,
        degraded_from: 'api',
        fallback_reason: apiReason,
        rate_limit_429_count: hit429 ? (options.profile.api.max_rate_limit_retries ?? DEFAULT_MAX_RATE_LIMIT_RETRIES) + 1 : 0,
        ofm_session_id: ofmSessionId,
      },
    };
  }

  // target === 'api'
  try {
    const res = await runApi();
    systemMessages.push(...res.observerNotes, 'API intern responded.');
    return {
      system: { persona: 'observer', messages: systemMessages },
      intern: {
        role: 'api',
        ok: true,
        model: options.profile.api.model,
        endpoint: res.endpoint,
        text: res.text,
        tokens_used: res.tokensUsed,
        latency_ms: res.latencyMs,
        degraded_to_local: false,
        fallback_reason: null,
        thinking_blocks_stripped: res.thinking.strippedCount,
        thinking_chars_stripped: res.thinking.thinkingCharsRemoved,
        unclosed_thinking_stripped: res.thinking.unclosedStripped,
        rate_limit_429_count: res.rateLimit429Count,
        ofm_session_id: ofmSessionId,
        provider_tier: options.profile.api.content_tier ?? 'strict',
      },
    };
  } catch (err) {
    const apiReason = redactSecrets(err instanceof Error ? err.message : String(err), [apiKey]);
    const hit429 = apiReason.includes('HTTP 429');
    if (hit429) {
      systemMessages.push('API rate limit encountered (HTTP 429). Backoff exhausted.');
    }
    if (options.profile.local.enabled && options.profile.routing.degrade_to_local) {
      systemMessages.push('API unreachable. Routing degraded to local intern.');
      try {
        const localRes = await runLocal();
        return {
          system: { persona: 'observer', messages: systemMessages },
          intern: {
            role: 'local',
            ok: true,
            model: options.profile.local.model,
            endpoint: localRes.endpoint,
            text: localRes.text,
            tokens_used: localRes.tokensUsed,
            latency_ms: localRes.latencyMs,
            degraded_to_local: true,
            degraded_from: 'api',
            fallback_reason: apiReason,
            thinking_blocks_stripped: localRes.thinking.strippedCount,
            thinking_chars_stripped: localRes.thinking.thinkingCharsRemoved,
            unclosed_thinking_stripped: localRes.thinking.unclosedStripped,
            rate_limit_429_count: hit429 ? (options.profile.api.max_rate_limit_retries ?? DEFAULT_MAX_RATE_LIMIT_RETRIES) + 1 : 0,
            ofm_session_id: ofmSessionId,
            provider_tier: options.profile.local.content_tier ?? 'permissive',
          },
        };
      } catch (localErr) {
        const localReason = redactSecrets(localErr instanceof Error ? localErr.message : String(localErr), [apiKey]);
        systemMessages.push('Local intern unreachable. Offline state preserved.');
        return {
          system: { persona: 'observer', messages: systemMessages },
          intern: {
            role: 'none',
            ok: false,
            model: options.profile.local.model,
            endpoint: normalizeChatUrl(options.profile.local.base_url),
            text: '',
            tokens_used: 0,
            latency_ms: 0,
            degraded_to_local: true,
            degraded_from: 'api',
            fallback_reason: `${apiReason}; local fallback: ${localReason}`,
            rate_limit_429_count: hit429 ? (options.profile.api.max_rate_limit_retries ?? DEFAULT_MAX_RATE_LIMIT_RETRIES) + 1 : 0,
            ofm_session_id: ofmSessionId,
          },
        };
      }
    }
    systemMessages.push('API unreachable. Local degradation disabled.');
    return {
      system: { persona: 'observer', messages: systemMessages },
      intern: {
        role: 'none',
        ok: false,
        model: options.profile.api.model,
        endpoint: normalizeChatUrl(options.profile.api.base_url),
        text: '',
        tokens_used: 0,
        latency_ms: 0,
        degraded_to_local: false,
        fallback_reason: apiReason,
        rate_limit_429_count: hit429 ? (options.profile.api.max_rate_limit_retries ?? DEFAULT_MAX_RATE_LIMIT_RETRIES) + 1 : 0,
        ofm_session_id: ofmSessionId,
      },
    };
  }
}
