import { ZyloDevError } from './errors.js';
import { scanJsonSafety } from './renderer.js';

export const PROFILE_SCHEMA_VERSION = '1.0.0' as const;
export const COMPUTE_BACKENDS = ['auto', 'vulkan', 'opencl', 'cpu'] as const;
export type ComputeBackend = (typeof COMPUTE_BACKENDS)[number];

export const ROUTING_MODES = ['combo', 'local_only', 'api_only'] as const;
export type RoutingMode = (typeof ROUTING_MODES)[number];

export const VECTOR_BACKENDS = ['auto', 'sqlite', 'json', 'indexeddb', 'opfs', 'memory'] as const;
export type VectorBackend = (typeof VECTOR_BACKENDS)[number];

export const PROVIDER_CONTENT_TIERS = ['permissive', 'standard', 'strict'] as const;
export type ProviderContentTier = (typeof PROVIDER_CONTENT_TIERS)[number];

export const MAX_PROFILE_BYTES = 256 * 1024;

/**
 * M0 timeout defaults aligned with T6 and mem_intern_capability_profile:
 * never cut off generation at 30s — 60-70s+ silent thinking is legal on API/OFM routes,
 * and real on-device Gemma-4-E4B-it probes can take ~20-42s under thermal load.
 */
export const DEFAULT_LOCAL_TIMEOUT_MS = 90_000;
export const DEFAULT_API_TIMEOUT_MS = 120_000;
export const DEFAULT_API_MAX_TOKENS = 20_480;
export const DEFAULT_CONTEXT_OVERFLOW_TOKENS = 4_096;
export const DEFAULT_MAX_RATE_LIMIT_RETRIES = 1;
export const OFM_LOOPBACK_PORTS: readonly number[] = [18900, 18899];

const PROFILE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const ENV_VAR_NAME_RE = /^[A-Z_][A-Z0-9_]{0,127}$/;

/**
 * Aligned with mem_intern_capability_profile (validated 2026-12-30 baseline):
 * Local thinking-OFF intern handles L1/L2/L4/L5/prose by default.
 * API tier is reserved for >4k context overflow, explicit heavy-reasoning escalation,
 * or when local inference is unavailable.
 */
export const DEFAULT_LOCAL_TASKS = [
  'formatting',
  'drift_l1',
  'drift_l2',
  'canon_l4',
  'canon_l5',
  'story_turn',
  'prose',
  'npc_whisper',
  'micro_check',
  'summary',
  'tagging',
  'title_gen',
] as const;

export const DEFAULT_API_TASKS = [
  'deep_reasoning',
  'divergence_ripple',
  'aftermath_plan',
  'plot_arc',
] as const;

export interface LocalModelConfig {
  readonly enabled: boolean;
  readonly base_url: string;
  readonly model: string;
  readonly backend: ComputeBackend;
  readonly llama_bin: string | null;
  readonly model_path: string | null;
  readonly timeout_ms: number;
  readonly threads: number;
  readonly gpu_layers: number;
  readonly extra_args: readonly string[];
  readonly content_tier?: ProviderContentTier;
  readonly max_tokens?: number;
}

export interface ApiModelConfig {
  readonly enabled: boolean;
  readonly base_url: string;
  readonly model: string;
  readonly api_key_env: string | null;
  readonly timeout_ms: number;
  readonly content_tier?: ProviderContentTier;
  readonly max_tokens?: number;
  readonly ofm_gateway?: boolean;
  readonly ofm_session_prefix?: string;
  readonly max_rate_limit_retries?: number;
}

export interface RoutingConfig {
  readonly mode: RoutingMode;
  readonly air_gap: boolean;
  readonly degrade_to_local: boolean;
  readonly local_tasks: readonly string[];
  readonly api_tasks: readonly string[];
  readonly context_overflow_tokens?: number;
  readonly local_first?: boolean;
}

