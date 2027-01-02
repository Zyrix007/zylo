/**
 * Lane A zero-dependency streaming SSE client with per-runtime payload profiles (A1)
 * and reused `zylo-bridge` helpers (A2 — zero forks).
 *
 * Binding rules:
 * - A1: Per-runtime payload profiles (`litert_lm`, `openai_ofm`, `ollama`, `llama_cpp`).
 *   Never blanket-send LiteRT-LM sampler fields to OpenAI/OFM endpoints.
 * - A2: Imports `buildOpenAiPayload`, `stripThinkingControlParams`,
 *   `FORBIDDEN_LOCAL_THINKING_PARAMS`, `stripInlineThinking`, and `redactSecrets`
 *   directly from `'zylo-bridge'` via importmap.
 * - Honest stream states: zero synthetic progress percentages; 11-18s local prefill
 *   baseline and 60-70s+ silent-thinking pauses are tolerated without freezing.
 */
import {
  FORBIDDEN_LOCAL_THINKING_PARAMS,
  buildOpenAiPayload,
  redactSecrets,
  stripInlineThinking,
  stripThinkingControlParams,
  type FetchLike,
  type ThinkStripResult,
  type VectorSearchHit,
} from 'zylo-bridge';
import type { NativeBridge } from '../native/bridge.js';

export {
  FORBIDDEN_LOCAL_THINKING_PARAMS,
  buildOpenAiPayload,
  redactSecrets,
  stripInlineThinking,
  stripThinkingControlParams,
};

export type SseRuntimeProfileId = 'litert_lm' | 'openai_ofm' | 'ollama' | 'llama_cpp';

export interface RuntimePayloadProfileSpec {
  readonly id: SseRuntimeProfileId;
  readonly label: string;
  readonly default_path: string;
  readonly token_limit_field: 'max_completion_tokens' | 'max_tokens' | 'options.num_predict' | 'n_predict';
  readonly sends_top_k_and_seed_by_default: boolean;
  readonly requires_top_k_gt_one: boolean;
  readonly nested_options: boolean;
  readonly strip_local_thinking_params: boolean;
}

/**
 * Single authority mirrored in `apps/eye/docs/CORS_AND_RUNTIME_NOTES.md`.
 */
export const RUNTIME_PAYLOAD_PROFILES: Readonly<Record<SseRuntimeProfileId, RuntimePayloadProfileSpec>> =
  Object.freeze({
    litert_lm: Object.freeze({
      id: 'litert_lm',
      label: 'LiteRT-LM / OlliteRT serve',
      default_path: '/v1/chat/completions',
      token_limit_field: 'max_completion_tokens',
      sends_top_k_and_seed_by_default: true,
      requires_top_k_gt_one: true,
      nested_options: false,
      strip_local_thinking_params: true,
    }),
    openai_ofm: Object.freeze({
      id: 'openai_ofm',
      label: 'OpenAI / OFM gateway',
      default_path: '/v1/chat/completions',
      token_limit_field: 'max_tokens',
      sends_top_k_and_seed_by_default: false,
      requires_top_k_gt_one: false,
      nested_options: false,
      strip_local_thinking_params: false,
    }),
    ollama: Object.freeze({
      id: 'ollama',
      label: 'Ollama chat API',
      default_path: '/api/chat',
      token_limit_field: 'options.num_predict',
      sends_top_k_and_seed_by_default: true,
      requires_top_k_gt_one: false,
      nested_options: true,
      strip_local_thinking_params: true,
    }),
    llama_cpp: Object.freeze({
      id: 'llama_cpp',
      label: 'llama.cpp server',
      default_path: '/v1/chat/completions',
      token_limit_field: 'n_predict',
      sends_top_k_and_seed_by_default: true,
      requires_top_k_gt_one: false,
      nested_options: false,
      strip_local_thinking_params: true,
    }),
  });

export const LOCAL_PREFILL_BASELINE_MIN_MS = 11_000;
export const LOCAL_PREFILL_BASELINE_MAX_MS = 18_000;
export const DEFAULT_LOCAL_SSE_TIMEOUT_MS = 240_000;
export const DEFAULT_API_SSE_TIMEOUT_MS = 120_000;
export const DEFAULT_LITERT_TOP_K = 40;
export const DEFAULT_LITERT_SEED = 42;
export const DEFAULT_LITERT_MAX_COMPLETION_TOKENS = 1024;

