import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { constants as fsConstants } from 'node:fs';
import { probeGraphicsCapabilities, type GraphicsCapabilityReport, type GraphicsProbeInput } from './graphics.js';
import { ZyloDevError } from './init.js';
import { scanJsonSafety } from './renderer.js';

export const PROFILE_SCHEMA_VERSION = '1.0.0' as const;
export const COMPUTE_BACKENDS = ['auto', 'vulkan', 'opencl', 'cpu'] as const;
export type ComputeBackend = (typeof COMPUTE_BACKENDS)[number];

export const ROUTING_MODES = ['combo', 'local_only', 'api_only'] as const;
export type RoutingMode = (typeof ROUTING_MODES)[number];

export const VECTOR_BACKENDS = ['auto', 'sqlite', 'json'] as const;
export type VectorBackend = (typeof VECTOR_BACKENDS)[number];

export const MAX_PROFILE_BYTES = 256 * 1024;
const PROFILE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const ENV_VAR_NAME_RE = /^[A-Z_][A-Z0-9_]{0,127}$/;

const DEFAULT_LOCAL_TASKS = [
  'formatting',
  'drift_l1',
  'drift_l2',
  'npc_whisper',
  'micro_check',
  'summary',
  'tagging',
  'title_gen',
] as const;

const DEFAULT_API_TASKS = [
  'canon_l4',
  'canon_l5',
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
}

export interface ApiModelConfig {
  readonly enabled: boolean;
  readonly base_url: string;
  readonly model: string;
  readonly api_key_env: string | null;
  readonly timeout_ms: number;
}

export interface RoutingConfig {
  readonly mode: RoutingMode;
  readonly air_gap: boolean;
  readonly degrade_to_local: boolean;
  readonly local_tasks: readonly string[];
  readonly api_tasks: readonly string[];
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
]);
const ALLOWED_API_KEYS = new Set(['enabled', 'base_url', 'model', 'api_key_env', 'timeout_ms']);
const ALLOWED_ROUTING_KEYS = new Set(['mode', 'air_gap', 'degrade_to_local', 'local_tasks', 'api_tasks']);
const ALLOWED_VECTOR_KEYS = new Set(['enabled', 'backend', 'db_path', 'dim', 'top_k', 'vss_extension_path']);
const ALLOWED_LAN_KEYS = new Set(['enabled', 'host', 'port', 'auth_token_env']);
const FORBIDDEN_SECRET_KEYS = new Set(['api_key', 'apiKey', 'secret', 'password', 'bearer_token', 'auth_token']);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
}

function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'ENOENT';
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

export function resolveProfilesDir(customDir?: string, env?: Readonly<Record<string, string | undefined>>): string {
  const e = env ?? process.env;
  const raw = customDir ?? e['ZYLO_PROFILES_DIR'] ?? path.join(os.homedir(), '.config', 'zylo', 'profiles');
  return path.resolve(raw);
}