export interface VectorStoreProfileConfig {
  readonly enabled: boolean;
  readonly backend: VectorBackend;
  readonly db_path: string | null;
  readonly dim: number;
  readonly top_k: number;
  readonly vss_extension_path: string | null;
}

export interface LanHostProfileConfig {
  readonly enabled: boolean;
  readonly host: string;
  readonly port: number;
  readonly auth_token_env: string | null;
}

export interface ByomProfile {
  readonly profile_version: typeof PROFILE_SCHEMA_VERSION;
  readonly name: string;
  readonly local: LocalModelConfig;
  readonly api: ApiModelConfig;
  readonly routing: RoutingConfig;
  readonly vector_store: VectorStoreProfileConfig;
  readonly lan_host: LanHostProfileConfig;
}

export interface RedactedByomProfile {
  readonly profile_version: typeof PROFILE_SCHEMA_VERSION;
  readonly name: string;
  readonly local: LocalModelConfig;
  readonly api: ApiModelConfig & { readonly api_key_configured: boolean };
  readonly routing: RoutingConfig;
  readonly vector_store: VectorStoreProfileConfig;
  readonly lan_host: LanHostProfileConfig & { readonly auth_token_configured: boolean };
}

export interface HardwareComputeReport {
  readonly selected_backend: Exclude<ComputeBackend, 'auto'>;
  readonly requested_backend: ComputeBackend;
  readonly is_termux_or_android: boolean;
  readonly platform: string;
  readonly render_nodes: readonly string[];
  readonly recommended_gpu_layers: number;
  readonly recommended_threads: number;
  readonly llama_cpp_args: readonly string[];
  readonly env_hints: Readonly<Record<string, string>>;
  readonly notes: readonly string[];
}

const ALLOWED_PROFILE_KEYS = new Set([
  'profile_version',
  'name',
  'local',
  'api',
  'routing',
  'vector_store',
  'lan_host',
]);
const ALLOWED_LOCAL_KEYS = new Set([
  'enabled',
  'base_url',
  'model',
  'backend',
  'llama_bin',
  'model_path',
  'timeout_ms',
  'threads',
  'gpu_layers',
  'extra_args',
  'content_tier',
  'max_tokens',
]);
const ALLOWED_API_KEYS = new Set([
  'enabled',
  'base_url',
  'model',
  'api_key_env',
  'timeout_ms',
  'content_tier',
  'max_tokens',
  'ofm_gateway',
  'ofm_session_prefix',
  'max_rate_limit_retries',
]);
const ALLOWED_ROUTING_KEYS = new Set([
  'mode',
  'air_gap',
  'degrade_to_local',
  'local_tasks',
  'api_tasks',
  'context_overflow_tokens',
  'local_first',
]);
const ALLOWED_VECTOR_KEYS = new Set(['enabled', 'backend', 'db_path', 'dim', 'top_k', 'vss_extension_path']);
const ALLOWED_LAN_KEYS = new Set(['enabled', 'host', 'port', 'auth_token_env']);
const FORBIDDEN_SECRET_KEYS = new Set(['api_key', 'apiKey', 'secret', 'password', 'bearer_token', 'auth_token']);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
}

function assertAllowedKeys(obj: Record<string, unknown>, allowed: Set<string>, label: string): void {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_SECRET_KEYS.has(key)) {
      throw new ZyloDevError(
        'RAW_SECRET_FORBIDDEN',
        `Forbidden raw secret field "${key}" in ${label}; use api_key_env / auth_token_env environment variable name instead`,
      );
    }
    if (!allowed.has(key)) {
      throw new ZyloDevError('INVALID_PROFILE', `Unknown field "${key}" in ${label}`);
    }
  }
}

export function assertValidProfileName(name: string): string {
  const trimmed = name.trim();
  if (!PROFILE_NAME_RE.test(trimmed) || trimmed.includes('..')) {
    throw new ZyloDevError(
      'INVALID_PROFILE_NAME',
      `Invalid profile name "${name}". Expected 1-64 chars matching [a-zA-Z0-9][a-zA-Z0-9._-] without ".."`,
    );
  }
  return trimmed;
}