export interface BuildRuntimeSsePayloadInput {
  readonly runtime: SseRuntimeProfileId;
  readonly model: string;
  readonly systemContext: string;
  readonly userPrompt: string;
  readonly vectorHits?: readonly VectorSearchHit[];
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly topK?: number;
  readonly seed?: number;
  /** Only honored for `openai_ofm` when the gateway explicitly documents sampler support. */
  readonly allowGatewaySamplerFields?: boolean;
}

/**
 * Builds a runtime-scoped streaming payload by adapting `zylo-bridge`'s `buildOpenAiPayload`
 * (zero forked message/memory formatting logic).
 */
export function buildRuntimeSsePayload(input: BuildRuntimeSsePayloadInput): Record<string, unknown> {
  const spec = RUNTIME_PAYLOAD_PROFILES[input.runtime];
  const temperature = input.temperature ?? 0.7;
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new Error('INVALID_TEMPERATURE: temperature must be a finite number in [0, 2].');
  }
  const base = buildOpenAiPayload(
    input.model,
    input.systemContext,
    input.userPrompt,
    input.vectorHits ?? [],
    temperature,
    {
      isLocal: spec.strip_local_thinking_params,
      ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
    },
  );

  const tokenLimit = input.maxTokens ?? (input.runtime === 'litert_lm' ? DEFAULT_LITERT_MAX_COMPLETION_TOKENS : undefined);
  if (tokenLimit !== undefined && (!Number.isSafeInteger(tokenLimit) || tokenLimit < 1)) {
    throw new Error('INVALID_MAX_TOKENS: token limit must be a positive integer.');
  }

  let payload: Record<string, unknown>;

  if (input.runtime === 'litert_lm') {
    const topK = input.topK ?? DEFAULT_LITERT_TOP_K;
    if (!Number.isSafeInteger(topK) || topK <= 1) {
      throw new Error('INVALID_TOP_K: LiteRT-LM serve routes require integer top_k > 1.');
    }
    const seed = input.seed ?? DEFAULT_LITERT_SEED;
    if (!Number.isSafeInteger(seed) || seed < 0) {
      throw new Error('INVALID_SEED: seed must be a non-negative integer.');
    }
    payload = {
      model: base.model,
      messages: base.messages,
      stream: true,
      temperature: base.temperature,
      top_k: topK,
      seed,
      max_completion_tokens: tokenLimit ?? DEFAULT_LITERT_MAX_COMPLETION_TOKENS,
    };
  } else if (input.runtime === 'openai_ofm') {
    payload = {
      model: base.model,
      messages: base.messages,
      stream: true,
      temperature: base.temperature,
      ...(base.max_tokens !== undefined ? { max_tokens: base.max_tokens } : {}),
    };
    if (input.allowGatewaySamplerFields) {
      if (input.topK !== undefined) {
        if (!Number.isSafeInteger(input.topK) || input.topK < 1) {
          throw new Error('INVALID_TOP_K: top_k must be a positive integer.');
        }
        payload['top_k'] = input.topK;
      }
      if (input.seed !== undefined) {
        if (!Number.isSafeInteger(input.seed) || input.seed < 0) {
          throw new Error('INVALID_SEED: seed must be a non-negative integer.');
        }
        payload['seed'] = input.seed;
      }
    }
  } else if (input.runtime === 'ollama') {
    const options: Record<string, unknown> = {
      temperature: base.temperature,
      ...(input.topK !== undefined ? { top_k: input.topK } : {}),
      ...(input.seed !== undefined ? { seed: input.seed } : {}),
      ...(tokenLimit !== undefined ? { num_predict: tokenLimit } : {}),
    };
    if (input.topK !== undefined && (!Number.isSafeInteger(input.topK) || input.topK < 1)) {
      throw new Error('INVALID_TOP_K: top_k must be a positive integer.');
    }
    if (input.seed !== undefined && (!Number.isSafeInteger(input.seed) || input.seed < 0)) {
      throw new Error('INVALID_SEED: seed must be a non-negative integer.');
    }
    payload = {
      model: base.model,
      messages: base.messages,
      stream: true,
      options,
    };
  } else {
    if (input.topK !== undefined && (!Number.isSafeInteger(input.topK) || input.topK < 1)) {
      throw new Error('INVALID_TOP_K: top_k must be a positive integer.');
    }
    if (input.seed !== undefined && (!Number.isSafeInteger(input.seed) || input.seed < 0)) {
      throw new Error('INVALID_SEED: seed must be a non-negative integer.');
    }
    payload = {
      model: base.model,
      messages: base.messages,
      stream: true,
      temperature: base.temperature,
      ...(input.topK !== undefined ? { top_k: input.topK } : {}),
      ...(input.seed !== undefined ? { seed: input.seed } : {}),
      ...(tokenLimit !== undefined ? { n_predict: tokenLimit } : {}),
    };
  }

  return spec.strip_local_thinking_params ? stripThinkingControlParams(payload) : payload;
}

