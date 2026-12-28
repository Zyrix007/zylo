import { ZyloDevError } from './init.js';
import { redactSecrets, type ByomProfile } from './profiles.js';
import type { VectorSearchHit } from './vector-store.js';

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
  readonly fallback_reason: string | null;
  readonly local_aux_text?: string | null;
}

export interface OutboundChatPayload {
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  readonly temperature: number;
  readonly stream: false;
}

export interface SeparatedPlayOutput {
  readonly system: {
    readonly persona: 'observer';
    readonly messages: readonly string[];
  };
  readonly intern: InternCallResult;
}

export type FetchLike = typeof fetch;

const HEAVY_LADDER_TIERS = new Set<LadderTier>(['L4', 'L5']);
const CHEAP_LADDER_TIERS = new Set<LadderTier>(['L1', 'L2']);

export function classifyInternRoute(
  profile: ByomProfile,
  opts: {
    task?: string;
    ladder?: LadderTier;
    forceCombo?: boolean;
    forceAirGap?: boolean;
    apiKeyPresent?: boolean;
  },
): RouteDecision {
  const taskClass = (opts.task ?? 'story_turn').trim().toLowerCase() || 'story_turn';
  const ladder: LadderTier = opts.ladder ?? 'L3';
  const airGapActive = Boolean(opts.forceAirGap || profile.routing.air_gap);
  const canUseApi =
    !airGapActive &&
    profile.api.enabled &&
    profile.routing.mode !== 'local_only' &&
    Boolean(opts.apiKeyPresent);
  const canUseLocal = profile.local.enabled && profile.routing.mode !== 'api_only';

  const isExplicitLocal =
    profile.routing.local_tasks.some((t) => t.toLowerCase() === taskClass) || CHEAP_LADDER_TIERS.has(ladder);
  const isExplicitApi =
    profile.routing.api_tasks.some((t) => t.toLowerCase() === taskClass) || HEAVY_LADDER_TIERS.has(ladder);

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
    };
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
    };
  }

  if (isExplicitLocal && !isExplicitApi) {
    if (canUseLocal) {
      return {
        target: 'local',
        primary: 'local',
        secondary: 'none',
        task_class: taskClass,
        ladder,
        reason: `Task "${taskClass}" (${ladder}) classified as cheap/fast; routed to local intern.`,
        air_gap_active: false,
      };
    }
    if (canUseApi) {
      return {
        target: 'api',
        primary: 'api',
        secondary: 'none',
        task_class: taskClass,
        ladder,
        reason: `Task "${taskClass}" preferred local, but local intern is disabled; routed to API intern.`,
        air_gap_active: false,
      };
    }
  }

  if (isExplicitApi) {
    if (profile.routing.mode === 'combo' && canUseApi && canUseLocal && opts.forceCombo !== false) {
      return {
        target: 'combo',
        primary: 'api',
        secondary: 'local',
        task_class: taskClass,
        ladder,
        reason: `Heavy task "${taskClass}" (${ladder}) routed to API intern with simultaneous local pre-pass.`,
        air_gap_active: false,
      };
    }
    if (canUseApi) {
      return {
        target: 'api',
        primary: 'api',
        secondary: 'none',
        task_class: taskClass,
        ladder,
        reason: `Task "${taskClass}" (${ladder}) classified as heavy reasoning; routed to API intern.`,
        air_gap_active: false,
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
      };
    }
  }

  // Balanced default (L3 / story_turn)
  if (profile.routing.mode === 'combo' && canUseApi && canUseLocal) {
    return {
      target: 'combo',
      primary: 'api',
      secondary: 'local',
      task_class: taskClass,
      ladder,
      reason: `Combo mode active for "${taskClass}" (${ladder}); local and API interns invoked together.`,
      air_gap_active: false,
    };
  }
  if (canUseApi) {
    return {
      target: 'api',
      primary: 'api',
      secondary: 'none',
      task_class: taskClass,
      ladder,
      reason: `Routed "${taskClass}" (${ladder}) to API intern.`,
      air_gap_active: false,
    };
  }
  if (canUseLocal) {
    return {
      target: 'local',
      primary: 'local',
      secondary: 'none',
      task_class: taskClass,
      ladder,
      reason: `API intern inactive; routed "${taskClass}" (${ladder}) to local intern.`,
      air_gap_active: false,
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
  };
}