export function isLoopbackHostname(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';
}

export function isOfmGatewayUrl(baseUrl: string): boolean {
  try {
    const parsed = new URL(baseUrl);
    if (!isLoopbackHostname(parsed.hostname)) return false;
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
    return OFM_LOOPBACK_PORTS.includes(port);
  } catch {
    return false;
  }
}

export function isValidModelSpec(model: string): boolean {
  const trimmed = model.trim();
  if (trimmed.length === 0 || trimmed.length > 200) return false;
  if (/[\x00-\x1F\x7F\s]/.test(trimmed)) return false;
  return true;
}

export function isComboModelSpec(model: string): boolean {
  return model.trim().startsWith('combo:') && model.trim().length > 'combo:'.length;
}

export function buildOfmSessionId(worldId: string, prefix = 'zylo'): string {
  const safePrefix = prefix.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'zylo';
  const safeWorld = worldId.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'world';
  return `${safePrefix}-${safeWorld}`.slice(0, 128);
}

function validateUrl(raw: unknown, label: string, opts: { allowRemoteHttp?: boolean } = {}): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new ZyloDevError('INVALID_PROFILE', `${label} must be a non-empty URL string`);
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ZyloDevError('INVALID_PROFILE', `${label} is not a valid URL: "${raw}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ZyloDevError('INVALID_PROFILE', `${label} must use http: or https: protocol`);
  }
  if (parsed.username || parsed.password) {
    throw new ZyloDevError('RAW_SECRET_FORBIDDEN', `${label} must not embed credentials in URL`);
  }
  if (!opts.allowRemoteHttp && parsed.protocol === 'http:' && !isLoopbackHostname(parsed.hostname)) {
    throw new ZyloDevError(
      'INSECURE_ENDPOINT',
      `${label} must use https:// for non-loopback hosts (got "${raw}")`,
    );
  }
  return raw.replace(/\/+$/, '');
}

function validateOptionalEnvName(raw: unknown, label: string): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string' || !ENV_VAR_NAME_RE.test(raw)) {
    throw new ZyloDevError(
      'INVALID_PROFILE',
      `${label} must be null or an uppercase environment variable name matching [A-Z_][A-Z0-9_]*`,
    );
  }
  return raw;
}

function validateStringArray(raw: unknown, label: string, fallback: readonly string[]): string[] {
  if (raw === undefined) return [...fallback];
  if (!Array.isArray(raw) || raw.length > 64) {
    throw new ZyloDevError('INVALID_PROFILE', `${label} must be an array of up to 64 strings`);
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || item.trim().length === 0 || item.length > 128) {
      throw new ZyloDevError('INVALID_PROFILE', `${label} entries must be non-empty strings (max 128 chars)`);
    }
    out.push(item.trim());
  }
  return out;
}

function validateBoundedInt(raw: unknown, label: string, min: number, max: number, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < min || raw > max) {
    throw new ZyloDevError('INVALID_PROFILE', `${label} must be an integer between ${min} and ${max}`);
  }
  return raw;
}

function validateContentTier(raw: unknown, label: string, fallback: ProviderContentTier): ProviderContentTier {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string' || !PROVIDER_CONTENT_TIERS.includes(raw as ProviderContentTier)) {
    throw new ZyloDevError('INVALID_PROFILE', `${label} must be one of: ${PROVIDER_CONTENT_TIERS.join(', ')}`);
  }
  return raw as ProviderContentTier;
}

