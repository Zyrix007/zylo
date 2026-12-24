import {
  ZYLO_CANON_BASES,
  ZYLO_DIALOGUE_DELIVERIES,
  ZYLO_EPISTEMIC_STATUSES,
  ZYLO_EPISODE_SOURCE_TIERS,
  ZYLO_EVENT_SCHEMA_VERSION,
  ZYLO_EVENT_SOURCE_LAYERS,
  ZYLO_EVENT_TYPES,
  ZYLO_MICRO_CHECKPOINT_REASONS,
  ZYLO_NARRATION_PERSPECTIVES,
  ZYLO_SCENE_TRANSITIONS,
  ZYLO_WORLD_DELTA_KINDS,
  ZYLO_WORLD_DELTA_OPERATIONS,
  type ZyloEvent,
  type ZyloEventType,
} from './types.js';

export interface ValidationIssue {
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
    | 'FORBIDDEN_KEY'
    | 'DUPLICATE_VALUE'
    | 'CROSS_FIELD_INVARIANT'
    | 'STREAM_ORDER_VIOLATION'
    | 'STREAM_SCOPE_MISMATCH'
    | 'DUPLICATE_EVENT_ID';
  readonly message: string;
}

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export interface StreamValidationOptions {
  readonly enforceSingleSession?: boolean;
  readonly enforceSingleProject?: boolean;
  readonly enforceMonotonicSequence?: boolean;
  readonly enforceMonotonicTurn?: boolean;
  readonly enforceUniqueEventIds?: boolean;
}

export class ZyloEventValidationError extends Error {
  readonly issues: readonly ValidationIssue[];

  constructor(issues: readonly ValidationIssue[]) {
    const first = issues[0];
    const summary = first
      ? `Invalid Zylo event (${issues.length} issue${issues.length === 1 ? '' : 's'}): ${first.path} - ${first.message}`
      : 'Invalid Zylo event';
    super(summary);
    this.name = 'ZyloEventValidationError';
    this.issues = issues;
  }
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const ISO_UTC_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

const ENVELOPE_KEYS = new Set([
  'schema_version',
  'event_id',
  'session_id',
  'project_id',
  'episode_id',
  'sequence',
  'turn',
  'world_time',
  'timestamp',
  'source',
  'type',
  'payload',
  'metadata',
]);

const SOURCE_KEYS = new Set(['layer', 'model_id', 'receipt_id']);

const PAYLOAD_KEYS: Record<ZyloEventType, ReadonlySet<string>> = {
  dialogue: new Set([
    'speaker_id',
    'speaker_name',
    'text',
    'action',
    'emotion',
    'addressee_ids',
    'delivery',
    'cue_id',
  ]),
  narration: new Set([
    'text',
    'perspective',
    'focus_entity_ids',
    'action',
    'is_beat_silent',
  ]),
  emotion_shift: new Set([
    'entity_id',
    'entity_name',
    'from_emotion',
    'to_emotion',
    'intensity',
    'trigger_reason',
    'expression_hint',
  ]),
  scene_change: new Set([
    'from_scene_id',
    'to_scene_id',
    'location_id',
    'location_name',
    'time_phase',
    'mood',
    'participants',
    'transition',
    'summary',
    'triggers_handoff',
  ]),
  micro_checkpoint: new Set([
    'checkpoint_id',
    'episode_id',
    'turn_start',
    'turn_end',
    'reason',
    'summary',
    'active_scene_id',
    'crystallized_fact_refs',
    'working_note_ref',
    'pcm_receipt_id',
    'silent',
  ]),
  episode_closed: new Set([
    'episode_id',
    'episode_number',
    'title',
    'source_tier',
    'turn_start',
    'turn_end',
    'summary',
    'artifact_id',
    'receipt_id',
    'divergence_count',
    'next_episode_id',
    'redrafted_draft_episode_ids',
  ]),
  world_delta: new Set([
    'delta_id',
    'delta_kind',
    'target_path',
    'operation',
    'previous_value',
    'new_value',
    'canon_basis',
    'epistemic_status',
    'decision_id',
    'memory_id',
    'receipt_id',
    'relevance_reason',
  ]),
};

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function joinPath(base: string, key: string): string {
  return base ? `${base}.${key}` : key;
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  basePath: string,
  issues: ValidationIssue[],
): void {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) {
      issues.push({
        path: joinPath(basePath, key),
        code: 'FORBIDDEN_KEY',
        message: `Forbidden object key "${key}"`,
      });
      continue;
    }
    if (!allowed.has(key)) {
      issues.push({
        path: joinPath(basePath, key),
        code: 'UNKNOWN_FIELD',
        message: `Unexpected field "${key}"`,
      });
    }
  }
}

