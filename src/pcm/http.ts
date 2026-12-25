import {
  PcmStoreError,
  type PcmDecisionInput,
  type PcmDecisionListParams,
  type PcmDecisionRecord,
  type PcmMemoryForgetInput,
  type PcmMemoryForgetResult,
  type PcmMemoryInput,
  type PcmMemoryRecord,
  type PcmMemorySearchParams,
  type PcmMemoryUpdateInput,
  type PcmStore,
  type PcmWriteResult,
} from './types.js';
import { assertNoForbiddenKeys, isPlainObject } from '../world/shared.js';

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface HttpMcpPcmStoreConfig {
  readonly endpointUrl: string;
  readonly apiKey: string;
  readonly fetchFn?: FetchLike;
  readonly timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const FORBIDDEN_NAMESPACE_KEYS = new Set(['namespace', 'namespace_id']);

function validateEndpoint(rawUrl: string): string {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new PcmStoreError('INVALID_CONFIG', 'endpointUrl must be a non-empty URL string');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new PcmStoreError('INVALID_CONFIG', 'endpointUrl must be a valid absolute URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new PcmStoreError('INVALID_CONFIG', 'endpointUrl must use http: or https: protocol');
  }
  if (parsed.username || parsed.password) {
    throw new PcmStoreError('INVALID_CONFIG', 'endpointUrl must not embed credentials');
  }
  parsed.hash = '';
  return parsed.toString();
}

function assertSafeArgs(args: unknown): Record<string, unknown> {
  if (!isPlainObject(args)) {
    throw new PcmStoreError('INVALID_INPUT', 'PCM tool arguments must be a plain object');
  }
  for (const key of Object.keys(args)) {
    if (FORBIDDEN_NAMESPACE_KEYS.has(key)) {
      throw new PcmStoreError(
        'NAMESPACE_MISMATCH',
        `Caller-supplied "${key}" is forbidden on PCM boundary`,
      );
    }
  }
  assertNoForbiddenKeys(args, 'arguments');
  return args;
}

function stripUndefined(args: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(args)) {
    const val = args[key];
    if (val !== undefined) {
      clean[key] = val;
    }
  }
  return clean;
}

function parseJsonRpcEnvelope(
  rawBody: string,
  contentType: string,
  expectedId: number,
): unknown {
  const trimmed = rawBody.trim();
  if (!trimmed) {
    throw new PcmStoreError('INVALID_RESPONSE', 'Empty response body from PCM server');
  }

  const looksLikeSse =
    contentType.includes('text/event-stream') ||
    trimmed.startsWith('event:') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith(':');

  if (!looksLikeSse) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      throw new PcmStoreError('INVALID_RESPONSE', 'PCM server returned malformed JSON');
    }
  }

  // Group multi-line SSE event blocks cleanly; ignore comments, keepalives, and non-matching frames.
  const blocks = trimmed.split(/\r?\n\r?\n/);
  const parsedCandidates: unknown[] = [];

  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const dataParts: string[] = [];
    for (const line of lines) {
      if (line.startsWith(':') || line.length === 0) continue;
      if (line.startsWith('data:')) {
        dataParts.push(line.slice(5).replace(/^ /, ''));
      }
    }
    if (dataParts.length === 0) continue;
    const joined = dataParts.join('\n').trim();
    if (!joined || joined === '[DONE]') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(joined) as unknown;
    } catch {
      throw new PcmStoreError('INVALID_RESPONSE', 'SSE stream contained malformed JSON frame');
    }
    if (isPlainObject(parsed) && parsed['jsonrpc'] === '2.0') {
      if (parsed['id'] === expectedId) {
        return parsed;
      }
      parsedCandidates.push(parsed);
    }
  }

  if (parsedCandidates.length > 0) {
    return parsedCandidates[parsedCandidates.length - 1];
  }
  throw new PcmStoreError('INVALID_RESPONSE', 'SSE response contained no JSON-RPC data payload');
}

/**
 * Zero-dependency HTTP/MCP client adapter communicating strictly over
 * Streamable HTTP JSON-RPC 2.0 with Railway PCM v4.
 *
 * Uses `?profile=full` only for tools outside core/standard
 * (`pcm_decision_append`, `pcm_decision_list`), `?profile=standard` for
 * `pcm_memory_update`/`pcm_memory_forget`, and base endpoint for core tools.
 * Never prints, logs, or includes `apiKey` in errors or serialized snapshots.
 */
export class HttpMcpPcmStore implements PcmStore {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchFn: FetchLike;
  private readonly timeoutMs: number;
  private requestId = 0;