export function buildDefaultProfile(
  name: string,
  options?: {
    backend?: ComputeBackend;
    model?: string;
    apiModel?: string;
    apiBaseUrl?: string;
    apiKeyEnv?: string | null;
    localBaseUrl?: string;
    localContentTier?: ProviderContentTier;
    apiContentTier?: ProviderContentTier;
    apiMaxTokens?: number;
  },
): ByomProfile {
  const safeName = assertValidProfileName(name);
  const backend = options?.backend ?? 'auto';
  if (!COMPUTE_BACKENDS.includes(backend)) {
    throw new ZyloDevError('INVALID_PROFILE', `Invalid backend "${backend}"`);
  }
  const apiBaseUrl = options?.apiBaseUrl ?? 'https://api.openai.com/v1';
  return {
    profile_version: PROFILE_SCHEMA_VERSION,
    name: safeName,
    local: {
      enabled: true,
      base_url: options?.localBaseUrl ?? 'http://127.0.0.1:8080',
      model: options?.model ?? 'local-intern',
      backend,
      llama_bin: null,
      model_path: null,
      timeout_ms: DEFAULT_LOCAL_TIMEOUT_MS,
      threads: 4,
      gpu_layers: -1,
      extra_args: [],
      content_tier: options?.localContentTier ?? 'permissive',
    },
    api: {
      enabled: options?.apiKeyEnv !== undefined && options.apiKeyEnv !== null,
      base_url: apiBaseUrl,
      model: options?.apiModel ?? 'gpt-4o-mini',
      api_key_env: options?.apiKeyEnv ?? 'ZYLO_BYOM_API_KEY',
      timeout_ms: DEFAULT_API_TIMEOUT_MS,
      content_tier: options?.apiContentTier ?? 'strict',
      max_tokens: options?.apiMaxTokens ?? DEFAULT_API_MAX_TOKENS,
      ofm_gateway: isOfmGatewayUrl(apiBaseUrl),
      max_rate_limit_retries: DEFAULT_MAX_RATE_LIMIT_RETRIES,
    },
    routing: {
      mode: 'combo',
      air_gap: false,
      degrade_to_local: true,
      local_tasks: [...DEFAULT_LOCAL_TASKS],
      api_tasks: [...DEFAULT_API_TASKS],
      context_overflow_tokens: DEFAULT_CONTEXT_OVERFLOW_TOKENS,
      local_first: true,
    },
    vector_store: {
      enabled: true,
      backend: 'auto',
      db_path: null,
      dim: 128,
      top_k: 4,
      vss_extension_path: null,
    },
    lan_host: {
      enabled: false,
      host: '127.0.0.1',
      port: 7420,
      auth_token_env: null,
    },
  };
}