function requireNonEmptyString(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ValidationIssue[],
): string | null {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return null;
  }
  const value = obj[key];
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: `Expected string` });
    return null;
  }
  if (value.trim().length === 0) {
    issues.push({ path, code: 'EMPTY_STRING', message: `Expected non-empty string` });
    return null;
  }
  return value;
}

function optionalNonEmptyString(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ValidationIssue[],
): void {
  if (!hasOwn(obj, key)) return;
  const path = joinPath(basePath, key);
  const value = obj[key];
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: `Expected string` });
    return;
  }
  if (value.trim().length === 0) {
    issues.push({ path, code: 'EMPTY_STRING', message: `Expected non-empty string` });
  }
}

function requireNullableNonEmptyString(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ValidationIssue[],
): void {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return;
  }
  const value = obj[key];
  if (value === null) return;
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: `Expected string or null` });
    return;
  }
  if (value.trim().length === 0) {
    issues.push({ path, code: 'EMPTY_STRING', message: `Expected non-empty string or null` });
  }
}

function optionalNullableNonEmptyString(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ValidationIssue[],
): void {
  if (!hasOwn(obj, key)) return;
  const path = joinPath(basePath, key);
  const value = obj[key];
  if (value === null) return;
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: `Expected string or null` });
    return;
  }
  if (value.trim().length === 0) {
    issues.push({ path, code: 'EMPTY_STRING', message: `Expected non-empty string or null` });
  }
}

function requireSafeInt(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  min: number,
  issues: ValidationIssue[],
): number | null {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return null;
  }
  const value = obj[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isSafeInteger(value)) {
    issues.push({ path, code: 'INVALID_NUMBER', message: `Expected finite safe integer` });
    return null;
  }
  if (value < min) {
    issues.push({ path, code: 'OUT_OF_RANGE', message: `Expected integer >= ${min}` });
    return null;
  }
  return value;
}

function requireFiniteNumberInRange(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  min: number,
  max: number,
  issues: ValidationIssue[],
): void {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return;
  }
  const value = obj[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    issues.push({ path, code: 'INVALID_NUMBER', message: `Expected finite number` });
    return;
  }
  if (value < min || value > max) {
    issues.push({ path, code: 'OUT_OF_RANGE', message: `Expected number in [${min}, ${max}]` });
  }
}

function requireBoolean(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ValidationIssue[],
): void {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return;
  }
  if (typeof obj[key] !== 'boolean') {
    issues.push({ path, code: 'INVALID_TYPE', message: `Expected boolean` });
  }
}

function optionalBoolean(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ValidationIssue[],
): void {
  if (!hasOwn(obj, key)) return;
  if (typeof obj[key] !== 'boolean') {
    issues.push({
      path: joinPath(basePath, key),
      code: 'INVALID_TYPE',
      message: `Expected boolean`,
    });
  }
}

function requireEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  basePath: string,
  issues: ValidationIssue[],
): T | null {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return null;
  }
  const value = obj[key];
  if (typeof value !== 'string') {
    issues.push({
      path,
      code: 'INVALID_TYPE',
      message: `Expected string`,
    });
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

function optionalEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  basePath: string,
  issues: ValidationIssue[],
): void {
  if (!hasOwn(obj, key)) return;
  const path = joinPath(basePath, key);
  const value = obj[key];
  if (typeof value !== 'string') {
    issues.push({
      path,
      code: 'INVALID_TYPE',
      message: `Expected string`,
    });
    return;
  }
  if (!allowed.includes(value as T)) {
    issues.push({
      path,
      code: 'INVALID_ENUM',
      message: `Expected one of: ${allowed.join(', ')}`,
    });
  }
}