const OPEN_TAG_RE = /^<think(?:\s[^>]*)?>/i;
const CLOSE_TAG_RE = /^<\/think\s*>/i;
const MAX_TAG_ATTR_BUFFER = 8192;

/**
 * Incremental chunk-safe `<think>...</think>` stripper.
 * Guaranteed parity with `zylo-bridge`'s `stripInlineThinking` on assembled text
 * (including chunk splits, nested blocks, orphan closing tags, and unclosed trailing `<think>`).
 */
export class StreamingThinkStripper {
  private rawBuf = '';
  private depth = 0;
  private inThinkChars = 0;
  private strippedCount = 0;
  private unclosedStripped = false;
  private thinkingCharsRemoved = 0;
  private justStripped = false;
  private visibleRaw = '';

  push(chunk: string): string {
    if (!chunk) return '';
    this.rawBuf += chunk;
    let deltaOut = '';

    const emitVisible = (slice: string): void => {
      if (!slice) return;
      const adjusted =
        this.justStripped && this.visibleRaw.endsWith(' ') && slice.startsWith(' ')
          ? slice.slice(1)
          : slice;
      this.justStripped = false;
      if (adjusted) {
        this.visibleRaw += adjusted;
        deltaOut += adjusted;
      }
    };

    while (this.rawBuf.length > 0) {
      const lt = this.rawBuf.indexOf('<');
      if (lt === -1) {
        if (this.depth === 0) {
          emitVisible(this.rawBuf);
        } else {
          this.inThinkChars += this.rawBuf.length;
        }
        this.rawBuf = '';
        break;
      }

      if (lt > 0) {
        const before = this.rawBuf.slice(0, lt);
        if (this.depth === 0) {
          emitVisible(before);
        } else {
          this.inThinkChars += before.length;
        }
        this.rawBuf = this.rawBuf.slice(lt);
      }

      const openMatch = OPEN_TAG_RE.exec(this.rawBuf);
      if (openMatch) {
        const len = openMatch[0].length;
        if (this.depth === 0) {
          this.inThinkChars = len;
        } else {
          this.inThinkChars += len;
        }
        this.depth += 1;
        this.rawBuf = this.rawBuf.slice(len);
        continue;
      }

      const closeMatch = CLOSE_TAG_RE.exec(this.rawBuf);
      if (closeMatch) {
        const len = closeMatch[0].length;
        if (this.depth > 0) {
          this.inThinkChars += len;
          this.depth -= 1;
          if (this.depth === 0) {
            this.thinkingCharsRemoved += this.inThinkChars;
            this.inThinkChars = 0;
            this.strippedCount += 1;
            this.justStripped = true;
          }
        } else {
          this.thinkingCharsRemoved += len;
          this.strippedCount += 1;
          this.justStripped = true;
        }
        this.rawBuf = this.rawBuf.slice(len);
        continue;
      }

      if (this.isPotentialThinkTagPrefix(this.rawBuf)) {
        break;
      }

      // Not a think tag; consume the single '<' literally and keep scanning.
      if (this.depth === 0) {
        emitVisible('<');
      } else {
        this.inThinkChars += 1;
      }
      this.rawBuf = this.rawBuf.slice(1);
    }

    return deltaOut;
  }

  finalize(): ThinkStripResult {
    if (this.depth > 0) {
      this.thinkingCharsRemoved += this.inThinkChars + this.rawBuf.length;
      this.inThinkChars = 0;
      this.rawBuf = '';
      this.strippedCount += 1;
      this.unclosedStripped = true;
    } else if (this.rawBuf.length > 0) {
      const slice = this.rawBuf;
      this.rawBuf = '';
      const adjusted =
        this.justStripped && this.visibleRaw.endsWith(' ') && slice.startsWith(' ')
          ? slice.slice(1)
          : slice;
      this.justStripped = false;
      this.visibleRaw += adjusted;
    }

    const cleaned = this.visibleRaw.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return {
      text: cleaned,
      strippedCount: this.strippedCount,
      unclosedStripped: this.unclosedStripped,
      thinkingCharsRemoved: this.thinkingCharsRemoved,
    };
  }