export function validateByomProfile(raw: unknown): ByomProfile {
  if (!isPlainObject(raw)) {
    throw new ZyloDevError('INVALID_PROFILE', 'Profile must be a plain JSON object');
  }
  assertAllowedKeys(raw, ALLOWED_PROFILE_KEYS, 'profile');
  if (raw['profile_version'] !== PROFILE_SCHEMA_VERSION) {
    throw new ZyloDevError(
      'INVALID_PROFILE',
      `Unsupported profile_version "${String(raw['profile_version'])}". Expected "${PROFILE_SCHEMA_VERSION}"`,
    );
  }
  if (typeof raw['name'] !== 'string') {
    throw new ZyloDevError('INVALID_PROFILE', 'Profile "name" must be a string');
  }
  const name = assertValidProfileName(raw['name']);
  const defaults = buildDefaultProfile(name);

  let local: LocalModelConfig = defaults.local;
  if (raw['local'] !== undefined) {
    if (!isPlainObject(raw['local'])) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.local must be an object');
    }
    assertAllowedKeys(raw['local'], ALLOWED_LOCAL_KEYS, 'profile.local');
    const backendRaw = raw['local']['backend'] ?? defaults.local.backend;
    if (typeof backendRaw !== 'string' || !COMPUTE_BACKENDS.includes(backendRaw as ComputeBackend)) {
      throw new ZyloDevError('INVALID_PROFILE', `profile.local.backend must be one of: ${COMPUTE_BACKENDS.join(', ')}`);
    }
    const enabled = raw['local']['enabled'] ?? defaults.local.enabled;
    if (typeof enabled !== 'boolean') {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.local.enabled must be a boolean');
    }
    const model = raw['local']['model'] ?? defaults.local.model;
    if (typeof model !== 'string' || !isValidModelSpec(model)) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.local.model must be a non-empty string without whitespace');
    }
    const llamaBin = raw['local']['llama_bin'] ?? null;
    if (llamaBin !== null && (typeof llamaBin !== 'string' || llamaBin.trim().length === 0)) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.local.llama_bin must be null or a non-empty string');
    }
    const modelPath = raw['local']['model_path'] ?? null;
    if (modelPath !== null && (typeof modelPath !== 'string' || modelPath.trim().length === 0)) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.local.model_path must be null or a non-empty string');
    }
    const localMaxTokensRaw = raw['local']['max_tokens'];
    const localMaxTokens =
      localMaxTokensRaw !== undefined
        ? validateBoundedInt(localMaxTokensRaw, 'profile.local.max_tokens', 64, 131_072, 2048)
        : undefined;
    local = {
      enabled,
      base_url: validateUrl(raw['local']['base_url'] ?? defaults.local.base_url, 'profile.local.base_url', {
        allowRemoteHttp: false,
      }),
      model: model.trim(),
      backend: backendRaw as ComputeBackend,
      llama_bin: llamaBin,
      model_path: modelPath,
      timeout_ms: validateBoundedInt(raw['local']['timeout_ms'], 'profile.local.timeout_ms', 100, 300_000, defaults.local.timeout_ms),
      threads: validateBoundedInt(raw['local']['threads'], 'profile.local.threads', 1, 64, defaults.local.threads),
      gpu_layers: validateBoundedInt(raw['local']['gpu_layers'], 'profile.local.gpu_layers', -1, 512, defaults.local.gpu_layers),
      extra_args: validateStringArray(raw['local']['extra_args'], 'profile.local.extra_args', []),
      content_tier: validateContentTier(raw['local']['content_tier'], 'profile.local.content_tier', defaults.local.content_tier ?? 'permissive'),
      ...(localMaxTokens !== undefined ? { max_tokens: localMaxTokens } : {}),
    };
  }

  let api: ApiModelConfig = defaults.api;
  if (raw['api'] !== undefined) {
    if (!isPlainObject(raw['api'])) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.api must be an object');
    }
    assertAllowedKeys(raw['api'], ALLOWED_API_KEYS, 'profile.api');
    const enabled = raw['api']['enabled'] ?? defaults.api.enabled;
    if (typeof enabled !== 'boolean') {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.api.enabled must be a boolean');
    }
    const model = raw['api']['model'] ?? defaults.api.model;
    if (typeof model !== 'string' || !isValidModelSpec(model)) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.api.model must be a non-empty string without whitespace');
    }
    const baseUrl = validateUrl(raw['api']['base_url'] ?? defaults.api.base_url, 'profile.api.base_url', {
      allowRemoteHttp: false,
    });
    const ofmRaw = raw['api']['ofm_gateway'];
    if (ofmRaw !== undefined && typeof ofmRaw !== 'boolean') {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.api.ofm_gateway must be a boolean');
    }
    const ofmPrefixRaw = raw['api']['ofm_session_prefix'];
    if (ofmPrefixRaw !== undefined && (typeof ofmPrefixRaw !== 'string' || ofmPrefixRaw.trim().length === 0 || ofmPrefixRaw.length > 32)) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.api.ofm_session_prefix must be a non-empty string (max 32 chars)');
    }
    api = {
      enabled,
      base_url: baseUrl,
      model: model.trim(),
      api_key_env: validateOptionalEnvName(raw['api']['api_key_env'] ?? defaults.api.api_key_env, 'profile.api.api_key_env'),
      timeout_ms: validateBoundedInt(raw['api']['timeout_ms'], 'profile.api.timeout_ms', 100, 300_000, defaults.api.timeout_ms),
      content_tier: validateContentTier(raw['api']['content_tier'], 'profile.api.content_tier', defaults.api.content_tier ?? 'strict'),
      max_tokens: validateBoundedInt(raw['api']['max_tokens'], 'profile.api.max_tokens', 64, 131_072, defaults.api.max_tokens ?? DEFAULT_API_MAX_TOKENS),
      ofm_gateway: ofmRaw ?? isOfmGatewayUrl(baseUrl),
      ...(ofmPrefixRaw !== undefined ? { ofm_session_prefix: ofmPrefixRaw.trim() } : {}),
      max_rate_limit_retries: validateBoundedInt(
        raw['api']['max_rate_limit_retries'],
        'profile.api.max_rate_limit_retries',
        0,
        3,
        defaults.api.max_rate_limit_retries ?? DEFAULT_MAX_RATE_LIMIT_RETRIES,
      ),
    };
  }

  let routing: RoutingConfig = defaults.routing;
  if (raw['routing'] !== undefined) {
    if (!isPlainObject(raw['routing'])) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.routing must be an object');
    }
    assertAllowedKeys(raw['routing'], ALLOWED_ROUTING_KEYS, 'profile.routing');
    const mode = raw['routing']['mode'] ?? defaults.routing.mode;
    if (typeof mode !== 'string' || !ROUTING_MODES.includes(mode as RoutingMode)) {
      throw new ZyloDevError('INVALID_PROFILE', `profile.routing.mode must be one of: ${ROUTING_MODES.join(', ')}`);
    }
    const airGap = raw['routing']['air_gap'] ?? defaults.routing.air_gap;
    const degrade = raw['routing']['degrade_to_local'] ?? defaults.routing.degrade_to_local;
    const localFirst = raw['routing']['local_first'] ?? defaults.routing.local_first ?? true;
    if (typeof airGap !== 'boolean' || typeof degrade !== 'boolean' || typeof localFirst !== 'boolean') {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.routing.air_gap, degrade_to_local, and local_first must be booleans');
    }
    routing = {
      mode: mode as RoutingMode,
      air_gap: airGap,
      degrade_to_local: degrade,
      local_tasks: validateStringArray(raw['routing']['local_tasks'], 'profile.routing.local_tasks', DEFAULT_LOCAL_TASKS),
      api_tasks: validateStringArray(raw['routing']['api_tasks'], 'profile.routing.api_tasks', DEFAULT_API_TASKS),
      context_overflow_tokens: validateBoundedInt(
        raw['routing']['context_overflow_tokens'],
        'profile.routing.context_overflow_tokens',
        256,
        131_072,
        defaults.routing.context_overflow_tokens ?? DEFAULT_CONTEXT_OVERFLOW_TOKENS,
      ),
      local_first: localFirst,
    };
  }

  let vectorStore: VectorStoreProfileConfig = defaults.vector_store;
  if (raw['vector_store'] !== undefined) {
    if (!isPlainObject(raw['vector_store'])) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.vector_store must be an object');
    }
    assertAllowedKeys(raw['vector_store'], ALLOWED_VECTOR_KEYS, 'profile.vector_store');
    const enabled = raw['vector_store']['enabled'] ?? defaults.vector_store.enabled;
    if (typeof enabled !== 'boolean') {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.vector_store.enabled must be a boolean');
    }
    const backend = raw['vector_store']['backend'] ?? defaults.vector_store.backend;
    if (typeof backend !== 'string' || !VECTOR_BACKENDS.includes(backend as VectorBackend)) {
      throw new ZyloDevError('INVALID_PROFILE', `profile.vector_store.backend must be one of: ${VECTOR_BACKENDS.join(', ')}`);
    }
    const dbPath = raw['vector_store']['db_path'] ?? null;
    if (dbPath !== null && (typeof dbPath !== 'string' || dbPath.trim().length === 0)) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.vector_store.db_path must be null or a non-empty string');
    }
    const vssPath = raw['vector_store']['vss_extension_path'] ?? null;
    if (vssPath !== null && (typeof vssPath !== 'string' || vssPath.trim().length === 0)) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.vector_store.vss_extension_path must be null or a non-empty string');
    }
    vectorStore = {
      enabled,
      backend: backend as VectorBackend,
      db_path: dbPath,
      dim: validateBoundedInt(raw['vector_store']['dim'], 'profile.vector_store.dim', 16, 4096, defaults.vector_store.dim),
      top_k: validateBoundedInt(raw['vector_store']['top_k'], 'profile.vector_store.top_k', 1, 50, defaults.vector_store.top_k),
      vss_extension_path: vssPath,
    };
  }

  let lanHost: LanHostProfileConfig = defaults.lan_host;
  if (raw['lan_host'] !== undefined) {
    if (!isPlainObject(raw['lan_host'])) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.lan_host must be an object');
    }
    assertAllowedKeys(raw['lan_host'], ALLOWED_LAN_KEYS, 'profile.lan_host');
    const enabled = raw['lan_host']['enabled'] ?? defaults.lan_host.enabled;
    if (typeof enabled !== 'boolean') {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.lan_host.enabled must be a boolean');
    }
    const host = raw['lan_host']['host'] ?? defaults.lan_host.host;
    if (typeof host !== 'string' || host.trim().length === 0 || /[\s/\\]/.test(host)) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.lan_host.host must be a valid hostname or IP');
    }
    const port = validateBoundedInt(raw['lan_host']['port'], 'profile.lan_host.port', 0, 65_535, defaults.lan_host.port);
    if (port !== 0 && port < 1024) {
      throw new ZyloDevError('INVALID_PORT', 'profile.lan_host.port must be 0 or 1024-65535');
    }
    lanHost = {
      enabled,
      host: host.trim(),
      port,
      auth_token_env: validateOptionalEnvName(raw['lan_host']['auth_token_env'] ?? null, 'profile.lan_host.auth_token_env'),
    };
  }

  return {
    profile_version: PROFILE_SCHEMA_VERSION,
    name,
    local,
    api,
    routing,
    vector_store: vectorStore,
    lan_host: lanHost,
  };
}

