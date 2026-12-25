import { ZYLO_EVENT_TYPES, type ZyloEventType } from '../../dist/index.js';

export const RENDERER_SCHEMA_VERSION = '1.0.0' as const;

export const RENDERER_TYPES = ['text', 'vn', 'threejs', 'godot'] as const;
export type RendererType = (typeof RENDERER_TYPES)[number];

export const RENDERER_TRANSPORT_MODES = ['ndjson_stdio', 'http_sse', 'websocket'] as const;
export type RendererTransportMode = (typeof RENDERER_TRANSPORT_MODES)[number];

export const RENDERER_ALLOWED_HOSTS = ['127.0.0.1', 'localhost'] as const;
export type RendererAllowedHost = (typeof RENDERER_ALLOWED_HOSTS)[number];

export interface RendererTransportConfig {
  readonly mode: RendererTransportMode;
  readonly host?: RendererAllowedHost;
  readonly port?: number;
}

export interface RendererConfig {
  readonly schema_version: typeof RENDERER_SCHEMA_VERSION;
  readonly type: RendererType;
  readonly name?: string;
  readonly entry?: string;
  readonly events?: readonly ZyloEventType[];
  readonly fallback_to_text?: boolean;
  readonly transport?: RendererTransportConfig;
  readonly options?: Readonly<Record<string, unknown>>;
}

export interface RendererValidationIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

export type RendererValidationResult =
  | { readonly ok: true; readonly value: RendererConfig }
  | { readonly ok: false; readonly issues: readonly RendererValidationIssue[] };

export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_TOP_KEYS = new Set([
  'schema_version',
  'type',
  'name',
  'entry',
  'events',
  'fallback_to_text',
  'transport',
  'options',
]);
const ALLOWED_TRANSPORT_KEYS = new Set(['mode', 'host', 'port']);
const MAX_JSON_DEPTH = 32;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

export function scanJsonSafety(
  value: unknown,
  basePath: string,
  issues: RendererValidationIssue[],
  depth = 0,
  seen = new WeakSet<object>(),
): void {
  if (depth > MAX_JSON_DEPTH) {
    issues.push({ path: basePath, code: 'MAX_DEPTH', message: `JSON nesting exceeds max depth ${MAX_JSON_DEPTH}` });
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      issues.push({ path: basePath, code: 'INVALID_NUMBER', message: 'Number must be finite' });
    }
    return;
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value !== 'object') {
    issues.push({ path: basePath, code: 'INVALID_TYPE', message: `Unsupported JSON value type "${typeof value}"` });
    return;
  }
  if (seen.has(value)) {
    issues.push({ path: basePath, code: 'CIRCULAR_REF', message: 'Circular reference is not valid JSON' });
    return;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanJsonSafety(value[i], `${basePath}[${i}]`, issues, depth + 1, seen);
    }
  } else if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      const childPath = basePath ? `${basePath}.${key}` : key;
      if (FORBIDDEN_KEYS.has(key)) {
        issues.push({ path: childPath, code: 'FORBIDDEN_KEY', message: `Forbidden object key "${key}"` });
        continue;
      }
      scanJsonSafety(value[key], childPath, issues, depth + 1, seen);
    }
  } else {
    issues.push({ path: basePath, code: 'INVALID_TYPE', message: 'Expected plain JSON object or array' });
  }
  seen.delete(value);
}

function isSafeRelativeEntryPath(entry: string): boolean {
  if (entry.trim().length === 0 || entry === '.' || entry.includes('\0') || entry.includes('\\')) return false;
  if (entry.startsWith('/') || /^[A-Za-z]:/.test(entry)) return false;
  const parts = entry.split('/');
  if (parts.some((p) => p === '..' || (p.length === 0 && entry !== p))) return false;
  return true;
}

/**
 * Strictly validates an optional `renderer.json` manifest (zero side effects).
 */