function validateStringArray(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  required: boolean,
  unique: boolean,
  issues: ValidationIssue[],
): void {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    if (required) {
      issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    }
    return;
  }
  const value = obj[key];
  if (!Array.isArray(value)) {
    issues.push({ path, code: 'INVALID_TYPE', message: `Expected array of non-empty strings` });
    return;
  }
  const seen = unique ? new Set<string>() : null;
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    const itemPath = `${path}[${i}]`;
    if (typeof item !== 'string') {
      issues.push({ path: itemPath, code: 'INVALID_TYPE', message: `Expected string` });
      continue;
    }
    if (item.trim().length === 0) {
      issues.push({ path: itemPath, code: 'EMPTY_STRING', message: `Expected non-empty string` });
      continue;
    }
    if (seen) {
      if (seen.has(item)) {
        issues.push({
          path: itemPath,
          code: 'DUPLICATE_VALUE',
          message: `Duplicate value "${item}"`,
        });
      } else {
        seen.add(item);
      }
    }
  }
}

function isValidIsoUtcTimestamp(value: string): boolean {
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

function validateJsonValue(
  value: unknown,
  path: string,
  issues: ValidationIssue[],
  seen: WeakSet<object>,
): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      issues.push({ path, code: 'INVALID_JSON', message: `Expected finite JSON number` });
    }
    return;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      issues.push({ path, code: 'INVALID_JSON', message: `Circular reference is not valid JSON` });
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
      issues.push({ path, code: 'INVALID_JSON', message: `Circular reference is not valid JSON` });
      return;
    }
    seen.add(value);
    for (const key of Object.keys(value)) {
      const childPath = joinPath(path, key);
      if (FORBIDDEN_KEYS.has(key)) {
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

function validateSource(
  obj: Record<string, unknown>,
  issues: ValidationIssue[],
): void {
  if (!hasOwn(obj, 'source')) {
    issues.push({ path: 'source', code: 'MISSING_FIELD', message: `Required field "source" is missing` });
    return;
  }
  const source = obj['source'];
  if (!isPlainObject(source)) {
    issues.push({ path: 'source', code: 'INVALID_TYPE', message: `Expected plain object` });
    return;
  }
  checkAllowedKeys(source, SOURCE_KEYS, 'source', issues);
  requireEnum(source, 'layer', ZYLO_EVENT_SOURCE_LAYERS, 'source', issues);
  optionalNonEmptyString(source, 'model_id', 'source', issues);
  optionalNonEmptyString(source, 'receipt_id', 'source', issues);
}

function validatePayload(
  type: ZyloEventType,
  payload: unknown,
  envelopeEpisodeId: string | null,
  issues: ValidationIssue[],
): void {
  if (!isPlainObject(payload)) {
    issues.push({ path: 'payload', code: 'INVALID_TYPE', message: `Expected plain object` });
    return;
  }
  checkAllowedKeys(payload, PAYLOAD_KEYS[type], 'payload', issues);

  switch (type) {
    case 'dialogue': {
      requireNonEmptyString(payload, 'speaker_id', 'payload', issues);
      requireNonEmptyString(payload, 'speaker_name', 'payload', issues);
      requireNonEmptyString(payload, 'text', 'payload', issues);
      optionalNonEmptyString(payload, 'action', 'payload', issues);
      optionalNonEmptyString(payload, 'emotion', 'payload', issues);
      validateStringArray(payload, 'addressee_ids', 'payload', false, true, issues);
      optionalEnum(payload, 'delivery', ZYLO_DIALOGUE_DELIVERIES, 'payload', issues);
      optionalNonEmptyString(payload, 'cue_id', 'payload', issues);
      break;
    }
    case 'narration': {
      requireNonEmptyString(payload, 'text', 'payload', issues);
      optionalEnum(payload, 'perspective', ZYLO_NARRATION_PERSPECTIVES, 'payload', issues);
      validateStringArray(payload, 'focus_entity_ids', 'payload', false, true, issues);
      optionalNonEmptyString(payload, 'action', 'payload', issues);
      optionalBoolean(payload, 'is_beat_silent', 'payload', issues);
      break;
    }
    case 'emotion_shift': {
      requireNonEmptyString(payload, 'entity_id', 'payload', issues);
      optionalNonEmptyString(payload, 'entity_name', 'payload', issues);
      requireNullableNonEmptyString(payload, 'from_emotion', 'payload', issues);
      requireNonEmptyString(payload, 'to_emotion', 'payload', issues);
      requireFiniteNumberInRange(payload, 'intensity', 'payload', 0, 1, issues);
      optionalNonEmptyString(payload, 'trigger_reason', 'payload', issues);
      optionalNonEmptyString(payload, 'expression_hint', 'payload', issues);
      break;
    }
    case 'scene_change': {
      requireNullableNonEmptyString(payload, 'from_scene_id', 'payload', issues);
      requireNonEmptyString(payload, 'to_scene_id', 'payload', issues);
      requireNonEmptyString(payload, 'location_id', 'payload', issues);
      requireNonEmptyString(payload, 'location_name', 'payload', issues);
      optionalNonEmptyString(payload, 'time_phase', 'payload', issues);
      optionalNonEmptyString(payload, 'mood', 'payload', issues);
      validateStringArray(payload, 'participants', 'payload', true, true, issues);
      requireEnum(payload, 'transition', ZYLO_SCENE_TRANSITIONS, 'payload', issues);
      optionalNonEmptyString(payload, 'summary', 'payload', issues);
      optionalBoolean(payload, 'triggers_handoff', 'payload', issues);
      break;
    }
    case 'micro_checkpoint': {
      requireNonEmptyString(payload, 'checkpoint_id', 'payload', issues);
      const payloadEpisodeId = requireNonEmptyString(payload, 'episode_id', 'payload', issues);
      if (envelopeEpisodeId !== null && payloadEpisodeId !== null && payloadEpisodeId !== envelopeEpisodeId) {
        issues.push({
          path: 'payload.episode_id',
          code: 'CROSS_FIELD_INVARIANT',
          message: `Must match envelope episode_id "${envelopeEpisodeId}"`,
        });
      }
      const turnStart = requireSafeInt(payload, 'turn_start', 'payload', 0, issues);
      const turnEnd = requireSafeInt(payload, 'turn_end', 'payload', 0, issues);
      if (turnStart !== null && turnEnd !== null && turnEnd < turnStart) {
        issues.push({
          path: 'payload.turn_end',
          code: 'CROSS_FIELD_INVARIANT',
          message: `turn_end (${turnEnd}) must be >= turn_start (${turnStart})`,
        });
      }
      requireEnum(payload, 'reason', ZYLO_MICRO_CHECKPOINT_REASONS, 'payload', issues);
      requireNonEmptyString(payload, 'summary', 'payload', issues);
      requireNonEmptyString(payload, 'active_scene_id', 'payload', issues);
      validateStringArray(payload, 'crystallized_fact_refs', 'payload', true, true, issues);
      optionalNonEmptyString(payload, 'working_note_ref', 'payload', issues);
      optionalNonEmptyString(payload, 'pcm_receipt_id', 'payload', issues);
      requireBoolean(payload, 'silent', 'payload', issues);
      break;
    }
    case 'episode_closed': {
      const payloadEpisodeId = requireNonEmptyString(payload, 'episode_id', 'payload', issues);
      if (envelopeEpisodeId !== null && payloadEpisodeId !== null && payloadEpisodeId !== envelopeEpisodeId) {
        issues.push({
          path: 'payload.episode_id',
          code: 'CROSS_FIELD_INVARIANT',
          message: `Must match envelope episode_id "${envelopeEpisodeId}"`,
        });
      }
      requireSafeInt(payload, 'episode_number', 'payload', 1, issues);
      requireNonEmptyString(payload, 'title', 'payload', issues);
      requireEnum(payload, 'source_tier', ZYLO_EPISODE_SOURCE_TIERS, 'payload', issues);
      const turnStart = requireSafeInt(payload, 'turn_start', 'payload', 0, issues);
      const turnEnd = requireSafeInt(payload, 'turn_end', 'payload', 0, issues);
      if (turnStart !== null && turnEnd !== null && turnEnd < turnStart) {
        issues.push({
          path: 'payload.turn_end',
          code: 'CROSS_FIELD_INVARIANT',
          message: `turn_end (${turnEnd}) must be >= turn_start (${turnStart})`,
        });
      }
      requireNonEmptyString(payload, 'summary', 'payload', issues);
      requireNonEmptyString(payload, 'artifact_id', 'payload', issues);
      requireNonEmptyString(payload, 'receipt_id', 'payload', issues);
      requireSafeInt(payload, 'divergence_count', 'payload', 0, issues);
      optionalNullableNonEmptyString(payload, 'next_episode_id', 'payload', issues);
      validateStringArray(payload, 'redrafted_draft_episode_ids', 'payload', true, true, issues);
      break;
    }
    case 'world_delta': {
      requireNonEmptyString(payload, 'delta_id', 'payload', issues);
      requireEnum(payload, 'delta_kind', ZYLO_WORLD_DELTA_KINDS, 'payload', issues);
      requireNonEmptyString(payload, 'target_path', 'payload', issues);
      const operation = requireEnum(payload, 'operation', ZYLO_WORLD_DELTA_OPERATIONS, 'payload', issues);

      const hasPrev = hasOwn(payload, 'previous_value');
      if (!hasPrev) {
        issues.push({
          path: 'payload.previous_value',
          code: 'MISSING_FIELD',
          message: `Required field "previous_value" is missing`,
        });
      } else {
        validateJsonValue(payload['previous_value'], 'payload.previous_value', issues, new WeakSet());
      }

      const hasNext = hasOwn(payload, 'new_value');
      if (!hasNext) {
        issues.push({
          path: 'payload.new_value',
          code: 'MISSING_FIELD',
          message: `Required field "new_value" is missing`,
        });
      } else {
        validateJsonValue(payload['new_value'], 'payload.new_value', issues, new WeakSet());
      }

      if (operation === 'increment') {
        if (hasNext && (typeof payload['new_value'] !== 'number' || !Number.isFinite(payload['new_value']))) {
          issues.push({
            path: 'payload.new_value',
            code: 'CROSS_FIELD_INVARIANT',
            message: `increment operation requires finite numeric new_value`,
          });
        }
        if (
          hasPrev &&
          payload['previous_value'] !== null &&
          (typeof payload['previous_value'] !== 'number' || !Number.isFinite(payload['previous_value']))
        ) {
          issues.push({
            path: 'payload.previous_value',
            code: 'CROSS_FIELD_INVARIANT',
            message: `increment operation requires finite numeric or null previous_value`,
          });
        }
      }

      requireEnum(payload, 'canon_basis', ZYLO_CANON_BASES, 'payload', issues);
      requireEnum(payload, 'epistemic_status', ZYLO_EPISTEMIC_STATUSES, 'payload', issues);
      optionalNonEmptyString(payload, 'decision_id', 'payload', issues);
      optionalNonEmptyString(payload, 'memory_id', 'payload', issues);
      optionalNonEmptyString(payload, 'receipt_id', 'payload', issues);
      requireNonEmptyString(payload, 'relevance_reason', 'payload', issues);
      break;
    }
  }
}

export function validateEvent(input: unknown): ValidationResult<ZyloEvent> {
  const issues: ValidationIssue[] = [];

  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: '', code: 'INVALID_TYPE', message: `Expected plain event object` }],
    };
  }

  checkAllowedKeys(input, ENVELOPE_KEYS, '', issues);

  if (!hasOwn(input, 'schema_version')) {
    issues.push({
      path: 'schema_version',
      code: 'MISSING_FIELD',
      message: `Required field "schema_version" is missing`,
    });
  } else if (input['schema_version'] !== ZYLO_EVENT_SCHEMA_VERSION) {
    issues.push({
      path: 'schema_version',
      code: 'INVALID_ENUM',
      message: `Expected schema_version "${ZYLO_EVENT_SCHEMA_VERSION}"`,
    });
  }

  requireNonEmptyString(input, 'event_id', '', issues);
  requireNonEmptyString(input, 'session_id', '', issues);
  requireNonEmptyString(input, 'project_id', '', issues);
  const episodeId = requireNonEmptyString(input, 'episode_id', '', issues);
  requireSafeInt(input, 'sequence', '', 0, issues);
  requireSafeInt(input, 'turn', '', 0, issues);
  optionalNullableNonEmptyString(input, 'world_time', '', issues);

  const timestamp = requireNonEmptyString(input, 'timestamp', '', issues);
  if (timestamp !== null && !isValidIsoUtcTimestamp(timestamp)) {
    issues.push({
      path: 'timestamp',
      code: 'INVALID_TIMESTAMP',
      message: `Expected valid ISO 8601 UTC timestamp (e.g. 2026-12-24T12:00:00.000Z)`,
    });
  }

  validateSource(input, issues);

  const type = requireEnum(input, 'type', ZYLO_EVENT_TYPES, '', issues);
  if (!hasOwn(input, 'payload')) {
    issues.push({ path: 'payload', code: 'MISSING_FIELD', message: `Required field "payload" is missing` });
  } else if (type !== null) {
    validatePayload(type, input['payload'], episodeId, issues);
  }

  if (hasOwn(input, 'metadata')) {
    const metadata = input['metadata'];
    if (!isPlainObject(metadata)) {
      issues.push({ path: 'metadata', code: 'INVALID_TYPE', message: `Expected plain JSON object` });
    } else {
      validateJsonValue(metadata, 'metadata', issues, new WeakSet());
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return { ok: true, value: input as unknown as ZyloEvent };
}

export function isZyloEvent(input: unknown): input is ZyloEvent {
  return validateEvent(input).ok;
}

export function parseEvent(input: unknown): ZyloEvent {
  const result = validateEvent(input);
  if (!result.ok) {
    throw new ZyloEventValidationError(result.issues);
  }
  return result.value;
}

export function validateEventStream(
  input: unknown,
  options: StreamValidationOptions = {},
): ValidationResult<ZyloEvent[]> {
  if (!Array.isArray(input)) {
    return {
      ok: false,
      issues: [{ path: '', code: 'INVALID_TYPE', message: `Expected array of Zylo events` }],
    };
  }

  const enforceSingleSession = options.enforceSingleSession ?? true;
  const enforceSingleProject = options.enforceSingleProject ?? true;
  const enforceMonotonicSequence = options.enforceMonotonicSequence ?? true;
  const enforceMonotonicTurn = options.enforceMonotonicTurn ?? true;
  const enforceUniqueEventIds = options.enforceUniqueEventIds ?? true;

  const issues: ValidationIssue[] = [];
  const validEvents: ZyloEvent[] = [];
  const seenEventIds = new Set<string>();

  let expectedSessionId: string | null = null;
  let expectedProjectId: string | null = null;
  let prevSequence: number | null = null;
  let prevTurn: number | null = null;

  for (let i = 0; i < input.length; i++) {
    const prefix = `[${i}]`;
    const result = validateEvent(input[i]);
    if (!result.ok) {
      for (const issue of result.issues) {
        issues.push({
          ...issue,
          path: issue.path ? `${prefix}.${issue.path}` : prefix,
        });
      }
      continue;
    }

    const event = result.value;
    if (enforceUniqueEventIds) {
      if (seenEventIds.has(event.event_id)) {
        issues.push({
          path: `${prefix}.event_id`,
          code: 'DUPLICATE_EVENT_ID',
          message: `Duplicate event_id "${event.event_id}" in stream`,
        });
      } else {
        seenEventIds.add(event.event_id);
      }
    }

    if (enforceSingleSession) {
      if (expectedSessionId === null) {
        expectedSessionId = event.session_id;
      } else if (event.session_id !== expectedSessionId) {
        issues.push({
          path: `${prefix}.session_id`,
          code: 'STREAM_SCOPE_MISMATCH',
          message: `Expected session_id "${expectedSessionId}", got "${event.session_id}"`,
        });
      }
    }

    if (enforceSingleProject) {
      if (expectedProjectId === null) {
        expectedProjectId = event.project_id;
      } else if (event.project_id !== expectedProjectId) {
        issues.push({
          path: `${prefix}.project_id`,
          code: 'STREAM_SCOPE_MISMATCH',
          message: `Expected project_id "${expectedProjectId}", got "${event.project_id}"`,
        });
      }
    }

    if (enforceMonotonicSequence) {
      if (prevSequence !== null && event.sequence <= prevSequence) {
        issues.push({
          path: `${prefix}.sequence`,
          code: 'STREAM_ORDER_VIOLATION',
          message: `sequence (${event.sequence}) must be strictly greater than previous sequence (${prevSequence})`,
        });
      }
      prevSequence = event.sequence;
    }

    if (enforceMonotonicTurn) {
      if (prevTurn !== null && event.turn < prevTurn) {
        issues.push({
          path: `${prefix}.turn`,
          code: 'STREAM_ORDER_VIOLATION',
          message: `turn (${event.turn}) must be >= previous turn (${prevTurn})`,
        });
      }
      prevTurn = event.turn;
    }

    validEvents.push(event);
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return { ok: true, value: validEvents };
}