  get inThinkingBlock(): boolean {
    return this.depth > 0;
  }

  private isPotentialThinkTagPrefix(buf: string): boolean {
    if (buf.length > MAX_TAG_ATTR_BUFFER) return false;
    const lower = buf.toLowerCase();
    if (lower.length < 6 && '<think'.startsWith(lower)) return true;
    if (lower === '<think') return true;
    if (lower.startsWith('<think') && lower.length > 6) {
      const ch = lower[6];
      if (ch !== undefined && /\s/.test(ch) && !buf.includes('>')) {
        return true;
      }
    }
    if (lower.length < 7 && '</think'.startsWith(lower)) return true;
    if (lower === '</think') return true;
    if (lower.startsWith('</think') && lower.length > 7 && /^\s*$/.test(lower.slice(7))) {
      return true;
    }
    return false;
  }
}

export interface ParsedSseFrame {
  readonly event: string | null;
  readonly id: string | null;
  readonly data: string;
}

/**
 * Hand-written incremental SSE parser (zero external libs).
 * Handles CRLF/LF/CR line endings, split chunks, comments (`:`), multi-line `data:`.
 */
export class SseLineParser {
  private buffer = '';
  private eventType: string | null = null;
  private eventId: string | null = null;
  private dataLines: string[] = [];

  push(chunk: string): ParsedSseFrame[] {
    if (!chunk) return [];
    this.buffer += chunk;
    const frames: ParsedSseFrame[] = [];

    let idx = 0;
    while (idx < this.buffer.length) {
      const nl = this.buffer.indexOf('\n', idx);
      const cr = this.buffer.indexOf('\r', idx);
      let lineEnd = -1;
      let skipLen = 1;

      if (cr !== -1 && (nl === -1 || cr < nl)) {
        if (cr === this.buffer.length - 1) {
          // Wait for next chunk to tell bare CR from CRLF.
          break;
        }
        lineEnd = cr;
        skipLen = this.buffer[cr + 1] === '\n' ? 2 : 1;
      } else if (nl !== -1) {
        lineEnd = nl;
        skipLen = 1;
      } else {
        break;
      }

      const line = this.buffer.slice(idx, lineEnd);
      idx = lineEnd + skipLen;

      const frame = this.consumeLine(line);
      if (frame) frames.push(frame);
    }

    this.buffer = this.buffer.slice(idx);
    return frames;
  }

  flush(): ParsedSseFrame[] {
    const frames: ParsedSseFrame[] = [];
    if (this.buffer.length > 0) {
      const line = this.buffer.replace(/\r$/, '');
      this.buffer = '';
      const frame = this.consumeLine(line);
      if (frame) frames.push(frame);
    }
    const trailing = this.dispatch();
    if (trailing) frames.push(trailing);
    return frames;
  }