export function validateRendererConfig(input: unknown): RendererValidationResult {
  const issues: RendererValidationIssue[] = [];

  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: '', code: 'INVALID_TYPE', message: 'renderer.json must be a JSON object' }],
    };
  }

  scanJsonSafety(input, '', issues);

  for (const key of Object.keys(input)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (!ALLOWED_TOP_KEYS.has(key)) {
      issues.push({ path: key, code: 'UNKNOWN_FIELD', message: `Unknown field "${key}" in renderer.json` });
    }
  }

  if (input['schema_version'] !== RENDERER_SCHEMA_VERSION) {
    issues.push({
      path: 'schema_version',
      code: typeof input['schema_version'] === 'string' ? 'INVALID_VERSION' : 'INVALID_TYPE',
      message: `schema_version must be "${RENDERER_SCHEMA_VERSION}"`,
    });
  }

  const type = input['type'];
  if (typeof type !== 'string') {
    issues.push({ path: 'type', code: 'INVALID_TYPE', message: 'type must be a string' });
  } else if (!RENDERER_TYPES.includes(type as RendererType)) {
    issues.push({
      path: 'type',
      code: 'INVALID_ENUM',
      message: `type must be one of: ${RENDERER_TYPES.join(', ')}`,
    });
  }

  if ('name' in input) {
    const name = input['name'];
    if (typeof name !== 'string' || name.trim().length === 0) {
      issues.push({ path: 'name', code: 'INVALID_TYPE', message: 'name must be a non-empty string' });
    }
  }

  if ('entry' in input) {
    const entry = input['entry'];
    if (typeof entry !== 'string' || !isSafeRelativeEntryPath(entry)) {
      issues.push({
        path: 'entry',
        code: 'INVALID_PATH',
        message: 'entry must be a safe non-empty relative path (no leading /, backslashes, drive letters, or ..)',
      });
    }
  }

  if ('events' in input) {
    const events = input['events'];
    if (!Array.isArray(events) || events.length === 0) {
      issues.push({ path: 'events', code: 'INVALID_TYPE', message: 'events must be a non-empty array of event types' });
    } else {
      const seenEvents = new Set<string>();
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (typeof ev !== 'string') {
          issues.push({ path: `events[${i}]`, code: 'INVALID_TYPE', message: 'Event type must be a string' });
        } else if (!ZYLO_EVENT_TYPES.includes(ev as ZyloEventType)) {
          issues.push({
            path: `events[${i}]`,
            code: 'INVALID_ENUM',
            message: `Unknown event type "${ev}". Allowed: ${ZYLO_EVENT_TYPES.join(', ')}`,
          });
        } else if (seenEvents.has(ev)) {
          issues.push({ path: `events[${i}]`, code: 'DUPLICATE_VALUE', message: `Duplicate event type "${ev}"` });
        } else {
          seenEvents.add(ev);
        }
      }
    }
  }

  if ('fallback_to_text' in input && typeof input['fallback_to_text'] !== 'boolean') {
    issues.push({
      path: 'fallback_to_text',
      code: 'INVALID_TYPE',
      message: 'fallback_to_text must be a boolean',
    });
  }

  if ('transport' in input) {
    const transport = input['transport'];
    if (!isPlainObject(transport)) {
      issues.push({ path: 'transport', code: 'INVALID_TYPE', message: 'transport must be a plain object' });
    } else {
      for (const key of Object.keys(transport)) {
        if (FORBIDDEN_KEYS.has(key)) continue;
        if (!ALLOWED_TRANSPORT_KEYS.has(key)) {
          issues.push({
            path: `transport.${key}`,
            code: 'UNKNOWN_FIELD',
            message: `Unknown field "transport.${key}"`,
          });
        }
      }
      const mode = transport['mode'];
      if (typeof mode !== 'string') {
        issues.push({ path: 'transport.mode', code: 'INVALID_TYPE', message: 'transport.mode must be a string' });
      } else if (!RENDERER_TRANSPORT_MODES.includes(mode as RendererTransportMode)) {
        issues.push({
          path: 'transport.mode',
          code: 'INVALID_ENUM',
          message: `transport.mode must be one of: ${RENDERER_TRANSPORT_MODES.join(', ')}`,
        });
      }

      const hasHost = 'host' in transport;
      const hasPort = 'port' in transport;
      if (mode === 'ndjson_stdio' && (hasHost || hasPort)) {
        issues.push({
          path: 'transport',
          code: 'CONTRADICTORY_CONFIG',
          message: 'transport.host and transport.port are invalid when mode is "ndjson_stdio"',
        });
      }

      if (hasHost) {
        const host = transport['host'];
        if (typeof host !== 'string') {
          issues.push({ path: 'transport.host', code: 'INVALID_TYPE', message: 'transport.host must be a string' });
        } else if (!RENDERER_ALLOWED_HOSTS.includes(host as RendererAllowedHost)) {
          issues.push({
            path: 'transport.host',
            code: 'INVALID_ENUM',
            message: `transport.host must be loopback only (${RENDERER_ALLOWED_HOSTS.join(', ')})`,
          });
        }
      }

      if (hasPort) {
        const port = transport['port'];
        if (typeof port !== 'number' || !Number.isSafeInteger(port) || port < 1024 || port > 65535) {
          issues.push({
            path: 'transport.port',
            code: 'OUT_OF_RANGE',
            message: 'transport.port must be an integer between 1024 and 65535',
          });
        }
      }
    }
  }

  if ('options' in input && !isPlainObject(input['options'])) {
    issues.push({ path: 'options', code: 'INVALID_TYPE', message: 'options must be a plain object' });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: input as unknown as RendererConfig };
}