export function assertPathOutsideDir(candidatePath: string, forbiddenDir: string, code: string, label: string): void {
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedForbidden = path.resolve(forbiddenDir);
  const rel = path.relative(resolvedForbidden, resolvedCandidate);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new ZyloDevError(
      code,
      `${label} "${resolvedCandidate}" must not reside inside world directory "${resolvedForbidden}"`,
    );
  }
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
  const isLoopback =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '::1' ||
    parsed.hostname === '[::1]';
  if (!opts.allowRemoteHttp && parsed.protocol === 'http:' && !isLoopback) {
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

export function buildDefaultProfile(
  name: string,
  options?: { backend?: ComputeBackend; model?: string; apiModel?: string; apiBaseUrl?: string; apiKeyEnv?: string | null },
): ByomProfile {
  const safeName = assertValidProfileName(name);
  const backend = options?.backend ?? 'auto';
  if (!COMPUTE_BACKENDS.includes(backend)) {
    throw new ZyloDevError('INVALID_PROFILE', `Invalid backend "${backend}"`);
  }
  return {
    profile_version: PROFILE_SCHEMA_VERSION,
    name: safeName,
    local: {
      enabled: true,
      base_url: 'http://127.0.0.1:8080',
      model: options?.model ?? 'local-intern',
      backend,
      llama_bin: null,
      model_path: null,
      timeout_ms: 15_000,
      threads: 4,
      gpu_layers: -1,
      extra_args: [],
    },
    api: {
      enabled: options?.apiKeyEnv !== undefined && options.apiKeyEnv !== null,
      base_url: options?.apiBaseUrl ?? 'https://api.openai.com/v1',
      model: options?.apiModel ?? 'gpt-4o-mini',
      api_key_env: options?.apiKeyEnv ?? 'ZYLO_BYOM_API_KEY',
      timeout_ms: 30_000,
    },
    routing: {
      mode: 'combo',
      air_gap: false,
      degrade_to_local: true,
      local_tasks: [...DEFAULT_LOCAL_TASKS],
      api_tasks: [...DEFAULT_API_TASKS],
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
    if (typeof model !== 'string' || model.trim().length === 0 || model.length > 200) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.local.model must be a non-empty string');
    }
    const llamaBin = raw['local']['llama_bin'] ?? null;
    if (llamaBin !== null && (typeof llamaBin !== 'string' || llamaBin.trim().length === 0)) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.local.llama_bin must be null or a non-empty string');
    }
    const modelPath = raw['local']['model_path'] ?? null;
    if (modelPath !== null && (typeof modelPath !== 'string' || modelPath.trim().length === 0)) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.local.model_path must be null or a non-empty string');
    }
    local = {
      enabled,
      base_url: validateUrl(raw['local']['base_url'] ?? defaults.local.base_url, 'profile.local.base_url', {
        allowRemoteHttp: false,
      }),
      model: model.trim(),
      backend: backendRaw as ComputeBackend,
      llama_bin: llamaBin,
      model_path: modelPath,
      timeout_ms: validateBoundedInt(raw['local']['timeout_ms'], 'profile.local.timeout_ms', 100, 120_000, defaults.local.timeout_ms),
      threads: validateBoundedInt(raw['local']['threads'], 'profile.local.threads', 1, 64, defaults.local.threads),
      gpu_layers: validateBoundedInt(raw['local']['gpu_layers'], 'profile.local.gpu_layers', -1, 512, defaults.local.gpu_layers),
      extra_args: validateStringArray(raw['local']['extra_args'], 'profile.local.extra_args', []),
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
    if (typeof model !== 'string' || model.trim().length === 0 || model.length > 200) {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.api.model must be a non-empty string');
    }
    api = {
      enabled,
      base_url: validateUrl(raw['api']['base_url'] ?? defaults.api.base_url, 'profile.api.base_url', {
        allowRemoteHttp: false,
      }),
      model: model.trim(),
      api_key_env: validateOptionalEnvName(raw['api']['api_key_env'] ?? defaults.api.api_key_env, 'profile.api.api_key_env'),
      timeout_ms: validateBoundedInt(raw['api']['timeout_ms'], 'profile.api.timeout_ms', 100, 120_000, defaults.api.timeout_ms),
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
    if (typeof airGap !== 'boolean' || typeof degrade !== 'boolean') {
      throw new ZyloDevError('INVALID_PROFILE', 'profile.routing.air_gap and degrade_to_local must be booleans');
    }
    routing = {
      mode: mode as RoutingMode,
      air_gap: airGap,
      degrade_to_local: degrade,
      local_tasks: validateStringArray(raw['routing']['local_tasks'], 'profile.routing.local_tasks', DEFAULT_LOCAL_TASKS),
      api_tasks: validateStringArray(raw['routing']['api_tasks'], 'profile.routing.api_tasks', DEFAULT_API_TASKS),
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
  env: Readonly<Record<string, string | undefined>> = process.env,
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

async function readProfileFileSafe(filePath: string): Promise<string> {
  let st;
  try {
    st = await fs.lstat(filePath);
  } catch (err) {
    if (isEnoent(err)) {
      throw new ZyloDevError('PROFILE_NOT_FOUND', `Profile file not found: "${filePath}"`);
    }
    throw err;
  }
  if (st.isSymbolicLink()) {
    throw new ZyloDevError('SYMLINK_DETECTED', `Symlinked profile file rejected: "${filePath}"`);
  }
  if (!st.isFile()) {
    throw new ZyloDevError('INVALID_PROFILE', `Profile path is not a regular file: "${filePath}"`);
  }
  if (st.size > MAX_PROFILE_BYTES) {
    throw new ZyloDevError('PROFILE_TOO_LARGE', `Profile file exceeds ${MAX_PROFILE_BYTES} bytes`);
  }
  const handle = await fs.open(filePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
  try {
    const buf = await handle.readFile();
    if (buf.length > MAX_PROFILE_BYTES) {
      throw new ZyloDevError('PROFILE_TOO_LARGE', `Profile file exceeds ${MAX_PROFILE_BYTES} bytes`);
    }
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
    if (text.startsWith('\uFEFF')) {
      throw new ZyloDevError('INVALID_JSON', 'UTF-8 BOM is not allowed in profile JSON');
    }
    return text;
  } finally {
    await handle.close();
  }
}

export async function saveProfile(
  profile: ByomProfile,
  options?: { profilesDir?: string; worldDir?: string; force?: boolean },
): Promise<{ path: string; profile: ByomProfile }> {
  const validated = validateByomProfile(profile);
  const profilesDir = resolveProfilesDir(options?.profilesDir);
  if (options?.worldDir) {
    assertPathOutsideDir(profilesDir, options.worldDir, 'PROFILE_IN_WORLD_DIR', 'Profile directory');
  }
  const filePath = path.join(profilesDir, `${validated.name}.json`);
  if (options?.worldDir) {
    assertPathOutsideDir(filePath, options.worldDir, 'PROFILE_IN_WORLD_DIR', 'Profile file');
  }
  await fs.mkdir(profilesDir, { recursive: true, mode: 0o700 });
  const dirStat = await fs.lstat(profilesDir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new ZyloDevError('SYMLINK_DETECTED', `Profile directory must be a real directory: "${profilesDir}"`);
  }
  try {
    const existing = await fs.lstat(filePath);
    if (existing.isSymbolicLink()) {
      throw new ZyloDevError('SYMLINK_DETECTED', `Symlinked profile target rejected: "${filePath}"`);
    }
    if (!options?.force) {
      throw new ZyloDevError('PROFILE_EXISTS', `Profile "${validated.name}" already exists; pass --force to overwrite`);
    }
  } catch (err) {
    if (!isEnoent(err)) throw err;
  }
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const content = `${JSON.stringify(validated, null, 2)}\n`;
  await fs.writeFile(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(tmpPath, filePath);
  return { path: filePath, profile: validated };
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

export async function loadProfile(
  name: string,
  options?: { profilesDir?: string; worldDir?: string },
): Promise<{ path: string; profile: ByomProfile }> {
  const safeName = assertValidProfileName(name);
  const profilesDir = resolveProfilesDir(options?.profilesDir);
  const filePath = path.join(profilesDir, `${safeName}.json`);
  if (options?.worldDir) {
    assertPathOutsideDir(filePath, options.worldDir, 'PROFILE_IN_WORLD_DIR', 'Profile file');
  }
  const text = await readProfileFileSafe(filePath);
  const parsed = parseSafeJsonText(text, 'profile');
  const profile = validateByomProfile(parsed);
  if (profile.name !== safeName) {
    throw new ZyloDevError(
      'INVALID_PROFILE',
      `Profile name mismatch: file requested "${safeName}", content declares "${profile.name}"`,
    );
  }
  return { path: filePath, profile };
}

export async function listProfiles(options?: { profilesDir?: string; worldDir?: string }): Promise<string[]> {
  const profilesDir = resolveProfilesDir(options?.profilesDir);
  if (options?.worldDir) {
    assertPathOutsideDir(profilesDir, options.worldDir, 'PROFILE_IN_WORLD_DIR', 'Profile directory');
  }
  let entries: string[];
  try {
    entries = await fs.readdir(profilesDir);
  } catch (err) {
    if (isEnoent(err)) return [];
    throw err;
  }
  return entries
    .filter((name) => name.endsWith('.json') && !name.includes('.tmp.'))
    .map((name) => name.slice(0, -5))
    .filter((name) => PROFILE_NAME_RE.test(name))
    .sort();
}

/**
 * Computes mobile NPU/GPU (Vulkan/OpenCL) optimization flags for Termux / llama.cpp.
 * Purely read-only: reuses AC3's GPU probe and never spawns shell processes.
 */
export async function detectLocalComputeBackend(
  requested: ComputeBackend = 'auto',
  threads = 4,
  gpuLayers = -1,
  probeInput?: GraphicsProbeInput,
): Promise<HardwareComputeReport> {
  const gfx: GraphicsCapabilityReport = await probeGraphicsCapabilities('text', probeInput);
  const env = probeInput?.env ?? process.env;
  const openclHint = Boolean(env['OPENCL_VENDOR_PATH']?.trim()) || gfx.render_nodes.includes('/dev/kgsl-3d0');
  const vulkanHint =
    Boolean(env['VK_ICD_FILENAMES']?.trim()) ||
    Boolean(env['GGML_VK_VISIBLE_DEVICES']?.trim()) ||
    gfx.render_nodes.some((n) => n.startsWith('/dev/dri/renderD'));

  let selected: Exclude<ComputeBackend, 'auto'>;
  const notes: string[] = [];
  if (requested !== 'auto') {
    selected = requested;
    notes.push(`Compute backend explicitly set to ${requested}.`);
  } else if (gfx.is_termux_or_android && openclHint && !vulkanHint) {
    selected = 'opencl';
    notes.push('Adreno/kgsl mobile node detected; OpenCL backend selected for llama.cpp.');
  } else if (vulkanHint) {
    selected = 'vulkan';
    notes.push('Vulkan render node or ICD detected; Vulkan backend selected for llama.cpp.');
  } else if (openclHint) {
    selected = 'opencl';
    notes.push('OpenCL environment detected; OpenCL backend selected for llama.cpp.');
  } else {
    selected = 'cpu';
    notes.push('No mobile GPU/NPU compute device detected; CPU backend selected.');
  }

  const effectiveLayers = selected === 'cpu' ? 0 : gpuLayers < 0 ? (gfx.is_termux_or_android ? 24 : 99) : gpuLayers;
  const args: string[] = ['-t', String(threads), '-ngl', String(effectiveLayers)];
  const envHints: Record<string, string> = {};
  if (selected === 'vulkan') {
    envHints['GGML_VK_VISIBLE_DEVICES'] = env['GGML_VK_VISIBLE_DEVICES'] ?? '0';
  } else if (selected === 'opencl') {
    envHints['GGML_OPENCL_PLATFORM'] = env['GGML_OPENCL_PLATFORM'] ?? '0';
    args.push('--no-mmap');
  }

  return {
    selected_backend: selected,
    requested_backend: requested,
    is_termux_or_android: gfx.is_termux_or_android,
    platform: gfx.platform,
    render_nodes: gfx.render_nodes,
    recommended_gpu_layers: effectiveLayers,
    recommended_threads: threads,
    llama_cpp_args: args,
    env_hints: envHints,
    notes,
  };
}