  private consumeLine(line: string): ParsedSseFrame | null {
    if (line === '') {
      return this.dispatch();
    }
    if (line.startsWith(':')) {
      return null;
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    if (field === 'data') {
      this.dataLines.push(value);
    } else if (field === 'event') {
      this.eventType = value;
    } else if (field === 'id' && !value.includes('\0')) {
      this.eventId = value;
    }
    return null;
  }

  private dispatch(): ParsedSseFrame | null {
    if (this.dataLines.length === 0) {
      this.eventType = null;
      return null;
    }
    const frame: ParsedSseFrame = {
      event: this.eventType,
      id: this.eventId,
      data: this.dataLines.join('\n'),
    };
    this.eventType = null;
    this.dataLines = [];
    return frame;
  }
}

export type StreamPhase =
  | 'idle'
  | 'connecting'
  | 'prefill'
  | 'thinking'
  | 'streaming'
  | 'complete'
  | 'aborted'
  | 'error';

export interface StreamStateEvent {
  readonly phase: StreamPhase;
  readonly elapsed_ms: number;
  readonly ttfb_ms: number | null;
  readonly chunks_received: number;
  readonly thinking_active: boolean;
  readonly detail?: string;
}

export interface StreamTurnOptions {
  readonly url: string;
  readonly runtime: SseRuntimeProfileId;
  readonly model: string;
  readonly systemContext: string;
  readonly userPrompt: string;
  readonly vectorHits?: readonly VectorSearchHit[];
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly topK?: number;
  readonly seed?: number;
  readonly allowGatewaySamplerFields?: boolean;
  readonly apiKey?: string;
  readonly vaultKeyRef?: string;
  readonly nativeBridge?: NativeBridge;
  readonly extraHeaders?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly fetchFn?: FetchLike;
  readonly onState?: (ev: StreamStateEvent) => void;
  readonly onVisibleDelta?: (delta: string) => void;
  readonly onRawChunk?: (rawText: string) => void;
  readonly onNativeStreamId?: (streamId: string) => void;
  readonly onNativeSeq?: (seq: number) => void;
}

export interface StreamTurnResult {
  readonly ok: boolean;
  readonly phase: 'complete' | 'aborted' | 'error';
  readonly runtime: SseRuntimeProfileId;
  readonly text: string;
  readonly raw_text: string;
  readonly thinking: ThinkStripResult;
  readonly elapsed_ms: number;
  readonly ttfb_ms: number | null;
  readonly chunks_received: number;
  readonly frames_received: number;
  readonly error_code: string | null;
  readonly error_message: string | null;
}

function extractDeltaFromJsonPayload(runtime: SseRuntimeProfileId, payload: unknown): {
  readonly content: string;
  readonly reasoning: string;
  readonly done: boolean;
} {
  if (typeof payload !== 'object' || payload === null) {
    return { content: '', reasoning: '', done: false };
  }
  const rec = payload as Record<string, unknown>;
  if (runtime === 'ollama') {
    const msg = rec['message'] as Record<string, unknown> | undefined;
    const content = typeof msg?.['content'] === 'string' ? msg['content'] : '';
    const reasoning = typeof msg?.['thinking'] === 'string' ? msg['thinking'] : '';
    return { content, reasoning, done: rec['done'] === true };
  }

  const choices = rec['choices'];
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown> | undefined;
    const delta = first?.['delta'] as Record<string, unknown> | undefined;
    const msg = first?.['message'] as Record<string, unknown> | undefined;
    const content =
      typeof delta?.['content'] === 'string'
        ? delta['content']
        : typeof msg?.['content'] === 'string'
          ? msg['content']
          : typeof first?.['text'] === 'string'
            ? first['text']
            : '';
    const reasoning =
      typeof delta?.['reasoning_content'] === 'string'
        ? delta['reasoning_content']
        : typeof delta?.['thinking'] === 'string'
          ? delta['thinking']
          : '';
    const finishReason = first?.['finish_reason'];
    return { content, reasoning, done: typeof finishReason === 'string' && finishReason.length > 0 };
  }

  if (typeof rec['content'] === 'string') {
    return { content: rec['content'], reasoning: '', done: rec['stop'] === true };
  }
  return { content: '', reasoning: '', done: false };
}

/**
 * Executes a live streaming SSE (or Ollama NDJSON) request via native `fetch` + `ReadableStream`.
 * Supports external AbortController cancellation, honest prefill/thinking state transitions,
 * incremental `<think>` stripping, and secret redaction.
 */
