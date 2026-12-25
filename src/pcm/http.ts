import {
  PcmStoreError,
  type PcmDecisionInput,
  type PcmDecisionListParams,
  type PcmDecisionRecord,
  type PcmMemoryInput,
  type PcmMemoryRecord,
  type PcmMemorySearchParams,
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
}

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

function parseJsonRpcEnvelope(rawBody: string, contentType: string): unknown {
  const trimmed = rawBody.trim();
  if (!trimmed) {
    throw new PcmStoreError('INVALID_RESPONSE', 'Empty response body from PCM server');
  }

  let candidateText = trimmed;
  if (contentType.includes('text/event-stream') || trimmed.startsWith('event:') || trimmed.startsWith('data:')) {
    const dataLines = trimmed
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter((line) => line.length > 0);
    const lastData = dataLines[dataLines.length - 1];
    if (!lastData) {
      throw new PcmStoreError('INVALID_RESPONSE', 'SSE response contained no JSON-RPC data payload');
    }
    candidateText = lastData;
  }

  try {
    return JSON.parse(candidateText) as unknown;
  } catch {
    throw new PcmStoreError('INVALID_RESPONSE', 'PCM server returned malformed JSON');
  }
}

/**
 * Zero-dependency HTTP/MCP client adapter communicating strictly over
 * Streamable HTTP JSON-RPC 2.0 with Railway PCM v4.
 *
 * Uses `?profile=full` only for tools outside core/standard
 * (`pcm_decision_append`, `pcm_decision_list`). Never prints, logs, or includes
 * `apiKey` in errors or serialized snapshots.
 */
export class HttpMcpPcmStore implements PcmStore {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchFn: FetchLike;
  private requestId = 0;

  constructor(config: HttpMcpPcmStoreConfig) {
    this.baseUrl = validateEndpoint(config.endpointUrl);
    if (typeof config.apiKey !== 'string' || config.apiKey.trim().length === 0) {
      throw new PcmStoreError('INVALID_CONFIG', 'apiKey must be a non-empty string');
    }
    this.apiKey = config.apiKey;
    const defaultFetch = globalThis.fetch as unknown as FetchLike | undefined;
    const resolvedFetch = config.fetchFn ?? defaultFetch;
    if (typeof resolvedFetch !== 'function') {
      throw new PcmStoreError('INVALID_CONFIG', 'No fetch implementation available');
    }
    this.fetchFn = resolvedFetch;
  }

  toJSON(): Record<string, string> {
    return {
      adapter: 'HttpMcpPcmStore',
      endpointUrl: this.baseUrl,
    };
  }

  private redactSecret(message: string): string {
    return this.apiKey ? message.split(this.apiKey).join('[REDACTED]') : message;
  }

  private buildUrl(profile?: 'core' | 'standard' | 'full'): string {
    const parsed = new URL(this.baseUrl);
    if (profile) {
      parsed.searchParams.set('profile', profile);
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

    const response = await this.fetchFn(this.buildUrl(profile), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: this.requestId,
        method: 'tools/call',
        params: {
          name: toolName,
          arguments: cleanArgs,
        },
      }),
    });

    const rawText = await response.text();
    if (!response.ok) {
      throw new PcmStoreError(
        'HTTP_ERROR',
        `PCM request for "${toolName}" failed with HTTP ${response.status}`,
        response.status,
      );
    }

    const contentType = response.headers.get('content-type') ?? '';
    const rpc = parseJsonRpcEnvelope(rawText, contentType);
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
      const msg = typeof errObj['message'] === 'string' ? errObj['message'] : `PCM tool "${toolName}" failed`;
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

  async searchMemories(params: PcmMemorySearchParams): Promise<readonly PcmMemoryRecord[]> {
    const data = await this.callTool<
      readonly PcmMemoryRecord[] | { readonly items?: readonly PcmMemoryRecord[] }
    >('pcm_memory_search', params);
    if (Array.isArray(data)) return data;
    if (isPlainObject(data) && Array.isArray(data['items'])) return data['items'];
    throw new PcmStoreError('INVALID_RESPONSE', 'Unexpected shape from pcm_memory_search');
  }
}