  constructor(config: HttpMcpPcmStoreConfig) {
    this.baseUrl = validateEndpoint(config.endpointUrl);
    if (typeof config.apiKey !== 'string' || config.apiKey.trim().length === 0) {
      throw new PcmStoreError('INVALID_CONFIG', 'apiKey must be a non-empty string');
    }
    const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs < 1) {
      throw new PcmStoreError('INVALID_CONFIG', 'timeoutMs must be a positive finite number');
    }
    this.apiKey = config.apiKey;
    this.timeoutMs = timeoutMs;
    const defaultFetch = globalThis.fetch as unknown as FetchLike | undefined;
    const resolvedFetch = config.fetchFn ?? defaultFetch;
    if (typeof resolvedFetch !== 'function') {
      throw new PcmStoreError('INVALID_CONFIG', 'No fetch implementation available');
    }
    this.fetchFn = resolvedFetch;
  }

  toJSON(): Record<string, string | number> {
    return {
      adapter: 'HttpMcpPcmStore',
      endpointUrl: this.baseUrl,
      timeoutMs: this.timeoutMs,
    };
  }

  private redactSecret(message: string): string {
    return this.apiKey ? message.split(this.apiKey).join('[REDACTED]') : message;
  }

  private buildUrl(profile?: 'core' | 'standard' | 'full'): string {
    const parsed = new URL(this.baseUrl);
    if (profile) {
      parsed.searchParams.set('profile', profile);
    } else {
      parsed.searchParams.delete('profile');
    }
    return parsed.toString();
  }

  private async callTool<TData>(
    toolName: string,
    args: unknown,
    profile?: 'core' | 'standard' | 'full',
  ): Promise<TData> {
    const cleanArgs = stripUndefined(assertSafeArgs(args));
    this.requestId += 1;
    const reqId = this.requestId;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Awaited<ReturnType<FetchLike>>;
    let rawText: string;
    try {
      response = await this.fetchFn(this.buildUrl(profile), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: reqId,
          method: 'tools/call',
          params: {
            name: toolName,
            arguments: cleanArgs,
          },
        }),
        signal: controller.signal,
      });
      rawText = await response.text();
    } catch (err: unknown) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw new PcmStoreError(
          'TIMEOUT',
          `PCM request for "${toolName}" timed out after ${this.timeoutMs}ms`,
        );
      }
      const msg = err instanceof Error ? err.message : 'Network error calling PCM server';
      throw new PcmStoreError('NETWORK_ERROR', this.redactSecret(msg));
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw new PcmStoreError(
        'HTTP_ERROR',
        `PCM request for "${toolName}" failed with HTTP ${response.status}`,
        response.status,
      );
    }

    const contentType = response.headers.get('content-type') ?? '';
    const rpc = parseJsonRpcEnvelope(rawText, contentType, reqId);
    if (!isPlainObject(rpc)) {
      throw new PcmStoreError('INVALID_RESPONSE', 'Expected JSON-RPC object from PCM server');
    }
    if (rpc['error'] !== undefined && rpc['error'] !== null) {
      const errObj = isPlainObject(rpc['error']) ? rpc['error'] : {};
      const msg = typeof errObj['message'] === 'string' ? errObj['message'] : 'JSON-RPC error';
      throw new PcmStoreError('JSON_RPC_ERROR', this.redactSecret(msg));
    }

    const result = rpc['result'];
    if (!isPlainObject(result)) {
      throw new PcmStoreError('INVALID_RESPONSE', 'Missing JSON-RPC result object');
    }
    const content = result['content'];
    if (!Array.isArray(content) || content.length === 0 || !isPlainObject(content[0])) {
      throw new PcmStoreError('INVALID_RESPONSE', 'Missing MCP content array in PCM result');
    }
    const text = content[0]['text'];
    if (typeof text !== 'string') {
      throw new PcmStoreError('INVALID_RESPONSE', 'Expected JSON text payload in MCP content[0]');
    }

    let payload: unknown;
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      if (result['isError'] === true) {
        throw new PcmStoreError('MCP_TOOL_ERROR', this.redactSecret(text));
      }
      throw new PcmStoreError('INVALID_RESPONSE', 'Malformed JSON inside MCP tool text payload');
    }

    if (!isPlainObject(payload)) {
      throw new PcmStoreError('INVALID_RESPONSE', 'Expected PCM tool response object');
    }
    if (payload['ok'] !== true || result['isError'] === true) {
      const errObj = isPlainObject(payload['error']) ? payload['error'] : {};
      const code = typeof errObj['code'] === 'string' ? errObj['code'] : 'PCM_TOOL_ERROR';
      const msg =
        typeof errObj['message'] === 'string'
          ? errObj['message']
          : `PCM tool "${toolName}" failed`;
      throw new PcmStoreError(code, this.redactSecret(msg));
    }

    return payload['data'] as TData;
  }

  async appendDecision(input: PcmDecisionInput): Promise<PcmWriteResult<PcmDecisionRecord>> {
    return this.callTool<PcmWriteResult<PcmDecisionRecord>>(
      'pcm_decision_append',
      input,
      'full',
    );
  }

  async listDecisions(params: PcmDecisionListParams): Promise<readonly PcmDecisionRecord[]> {
    const data = await this.callTool<
      readonly PcmDecisionRecord[] | { readonly items?: readonly PcmDecisionRecord[] }
    >('pcm_decision_list', params, 'full');
    if (Array.isArray(data)) return data;
    if (isPlainObject(data) && Array.isArray(data['items'])) return data['items'];
    throw new PcmStoreError('INVALID_RESPONSE', 'Unexpected shape from pcm_decision_list');
  }

  async createMemory(input: PcmMemoryInput): Promise<PcmWriteResult<PcmMemoryRecord>> {
    return this.callTool<PcmWriteResult<PcmMemoryRecord>>('pcm_memory_create', input);
  }

  async updateMemory(input: PcmMemoryUpdateInput): Promise<PcmWriteResult<PcmMemoryRecord>> {
    return this.callTool<PcmWriteResult<PcmMemoryRecord>>(
      'pcm_memory_update',
      input,
      'standard',
    );
  }

  async forgetMemory(input: PcmMemoryForgetInput): Promise<PcmWriteResult<PcmMemoryForgetResult>> {
    return this.callTool<PcmWriteResult<PcmMemoryForgetResult>>(
      'pcm_memory_forget',
      input,
      'standard',
    );
  }

  async searchMemories(params: PcmMemorySearchParams): Promise<readonly PcmMemoryRecord[]> {
    const data = await this.callTool<
      readonly PcmMemoryRecord[] | { readonly items?: readonly PcmMemoryRecord[] }
    >('pcm_memory_search', params);
    if (Array.isArray(data)) return data;
    if (isPlainObject(data) && Array.isArray(data['items'])) return data['items'];
    throw new PcmStoreError('INVALID_RESPONSE', 'Unexpected shape from pcm_memory_search');
  }
}
