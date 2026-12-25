/**
 * Shared zero-dependency runtime guards, cloning, canonicalization, and error
 * primitives for Zylo's Base Map + Current Report overlay engine.
 */

export interface WorldValidationIssue {
  readonly path: string;
  readonly code:
    | 'INVALID_TYPE'
    | 'MISSING_FIELD'
    | 'UNKNOWN_FIELD'
    | 'EMPTY_STRING'
    | 'INVALID_ENUM'
    | 'INVALID_NUMBER'
    | 'OUT_OF_RANGE'
    | 'INVALID_TIMESTAMP'
    | 'INVALID_JSON'
    | 'INVALID_PATH'
    | 'FORBIDDEN_KEY'
    | 'DUPLICATE_VALUE'
    | 'DUPLICATE_CRYSTALLIZATION'
    | 'BASE_MAP_IMMUTABLE'
    | 'SCOPE_MISMATCH'
    | 'MERGE_TYPE_CONFLICT'
    | 'MERGE_PATH_COLLISION'
    | 'CROSS_FIELD_INVARIANT';
  readonly message: string;
}

export type WorldValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly WorldValidationIssue[] };

export class WorldValidationError extends Error {
  readonly issues: readonly WorldValidationIssue[];

  constructor(issues: readonly WorldValidationIssue[]) {
    const first = issues[0];
    const summary = first
      ? `Invalid Zylo world state (${issues.length} issue${issues.length === 1 ? '' : 's'}): ${first.path} - ${first.message}`
      : 'Invalid Zylo world state';
    super(summary);
    this.name = 'WorldValidationError';
    this.issues = issues;
  }
}

export const FORBIDDEN_WORLD_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

const ISO_UTC_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

export function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function joinPath(base: string, key: string): string {
  return base ? `${base}.${key}` : key;
}

export function isValidIsoUtcTimestamp(value: string): boolean {
  const match = ISO_UTC_REGEX.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month < 1 || month > 12) return false;
  if (hour < 0 || hour > 23) return false;
  if (minute < 0 || minute > 59) return false;
  if (second < 0 || second > 59) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function checkAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  basePath: string,
  issues: WorldValidationIssue[],
): void {
  for (const key of Object.keys(obj)) {
    const childPath = joinPath(basePath, key);
    if (FORBIDDEN_WORLD_KEYS.has(key)) {
      issues.push({
        path: childPath,
        code: 'FORBIDDEN_KEY',
        message: `Forbidden object key "${key}"`,
      });
      continue;
    }
    if (!allowed.has(key)) {
      issues.push({
        path: childPath,
        code: 'UNKNOWN_FIELD',
        message: `Unexpected field "${key}"`,
      });
    }
  }
}

export function assertNoForbiddenKeys(
  value: unknown,
  basePath = '',
  seen = new WeakSet<object>(),
): void {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) {
    throw new WorldValidationError([
      { path: basePath, code: 'INVALID_JSON', message: 'Circular reference is not valid JSON' },
    ]);
  }
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertNoForbiddenKeys(value[i], `${basePath}[${i}]`, seen);
    }
    seen.delete(value);
    return;
  }
  if (!isPlainObject(value)) {
    seen.delete(value);
    return;
  }
  for (const key of Object.keys(value)) {
    const childPath = joinPath(basePath, key);
    if (FORBIDDEN_WORLD_KEYS.has(key)) {
      throw new WorldValidationError([
        { path: childPath, code: 'FORBIDDEN_KEY', message: `Forbidden object key "${key}"` },
      ]);
    }
    assertNoForbiddenKeys(value[key], childPath, seen);
  }
  seen.delete(value);
}

export function validateJsonValue(
  value: unknown,
  path: string,
  issues: WorldValidationIssue[],
  seen = new WeakSet<object>(),
): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      issues.push({ path, code: 'INVALID_JSON', message: 'Expected finite JSON number' });
    }
    return;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      issues.push({ path, code: 'INVALID_JSON', message: 'Circular reference is not valid JSON' });
      return;
    }
    seen.add(value);
    for (let i = 0; i < value.length; i++) {
      validateJsonValue(value[i], `${path}[${i}]`, issues, seen);
    }
    seen.delete(value);
    return;
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) {
      issues.push({ path, code: 'INVALID_JSON', message: 'Circular reference is not valid JSON' });
      return;
    }
    seen.add(value);
    for (const key of Object.keys(value)) {
      const childPath = joinPath(path, key);
      if (FORBIDDEN_WORLD_KEYS.has(key)) {
        issues.push({
          path: childPath,
          code: 'FORBIDDEN_KEY',
          message: `Forbidden object key "${key}"`,
        });
        continue;
      }
      validateJsonValue(value[key], childPath, issues, seen);
    }
    seen.delete(value);
    return;
  }
  issues.push({
    path,
    code: 'INVALID_JSON',
    message: `Value of type "${typeof value}" is not JSON-serializable`,
  });
}