export function buildOpenAiPayload(
  model: string,
  systemContext: string,
  userPrompt: string,
  vectorHits: readonly VectorSearchHit[],
  temperature = 0.7,
): OutboundChatPayload {
  const memoryBlock =
    vectorHits.length > 0
      ? `\n\nRetrieved local memory:\n${vectorHits.map((h) => `- [${h.id} score=${h.score}] ${h.text}`).join('\n')}`
      : '';
  return {
    model,
    messages: [
      { role: 'system', content: `${systemContext}${memoryBlock}`.trim() },
      { role: 'user', content: userPrompt },
    ],
    temperature,
    stream: false,
  };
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

async function callOpenAiCompatible(
  baseUrl: string,
  payload: OutboundChatPayload,
  timeoutMs: number,
  apiKey: string | null,
  fetchFn: FetchLike,
): Promise<{ text: string; tokensUsed: number; latencyMs: number; endpoint: string }> {
  const endpoint = normalizeChatUrl(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  const started = Date.now();
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const scrubbed = redactSecrets(errBody.slice(0, 240), [apiKey]);
      throw new ZyloDevError('INTERN_HTTP_ERROR', `HTTP ${res.status} from ${endpoint}: ${scrubbed}`);
    }
    const body: unknown = await res.json();
    const parsed = parseChatCompletionText(body);
    return {
      text: parsed.text,
      tokensUsed: parsed.tokensUsed,
      latencyMs: Date.now() - started,
      endpoint,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ZyloDevError('INTERN_UNREACHABLE', redactSecrets(msg, [apiKey]));
  } finally {
    clearTimeout(timer);
  }
}

export async function executeRoutedTurn(options: {
  profile: ByomProfile;
  route: RouteDecision;
  systemContext: string;
  userPrompt: string;
  vectorHits: readonly VectorSearchHit[];
  env?: Readonly<Record<string, string | undefined>>;
  fetchFn?: FetchLike;
}): Promise<SeparatedPlayOutput> {
  const env = options.env ?? process.env;
  const fetchFn = options.fetchFn ?? fetch;
  const apiKey = options.profile.api.api_key_env ? env[options.profile.api.api_key_env]?.trim() || null : null;
  const systemMessages: string[] = ['Observing.', options.route.reason];

  const apiPayload = buildOpenAiPayload(
    options.profile.api.model,
    options.systemContext,
    options.userPrompt,
    options.vectorHits,
  );
  const localPayload = buildOpenAiPayload(
    options.profile.local.model,
    `${options.systemContext}\n[Role: fast local intern pass]`,
    options.userPrompt,
    options.vectorHits,
    0.4,
  );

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
      },
    };
  }

  if (options.route.target === 'local') {
    try {
      const res = await callOpenAiCompatible(
        options.profile.local.base_url,
        localPayload,
        options.profile.local.timeout_ms,
        null,
        fetchFn,
      );
      systemMessages.push('Local intern responded.');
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
        },
      };
    } catch (err) {
      const reason = redactSecrets(err instanceof Error ? err.message : String(err), [apiKey]);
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
          fallback_reason: reason,
        },
      };
    }
  }

  if (options.route.target === 'combo') {
    const [apiSettled, localSettled] = await Promise.allSettled([
      callOpenAiCompatible(
        options.profile.api.base_url,
        apiPayload,
        options.profile.api.timeout_ms,
        apiKey,
        fetchFn,
      ),
      callOpenAiCompatible(
        options.profile.local.base_url,
        localPayload,
        options.profile.local.timeout_ms,
        null,
        fetchFn,
      ),
    ]);

    if (apiSettled.status === 'fulfilled') {
      const localAux = localSettled.status === 'fulfilled' ? localSettled.value.text : null;
      const totalTokens =
        apiSettled.value.tokensUsed + (localSettled.status === 'fulfilled' ? localSettled.value.tokensUsed : 0);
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
        },
      };
    }

    const apiReason = redactSecrets(
      apiSettled.reason instanceof Error ? apiSettled.reason.message : String(apiSettled.reason),
      [apiKey],
    );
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
      },
    };
  }

  // target === 'api'
  try {
    const res = await callOpenAiCompatible(
      options.profile.api.base_url,
      apiPayload,
      options.profile.api.timeout_ms,
      apiKey,
      fetchFn,
    );
    systemMessages.push('API intern responded.');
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
      },
    };
  } catch (err) {
    const apiReason = redactSecrets(err instanceof Error ? err.message : String(err), [apiKey]);
    if (options.profile.local.enabled && options.profile.routing.degrade_to_local) {
      systemMessages.push('API unreachable. Routing degraded to local intern.');
      try {
        const localRes = await callOpenAiCompatible(
          options.profile.local.base_url,
          localPayload,
          options.profile.local.timeout_ms,
          null,
          fetchFn,
        );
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
      },
    };
  }
}