export function redactProfileForOutput(
  profile: ByomProfile,
  env: Readonly<Record<string, string | undefined>> = {},
): RedactedByomProfile {
  return {
    profile_version: profile.profile_version,
    name: profile.name,
    local: { ...profile.local, extra_args: [...profile.local.extra_args] },
    api: {
      ...profile.api,
      api_key_configured: Boolean(profile.api.api_key_env && env[profile.api.api_key_env]?.trim()),
    },
    routing: {
      ...profile.routing,
      local_tasks: [...profile.routing.local_tasks],
      api_tasks: [...profile.routing.api_tasks],
    },
    vector_store: { ...profile.vector_store },
    lan_host: {
      ...profile.lan_host,
      auth_token_configured: Boolean(profile.lan_host.auth_token_env && env[profile.lan_host.auth_token_env]?.trim()),
    },
  };
}

export function redactSecrets(text: string, secrets: readonly (string | null | undefined)[]): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 4) {
      out = out.split(s).join('[REDACTED]');
    }
  }
  return out;
}

export function parseSafeJsonText(rawText: string, label = 'json'): unknown {
  if (rawText.startsWith('\uFEFF')) {
    throw new ZyloDevError('INVALID_JSON', `UTF-8 BOM is not allowed in ${label}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText) as unknown;
  } catch (err) {
    throw new ZyloDevError(
      'INVALID_JSON',
      `Failed to parse ${label}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const issues: Array<{ path: string; code: string; message: string }> = [];
  scanJsonSafety(parsed, label, issues);
  if (issues.length > 0) {
    const first = issues[0]!;
    throw new ZyloDevError('INVALID_JSON', `${label} rejected (${first.code}): ${first.message}`);
  }
  return parsed;
}