export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

export function deepCloneJson<T>(
  value: T,
  basePath = '',
  seen = new WeakSet<object>(),
): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value as object)) {
    throw new WorldValidationError([
      { path: basePath, code: 'INVALID_JSON', message: 'Circular reference is not valid JSON' },
    ]);
  }
  if (Array.isArray(value)) {
    seen.add(value);
    const copy = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      copy[i] = deepCloneJson(value[i], `${basePath}[${i}]`, seen);
    }
    seen.delete(value);
    return copy as unknown as T;
  }
  if (!isPlainObject(value)) {
    return value;
  }
  seen.add(value);
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const childPath = joinPath(basePath, key);
    if (FORBIDDEN_WORLD_KEYS.has(key)) {
      throw new WorldValidationError([
        { path: childPath, code: 'FORBIDDEN_KEY', message: `Forbidden object key "${key}"` },
      ]);
    }
    copy[key] = deepCloneJson(value[key], childPath, seen);
  }
  seen.delete(value);
  return copy as T;
}

export function canonicalEqualJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'number' && typeof b === 'number' && a === 0 && b === 0) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!canonicalEqualJson(a[i], b[i])) return false;
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!hasOwn(objB, key)) return false;
    if (!canonicalEqualJson(objA[key], objB[key])) return false;
  }
  return true;
}

/**
 * Deterministic canonical key normalization used to deduplicate crystallized
 * facts across casing/whitespace drift (e.g. "Locations.Hall.Bell " ->
 * "locations.hall.bell").
 */
export function canonicalizeKey(raw: string): string {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/\s*\.\s*/g, '.')
    .replace(/\s+/g, '_');
  if (normalized.length === 0) {
    throw new WorldValidationError([
      { path: 'canonical_key', code: 'EMPTY_STRING', message: 'canonical_key must not be empty' },
    ]);
  }
  return normalized;
}

/**
 * Page size cap matching PCM v4's `PAGINATION_PROPS.maximum=100`.
 */
export const ZYLO_PCM_PAGE_MAX = 100;

/**
 * Safety guard bounding the number of auto-paged requests per call so a
 * misbehaving or unbounded PCM stream cannot loop forever.
 */
export const ZYLO_PCM_MAX_PAGES = 10;

/**
 * Fetches all pages from an offset-oriented PCM store method, auto-advancing
 * `offset` by the page size until a short page signals end-of-data or the
 * max-page safety guard trips. Returns the concatenated items.
 *
 * The end-of-data signal is a page returning fewer items than `pageSize`;
 * when total count is an exact multiple of pageSize this costs one extra
 * empty request, which is the standard, dependency-free pagination heuristic.
 */
export async function fetchPagedAll<T>(
  fetchPage: (offset: number, limit: number) => Promise<readonly T[]>,
  options: { readonly pageSize?: number; readonly maxPages?: number } = {},
): Promise<T[]> {
  const pageSize = options.pageSize ?? ZYLO_PCM_PAGE_MAX;
  const maxPages = options.maxPages ?? ZYLO_PCM_MAX_PAGES;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > ZYLO_PCM_PAGE_MAX) {
    throw new WorldValidationError([
      {
        path: 'pageSize',
        code: 'OUT_OF_RANGE',
        message: `pageSize must be between 1 and ${ZYLO_PCM_PAGE_MAX}`,
      },
    ]);
  }
  if (!Number.isSafeInteger(maxPages) || maxPages < 1) {
    throw new WorldValidationError([
      { path: 'maxPages', code: 'OUT_OF_RANGE', message: 'maxPages must be a positive integer' },
    ]);
  }

  const all: T[] = [];
  let offset = 0;
  for (let page = 0; page < maxPages; page++) {
    const pageItems = await fetchPage(offset, pageSize);
    const items = [...pageItems];
    all.push(...items);
    if (items.length < pageSize) break;
    offset += items.length;
  }
  return all;
}