export async function streamRuntimeTurn(options: StreamTurnOptions): Promise<StreamTurnResult> {
  const startedAt = Date.now();
  const secrets = options.apiKey ? [options.apiKey] : [];
  const fetchFn: FetchLike = options.fetchFn ?? globalThis.fetch;
  const spec = RUNTIME_PAYLOAD_PROFILES[options.runtime];
  const timeoutMs =
    options.timeoutMs ?? (spec.strip_local_thinking_params ? DEFAULT_LOCAL_SSE_TIMEOUT_MS : DEFAULT_API_SSE_TIMEOUT_MS);

  const combined = new AbortController();
  let timedOut = false;
  let externalAborted = false;

  const onExternalAbort = (): void => {
    externalAborted = true;
    combined.abort(options.signal?.reason);
  };

  if (options.signal) {
    if (options.signal.aborted) {
      return {
        ok: false,
        phase: 'aborted',
        runtime: options.runtime,
        text: '',
        raw_text: '',
        thinking: { text: '', strippedCount: 0, unclosedStripped: false, thinkingCharsRemoved: 0 },
        elapsed_ms: Date.now() - startedAt,
        ttfb_ms: null,
        chunks_received: 0,
        frames_received: 0,
        error_code: 'ABORTED',
        error_message: 'Request aborted before dispatch.',
      };
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          combined.abort(new Error('timeout'));
        }, timeoutMs)
      : null;

  let ttfbMs: number | null = null;
  let chunksReceived = 0;
  let framesReceived = 0;
  let rawText = '';
  let lastPhase: StreamPhase = 'idle';
  const thinkStripper = new StreamingThinkStripper();
  const sseParser = new SseLineParser();
  let ndjsonBuf = '';

  const emitState = (phase: StreamPhase, thinkingActive: boolean, detail?: string): void => {
    lastPhase = phase;
    options.onState?.({
      phase,
      elapsed_ms: Date.now() - startedAt,
      ttfb_ms: ttfbMs,
      chunks_received: chunksReceived,
      thinking_active: thinkingActive,
      ...(detail !== undefined ? { detail } : {}),
    });
  };

  const handleModelText = (piece: string, isReasoningChannel: boolean): void => {
    if (isReasoningChannel) {
      if (lastPhase !== 'thinking') {
        emitState('thinking', true);
      }
      return;
    }
    if (!piece) return;
    rawText += piece;
    options.onRawChunk?.(piece);
    const visibleDelta = thinkStripper.push(piece);
    if (thinkStripper.inThinkingBlock) {
      if (lastPhase !== 'thinking') {
        emitState('thinking', true);
      }
      return;
    }
    if (visibleDelta) {
      emitState('streaming', false);
      options.onVisibleDelta?.(visibleDelta);
    }
  };

  const processDataPayload = (dataStr: string): { readonly done: boolean; readonly sentinelDone: boolean } => {
    const trimmed = dataStr.trim();
    if (!trimmed) return { done: false, sentinelDone: false };
    if (trimmed === '[DONE]') return { done: true, sentinelDone: true };
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const ext = extractDeltaFromJsonPayload(options.runtime, parsed);
      if (ext.reasoning) {
        handleModelText(ext.reasoning, true);
      }
      if (ext.content) {
        handleModelText(ext.content, false);
      }
      return { done: ext.done, sentinelDone: false };
    } catch {
      return { done: false, sentinelDone: false };
    }
  };

  try {
    const payload = buildRuntimeSsePayload({
      runtime: options.runtime,
      model: options.model,
      systemContext: options.systemContext,
      userPrompt: options.userPrompt,
      ...(options.vectorHits !== undefined ? { vectorHits: options.vectorHits } : {}),
      ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      ...(options.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {}),
      ...(options.topK !== undefined ? { topK: options.topK } : {}),
      ...(options.seed !== undefined ? { seed: options.seed } : {}),
      ...(options.allowGatewaySamplerFields !== undefined
        ? { allowGatewaySamplerFields: options.allowGatewaySamplerFields }
        : {}),
    });

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: options.runtime === 'ollama' ? 'application/x-ndjson, application/json' : 'text/event-stream, application/json',
      ...(options.extraHeaders ?? {}),
      ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
    };

    emitState('connecting', false);

    if (options.nativeBridge?.isNative && !options.fetchFn) {
      const nativeHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: options.runtime === 'ollama' ? 'application/x-ndjson, application/json' : 'text/event-stream, application/json',
        ...(options.extraHeaders ?? {}),
        ...(!options.vaultKeyRef && options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
      };
      let nativeStreamId: string | null = null;
      let finishResolve: ((ev: { kind: 'done' | 'error' | 'aborted' | 'rate_limited'; data: string; retryAfterMs?: number }) => void) | null = null;
      const finished = new Promise<{ kind: 'done' | 'error' | 'aborted' | 'rate_limited'; data: string; retryAfterMs?: number }>((resolve) => {
        finishResolve = resolve;
      });
      const seenSeq = new Set<number>();
      let sawSentinelDone = false;

      const onNativeAbort = (): void => {
        if (nativeStreamId) {
          void options.nativeBridge?.sseAbort(nativeStreamId);
        }
        finishResolve?.({ kind: 'aborted', data: 'aborted' });
      };
      combined.signal.addEventListener('abort', onNativeAbort, { once: true });

      const handleNativeChunk = (ev: {
        streamId: string;
        seq: number;
        kind: 'data' | 'done' | 'error' | 'aborted' | 'rate_limited';
        data: string;
        retryAfterMs?: number;
      }): void => {
        if (!nativeStreamId || ev.streamId !== nativeStreamId) return;
        if (ev.seq > 0) {
          if (seenSeq.has(ev.seq)) return;
          seenSeq.add(ev.seq);
          options.onNativeSeq?.(ev.seq);
        }
        if (ev.kind === 'data') {
          if (ttfbMs === null) {
            ttfbMs = Date.now() - startedAt;
            emitState('prefill', false);
          }
          chunksReceived += 1;
          framesReceived += 1;
          const status = processDataPayload(ev.data);
          if (status.sentinelDone) {
            sawSentinelDone = true;
            finishResolve?.({ kind: 'done', data: '' });
          }
          return;
        }
        finishResolve?.({
          kind: ev.kind,
          data: ev.data,
          ...(ev.retryAfterMs !== undefined ? { retryAfterMs: ev.retryAfterMs } : {}),
        });
      };

      const unlisten = options.nativeBridge.onSseChunk(handleNativeChunk);

      try {
        nativeStreamId = await options.nativeBridge.sseOpen({
          url: options.url,
          method: 'POST',
          body: JSON.stringify(payload),
          headers: nativeHeaders,
          ...(options.vaultKeyRef ? { vaultKeyRef: options.vaultKeyRef } : {}),
          runtime: options.runtime,
          timeoutMs,
        });
        if (!nativeStreamId) {
          unlisten();
          combined.signal.removeEventListener('abort', onNativeAbort);
          // Fall through to fetch if native command unavailable.
        } else {
          options.onNativeStreamId?.(nativeStreamId);
          emitState('prefill', false);
          // Drain any chunks emitted before sseOpen's invoke promise resolved; seenSeq deduplicates.
          void options.nativeBridge
            .sseReplay(nativeStreamId, 0)
            .then((buffered) => {
              for (const ev of buffered) handleNativeChunk(ev);
            })
            .catch(() => {});
          const terminal = await finished;
          if (!sawSentinelDone && terminal.kind === 'done') {
            for (const frame of sseParser.flush()) {
              framesReceived += 1;
              processDataPayload(frame.data);
            }
          }
          const thinking = thinkStripper.finalize();
          if (terminal.kind === 'done') {
            emitState('complete', false);
            return {
              ok: true,
              phase: 'complete',
              runtime: options.runtime,
              text: thinking.text,
              raw_text: rawText,
              thinking,
              elapsed_ms: Date.now() - startedAt,
              ttfb_ms: ttfbMs,
              chunks_received: chunksReceived,
              frames_received: framesReceived,
              error_code: null,
              error_message: null,
            };
          }
          if (terminal.kind === 'aborted' || externalAborted) {
            emitState('aborted', false, terminal.data || 'aborted');
            return {
              ok: false,
              phase: 'aborted',
              runtime: options.runtime,
              text: '',
              raw_text: rawText,
              thinking,
              elapsed_ms: Date.now() - startedAt,
              ttfb_ms: ttfbMs,
              chunks_received: chunksReceived,
              frames_received: framesReceived,
              error_code: 'ABORTED',
              error_message: redactSecrets(terminal.data || 'Request aborted.', secrets),
            };
          }
          const isRateLimited = terminal.kind === 'rate_limited';
          const safeMsg = redactSecrets(
            isRateLimited
              ? `HTTP 429 rate limited${terminal.retryAfterMs ? ` (retry after ${terminal.retryAfterMs} ms)` : ''}.`
              : terminal.data || 'Native SSE stream failed.',
            secrets,
          );
          emitState('error', false, safeMsg);
          return {
            ok: false,
            phase: 'error',
            runtime: options.runtime,
            text: '',
            raw_text: rawText,
            thinking,
            elapsed_ms: Date.now() - startedAt,
            ttfb_ms: ttfbMs,
            chunks_received: chunksReceived,
            frames_received: framesReceived,
            error_code: isRateLimited ? 'RATE_LIMIT_429' : timedOut ? 'TIMEOUT' : 'FETCH_ERROR',
            error_message: safeMsg,
          };
        }
      } finally {
        unlisten();
        combined.signal.removeEventListener('abort', onNativeAbort);
      }
    }

    const response = await fetchFn(options.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: combined.signal,
    });

    if (!response.ok) {
      let bodyText = '';
      try {
        bodyText = await response.text();
      } catch {
        bodyText = '';
      }
      const errCode = response.status === 429 ? 'RATE_LIMIT_429' : 'HTTP_ERROR';
      const safeMsg = redactSecrets(
        `HTTP ${response.status}${bodyText ? `: ${bodyText.slice(0, 240)}` : ''}`,
        secrets,
      );
      emitState('error', false, safeMsg);
      return {
        ok: false,
        phase: 'error',
        runtime: options.runtime,
        text: '',
        raw_text: '',
        thinking: { text: '', strippedCount: 0, unclosedStripped: false, thinkingCharsRemoved: 0 },
        elapsed_ms: Date.now() - startedAt,
        ttfb_ms: ttfbMs,
        chunks_received: chunksReceived,
        frames_received: framesReceived,
        error_code: errCode,
        error_message: safeMsg,
      };
    }

    emitState('prefill', false);

    if (!response.body || typeof response.body.getReader !== 'function') {
      const textBody = await response.text();
      ttfbMs = Date.now() - startedAt;
      chunksReceived = 1;
      processDataPayload(textBody);
    } else {
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: false });
      let sawSentinelDone = false;
      try {
        while (!sawSentinelDone) {
          const { done, value } = await reader.read();
          if (done) break;
          if (ttfbMs === null) {
            ttfbMs = Date.now() - startedAt;
          }
          chunksReceived += 1;
          const decoded = decoder.decode(value, { stream: true });

          if (options.runtime === 'ollama') {
            ndjsonBuf += decoded;
            let nl = ndjsonBuf.indexOf('\n');
            while (nl !== -1) {
              const line = ndjsonBuf.slice(0, nl).trim();
              ndjsonBuf = ndjsonBuf.slice(nl + 1);
              if (line) {
                framesReceived += 1;
                const status = processDataPayload(line);
                if (status.done) {
                  sawSentinelDone = true;
                  break;
                }
              }
              nl = ndjsonBuf.indexOf('\n');
            }
          } else {
            const frames = sseParser.push(decoded);
            for (const frame of frames) {
              framesReceived += 1;
              const status = processDataPayload(frame.data);
              if (status.sentinelDone) {
                sawSentinelDone = true;
                break;
              }
            }
          }
        }
        if (sawSentinelDone) {
          await reader.cancel().catch(() => {});
        } else {
          const tail = decoder.decode();
          if (options.runtime === 'ollama') {
            ndjsonBuf += tail;
            if (ndjsonBuf.trim()) {
              framesReceived += 1;
              processDataPayload(ndjsonBuf);
            }
          } else {
            for (const frame of [...sseParser.push(tail), ...sseParser.flush()]) {
              framesReceived += 1;
              if (processDataPayload(frame.data).sentinelDone) break;
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
    }

    const thinking = thinkStripper.finalize();
    emitState('complete', false);
    return {
      ok: true,
      phase: 'complete',
      runtime: options.runtime,
      text: thinking.text,
      raw_text: rawText,
      thinking,
      elapsed_ms: Date.now() - startedAt,
      ttfb_ms: ttfbMs,
      chunks_received: chunksReceived,
      frames_received: framesReceived,
      error_code: null,
      error_message: null,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactSecrets(rawMsg, secrets);
    const isAbort =
      externalAborted ||
      (err instanceof Error && err.name === 'AbortError') ||
      combined.signal.aborted;

    if (timedOut) {
      emitState('error', false, safeMsg);
      return {
        ok: false,
        phase: 'error',
        runtime: options.runtime,
        text: '',
        raw_text: rawText,
        thinking: thinkStripper.finalize(),
        elapsed_ms: Date.now() - startedAt,
        ttfb_ms: ttfbMs,
        chunks_received: chunksReceived,
        frames_received: framesReceived,
        error_code: 'TIMEOUT',
        error_message: safeMsg,
      };
    }

    if (isAbort) {
      emitState('aborted', false, safeMsg);
      return {
        ok: false,
        phase: 'aborted',
        runtime: options.runtime,
        text: '',
        raw_text: rawText,
        thinking: thinkStripper.finalize(),
        elapsed_ms: Date.now() - startedAt,
        ttfb_ms: ttfbMs,
        chunks_received: chunksReceived,
        frames_received: framesReceived,
        error_code: 'ABORTED',
        error_message: safeMsg,
      };
    }

    const errCode = /ECONNREFUSED|Failed to fetch/i.test(safeMsg) ? 'ECONNREFUSED' : 'FETCH_ERROR';
    emitState('error', false, safeMsg);
    return {
      ok: false,
      phase: 'error',
      runtime: options.runtime,
      text: '',
      raw_text: rawText,
      thinking: thinkStripper.finalize(),
      elapsed_ms: Date.now() - startedAt,
      ttfb_ms: ttfbMs,
      chunks_received: chunksReceived,
      frames_received: framesReceived,
      error_code: errCode,
      error_message: safeMsg,
    };
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (options.signal) options.signal.removeEventListener('abort', onExternalAbort);
  }
}