export function validateTargetPath(
  value: unknown,
  fieldPath: string,
  issues: WorldValidationIssue[],
): string | null {
  if (typeof value !== 'string') {
    issues.push({ path: fieldPath, code: 'INVALID_TYPE', message: 'Expected string target_path' });
    return null;
  }
  if (value.trim().length === 0) {
    issues.push({ path: fieldPath, code: 'EMPTY_STRING', message: 'Expected non-empty target_path' });
    return null;
  }
  if (value !== value.trim() || /\s/.test(value)) {
    issues.push({
      path: fieldPath,
      code: 'INVALID_PATH',
      message: 'target_path must not contain whitespace',
    });
    return null;
  }
  if (/[\x00-\x1F\x7F]/.test(value)) {
    issues.push({
      path: fieldPath,
      code: 'INVALID_PATH',
      message: 'target_path must not contain control characters',
    });
    return null;
  }
  const segments = value.split('.');
  for (const segment of segments) {
    if (segment.length === 0) {
      issues.push({
        path: fieldPath,
        code: 'INVALID_PATH',
        message: 'target_path must not contain empty segments or leading/trailing dots',
      });
      return null;
    }
    if (FORBIDDEN_WORLD_KEYS.has(segment)) {
      issues.push({
        path: fieldPath,
        code: 'FORBIDDEN_KEY',
        message: `Forbidden path segment "${segment}" in target_path`,
      });
      return null;
    }
  }
  return value;
}

export function requireNonEmptyString(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: WorldValidationIssue[],
): string | null {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return null;
  }
  const value = obj[key];
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected string' });
    return null;
  }
  if (value.trim().length === 0) {
    issues.push({ path, code: 'EMPTY_STRING', message: 'Expected non-empty string' });
    return null;
  }
  return value;
}

export function optionalNonEmptyString(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: WorldValidationIssue[],
): void {
  if (!hasOwn(obj, key)) return;
  const path = joinPath(basePath, key);
  const value = obj[key];
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected string' });
    return;
  }
  if (value.trim().length === 0) {
    issues.push({ path, code: 'EMPTY_STRING', message: 'Expected non-empty string' });
  }
}

export function optionalNullableNonEmptyString(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: WorldValidationIssue[],
): void {
  if (!hasOwn(obj, key)) return;
  const path = joinPath(basePath, key);
  const value = obj[key];
  if (value === null) return;
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected string or null' });
    return;
  }
  if (value.trim().length === 0) {
    issues.push({ path, code: 'EMPTY_STRING', message: 'Expected non-empty string or null' });
  }
}

export function requireSafeInt(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  min: number,
  issues: WorldValidationIssue[],
): number | null {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return null;
  }
  const value = obj[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isSafeInteger(value)) {
    issues.push({ path, code: 'INVALID_NUMBER', message: 'Expected finite safe integer' });
    return null;
  }
  if (value < min) {
    issues.push({ path, code: 'OUT_OF_RANGE', message: `Expected integer >= ${min}` });
    return null;
  }
  return value;
}

export function optionalSafeInt(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  min: number,
  issues: WorldValidationIssue[],
): void {
  if (!hasOwn(obj, key)) return;
  requireSafeInt(obj, key, basePath, min, issues);
}

export function requireUnitNumber(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: WorldValidationIssue[],
): number | null {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return null;
  }
  const value = obj[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    issues.push({ path, code: 'INVALID_NUMBER', message: 'Expected finite number in [0, 1]' });
    return null;
  }
  if (value < 0 || value > 1) {
    issues.push({ path, code: 'OUT_OF_RANGE', message: 'Expected number in [0, 1]' });
    return null;
  }
  return value;
}

export function optionalUnitNumber(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: WorldValidationIssue[],
): void {
  if (!hasOwn(obj, key)) return;
  requireUnitNumber(obj, key, basePath, issues);
}

export function requireBoolean(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: WorldValidationIssue[],
): void {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return;
  }
  if (typeof obj[key] !== 'boolean') {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected boolean' });
  }
}

export function requireEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  basePath: string,
  issues: WorldValidationIssue[],
): T | null {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return null;
  }
  const value = obj[key];
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected string' });
    return null;
  }
  if (!allowed.includes(value as T)) {
    issues.push({
      path,
      code: 'INVALID_ENUM',
      message: `Expected one of: ${allowed.join(', ')}`,
    });
    return null;
  }
  return value as T;
}
