import { ZYLO_EPISTEMIC_STATUSES, type ZyloEpistemicStatus } from '../events/types.js';
import type { ZyloRulesetManifest } from '../manifest/types.js';
import { parseRulesetManifest } from '../manifest/validate.js';
import type { PcmReceiptRecord, PcmStore } from '../pcm/types.js';
import {
  WorldValidationError,
  canonicalizeKey,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  fetchPagedAll,
  hasOwn,
  isPlainObject,
  isValidIsoUtcTimestamp,
  optionalNullableNonEmptyString,
  optionalSafeInt,
  requireEnum,
  requireNonEmptyString,
  requireSafeInt,
  validateTargetPath,
  type WorldValidationIssue,
  type WorldValidationResult,
} from '../world/shared.js';
import { ZYLO_OVERLAY_CATEGORIES, type OverlayCategory } from '../world/types.js';
import { validateDualProjectionPayload } from './projection.js';
import {
  ZYLO_HANDOFF_ENVELOPE_FORMAT,
  ZYLO_HANDOFF_REASONS,
  ZYLO_HANDOFF_RECORD_TAG,
  ZYLO_HANDOFF_SCHEMA_VERSION,
  type DualProjectionPayload,
  type HandoffTriggerReason,
  type HandoffWorkingNote,
  type StoredHandoffWorkingNote,
  type TtlSweepResult,
} from './types.js';

const HANDOFF_NOTE_KEYS = new Set([
  'format',
  'schema_version',
  'handoff_id',
  'project_id',
  'task_id',
  'episode_id',
  'reason',
  'created_turn',
  'ttl_turns',
  'last_refreshed_turn',
  'expires_at_turn',
  'active_scene_id',
  'active_mood',
  'subtext_summary',
  'dual_projection',
  'canonical_key',
  'target_path',
  'category',
  'epistemic_status',
  'repeat_count',
  'from_model_id',
  'to_model_id',
  'source_event_id',
  'superseded_by_entry_id',
  'created_at',
]);

const CREATE_HANDOFF_PARAMS_KEYS = new Set([
  'handoff_id',
  'project_id',
  'task_id',
  'episode_id',
  'reason',
  'created_turn',
  'ttl_turns_override',
  'active_scene_id',
  'active_mood',
  'subtext_summary',
  'dual_projection',
  'canonical_key',
  'target_path',
  'category',
  'epistemic_status',
  'repeat_count',
  'from_model_id',
  'to_model_id',
  'source_event_id',
  'created_at',
]);

export function validateHandoffWorkingNote(
  input: unknown,
  basePath = 'note',
): WorldValidationResult<HandoffWorkingNote> {
  const issues: WorldValidationIssue[] = [];
  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: basePath, code: 'INVALID_TYPE', message: 'Expected plain HandoffWorkingNote object' }],
    };
  }
  checkAllowedKeys(input, HANDOFF_NOTE_KEYS, basePath, issues);

  if (input['format'] !== ZYLO_HANDOFF_ENVELOPE_FORMAT) {
    issues.push({
      path: `${basePath}.format`,
      code: hasOwn(input, 'format') ? 'INVALID_ENUM' : 'MISSING_FIELD',
      message: `Expected format "${ZYLO_HANDOFF_ENVELOPE_FORMAT}"`,
    });
  }
  if (input['schema_version'] !== ZYLO_HANDOFF_SCHEMA_VERSION) {
    issues.push({
      path: `${basePath}.schema_version`,
      code: hasOwn(input, 'schema_version') ? 'INVALID_ENUM' : 'MISSING_FIELD',
      message: `Expected schema_version "${ZYLO_HANDOFF_SCHEMA_VERSION}"`,
    });
  }

  requireNonEmptyString(input, 'handoff_id', basePath, issues);
  requireNonEmptyString(input, 'project_id', basePath, issues);
  if (!hasOwn(input, 'task_id')) {
    issues.push({ path: `${basePath}.task_id`, code: 'MISSING_FIELD', message: 'Required field "task_id" is missing (use null if unset)' });
  } else {
    optionalNullableNonEmptyString(input, 'task_id', basePath, issues);
  }
  requireNonEmptyString(input, 'episode_id', basePath, issues);
  requireEnum(input, 'reason', ZYLO_HANDOFF_REASONS, basePath, issues);

  const createdTurn = requireSafeInt(input, 'created_turn', basePath, 0, issues);
  const ttlTurns = requireSafeInt(input, 'ttl_turns', basePath, 1, issues);
  const refreshedTurn = requireSafeInt(input, 'last_refreshed_turn', basePath, 0, issues);
  const expiresAtTurn = requireSafeInt(input, 'expires_at_turn', basePath, 1, issues);

  if (createdTurn !== null && refreshedTurn !== null && refreshedTurn < createdTurn) {
    issues.push({
      path: `${basePath}.last_refreshed_turn`,
      code: 'CROSS_FIELD_INVARIANT',
      message: `last_refreshed_turn (${refreshedTurn}) must be >= created_turn (${createdTurn})`,
    });
  }
  if (refreshedTurn !== null && ttlTurns !== null && expiresAtTurn !== null) {
    if (expiresAtTurn !== refreshedTurn + ttlTurns) {
      issues.push({
        path: `${basePath}.expires_at_turn`,
        code: 'CROSS_FIELD_INVARIANT',
        message: `expires_at_turn (${expiresAtTurn}) must equal last_refreshed_turn + ttl_turns (${refreshedTurn + ttlTurns})`,
      });
    }
  }

  requireNonEmptyString(input, 'active_scene_id', basePath, issues);
  requireNonEmptyString(input, 'active_mood', basePath, issues);
  requireNonEmptyString(input, 'subtext_summary', basePath, issues);

  if (hasOwn(input, 'dual_projection')) {
    const dpRes = validateDualProjectionPayload(input['dual_projection'], `${basePath}.dual_projection`);
    if (!dpRes.ok) issues.push(...dpRes.issues);
  }

  if (hasOwn(input, 'canonical_key')) {
    const ck = requireNonEmptyString(input, 'canonical_key', basePath, issues);
    if (ck !== null) {
      try {
        const normalized = canonicalizeKey(ck);
        if (normalized !== ck) {
          issues.push({
            path: `${basePath}.canonical_key`,
            code: 'CROSS_FIELD_INVARIANT',
            message: `canonical_key must already be normalized ("${normalized}")`,
          });
        }
      } catch {
        issues.push({ path: `${basePath}.canonical_key`, code: 'EMPTY_STRING', message: 'canonical_key must be non-empty' });
      }
    }
  }
  if (hasOwn(input, 'target_path')) {
    validateTargetPath(input['target_path'], `${basePath}.target_path`, issues);
  }
  if (hasOwn(input, 'category')) {
    requireEnum(input, 'category', ZYLO_OVERLAY_CATEGORIES, basePath, issues);
  }
  if (hasOwn(input, 'epistemic_status')) {
    requireEnum(input, 'epistemic_status', ZYLO_EPISTEMIC_STATUSES, basePath, issues);
  }
  optionalSafeInt(input, 'repeat_count', basePath, 0, issues);
  optionalNullableNonEmptyString(input, 'from_model_id', basePath, issues);
  optionalNullableNonEmptyString(input, 'to_model_id', basePath, issues);
  optionalNullableNonEmptyString(input, 'source_event_id', basePath, issues);
  optionalNullableNonEmptyString(input, 'superseded_by_entry_id', basePath, issues);

  const createdAt = requireNonEmptyString(input, 'created_at', basePath, issues);
  if (createdAt !== null && !isValidIsoUtcTimestamp(createdAt)) {
    issues.push({
      path: `${basePath}.created_at`,
      code: 'INVALID_TIMESTAMP',
      message: 'Expected valid ISO 8601 UTC timestamp',
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: deepCloneJson(input) as unknown as HandoffWorkingNote };
}

export interface CreateHandoffWorkingNoteParams {
  readonly handoff_id: string;
  readonly project_id: string;
  readonly task_id?: string | null;
  readonly episode_id: string;
  readonly reason: HandoffTriggerReason;
  readonly created_turn: number;
  readonly ttl_turns_override?: number;
  readonly active_scene_id: string;
  readonly active_mood: string;
  readonly subtext_summary: string;
  readonly dual_projection?: DualProjectionPayload;
  readonly canonical_key?: string;
  readonly target_path?: string;
  readonly category?: OverlayCategory;
  readonly epistemic_status?: ZyloEpistemicStatus;
  readonly repeat_count?: number;
  readonly from_model_id?: string | null;
  readonly to_model_id?: string | null;
  readonly source_event_id?: string | null;
  readonly created_at: string;
}

export function createHandoffWorkingNote(
  params: CreateHandoffWorkingNoteParams,
  manifest: ZyloRulesetManifest,
): HandoffWorkingNote {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain CreateHandoffWorkingNoteParams object' },
    ]);
  }
  const issues: WorldValidationIssue[] = [];
  checkAllowedKeys(params as unknown as Record<string, unknown>, CREATE_HANDOFF_PARAMS_KEYS, 'params', issues);
  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }
  const validManifest = parseRulesetManifest(manifest);
  const ttlTurns =
    params.ttl_turns_override !== undefined
      ? params.ttl_turns_override
      : validManifest.handoff_note_ttl_turns;

  if (typeof ttlTurns !== 'number' || !Number.isSafeInteger(ttlTurns) || ttlTurns < 1) {
    throw new WorldValidationError([
      { path: 'ttl_turns', code: 'OUT_OF_RANGE', message: 'ttl_turns must be a safe integer >= 1' },
    ]);
  }

  const normalizedKey =
    params.canonical_key !== undefined
      ? canonicalizeKey(params.canonical_key)
      : undefined;

  const candidate: Record<string, unknown> = {
    format: ZYLO_HANDOFF_ENVELOPE_FORMAT,
    schema_version: ZYLO_HANDOFF_SCHEMA_VERSION,
    handoff_id: params.handoff_id,
    project_id: params.project_id,
    task_id: params.task_id ?? null,
    episode_id: params.episode_id,
    reason: params.reason,
    created_turn: params.created_turn,
    ttl_turns: ttlTurns,
    last_refreshed_turn: params.created_turn,
    expires_at_turn: params.created_turn + ttlTurns,
    active_scene_id: params.active_scene_id,
    active_mood: params.active_mood,
    subtext_summary: params.subtext_summary,
    created_at: params.created_at,
  };
  if (params.dual_projection !== undefined) candidate['dual_projection'] = params.dual_projection;
  if (normalizedKey !== undefined) candidate['canonical_key'] = normalizedKey;
  if (params.target_path !== undefined) candidate['target_path'] = params.target_path;
  if (params.category !== undefined) candidate['category'] = params.category;
  if (params.epistemic_status !== undefined) candidate['epistemic_status'] = params.epistemic_status;
  if (params.repeat_count !== undefined) candidate['repeat_count'] = params.repeat_count;
  if (params.from_model_id !== undefined) candidate['from_model_id'] = params.from_model_id;
  if (params.to_model_id !== undefined) candidate['to_model_id'] = params.to_model_id;
  if (params.source_event_id !== undefined) candidate['source_event_id'] = params.source_event_id;

  const res = validateHandoffWorkingNote(candidate);
  if (!res.ok) {
    throw new WorldValidationError(res.issues);
  }
  return deepFreeze(res.value);
}

export function refreshHandoffWorkingNote(
  note: HandoffWorkingNote,
  currentTurn: number,
  ttlTurnsOverride?: number,
): HandoffWorkingNote {
  const res = validateHandoffWorkingNote(note);
  if (!res.ok) {
    throw new WorldValidationError(res.issues);
  }
  const valid = res.value;
  if (typeof currentTurn !== 'number' || !Number.isSafeInteger(currentTurn) || currentTurn < valid.last_refreshed_turn) {
    throw new WorldValidationError([
      {
        path: 'current_turn',
        code: 'OUT_OF_RANGE',
        message: `current_turn must be a safe integer >= last_refreshed_turn (${valid.last_refreshed_turn})`,
      },
    ]);
  }
  const ttl = ttlTurnsOverride ?? valid.ttl_turns;
  if (typeof ttl !== 'number' || !Number.isSafeInteger(ttl) || ttl < 1) {
    throw new WorldValidationError([
      { path: 'ttl_turns', code: 'OUT_OF_RANGE', message: 'ttl_turns must be a safe integer >= 1' },
    ]);
  }
  return deepFreeze({
    ...deepCloneJson(valid),
    ttl_turns: ttl,
    last_refreshed_turn: currentTurn,
    expires_at_turn: currentTurn + ttl,
  });
}

export function isHandoffNoteExpired(note: HandoffWorkingNote, currentTurn: number): boolean {
  const res = validateHandoffWorkingNote(note);
  if (!res.ok) {
    throw new WorldValidationError(res.issues);
  }
  if (typeof currentTurn !== 'number' || !Number.isSafeInteger(currentTurn) || currentTurn < 0) {
    throw new WorldValidationError([
      { path: 'current_turn', code: 'OUT_OF_RANGE', message: 'current_turn must be a safe integer >= 0' },
    ]);
  }
  return currentTurn >= res.value.expires_at_turn;
}

export function buildHandoffMemoryTags(note: HandoffWorkingNote): string[] {
  const tags = [
    'zylo',
    ZYLO_HANDOFF_RECORD_TAG,
    ZYLO_HANDOFF_ENVELOPE_FORMAT,
    `reason:${note.reason}`,
    `ttl_turns:${note.ttl_turns}`,
    `created_turn:${note.created_turn}`,
    `expires_at_turn:${note.expires_at_turn}`,
  ];
  if (note.canonical_key !== undefined) {
    tags.push(`canon_key:${note.canonical_key}`);
  }
  if (note.dual_projection?.sensitive) {
    tags.push('sensitive_dual_projection');
  }
  return tags;
}

export interface LoadActiveHandoffNotesParams {
  readonly pcmStore: PcmStore;
  readonly project_id: string;
  readonly task_id?: string;
  readonly include_expired?: boolean;
}

export async function loadActiveHandoffNotes(
  params: LoadActiveHandoffNotesParams,
): Promise<readonly StoredHandoffWorkingNote[]> {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain LoadActiveHandoffNotesParams object' },
    ]);
  }
  const issues: WorldValidationIssue[] = [];
  checkAllowedKeys(
    params as unknown as Record<string, unknown>,
    new Set(['pcmStore', 'project_id', 'task_id', 'include_expired']),
    'params',
    issues,
  );
  requireNonEmptyString(params as unknown as Record<string, unknown>, 'project_id', 'params', issues);
  if (issues.length > 0) throw new WorldValidationError(issues);

  const memories = await fetchPagedAll((offset, limit) =>
    params.pcmStore.searchMemories({
      project_id: params.project_id,
      ...(params.task_id !== undefined ? { task_id: params.task_id } : {}),
      type: 'working_note',
      tag: ZYLO_HANDOFF_RECORD_TAG,
      ...(params.include_expired !== undefined ? { include_expired: params.include_expired } : {}),
      limit,
      offset,
    }),
  );

  const stored: StoredHandoffWorkingNote[] = [];
  for (const mem of memories) {
    if (mem.status !== 'active') continue;
    if (mem.project_id !== params.project_id) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(mem.content) as unknown;
    } catch {
      continue;
    }
    if (!isPlainObject(parsed) || parsed['format'] !== ZYLO_HANDOFF_ENVELOPE_FORMAT) {
      continue;
    }
    if (parsed['project_id'] !== params.project_id) continue;
    const res = validateHandoffWorkingNote(parsed, `memory:${mem.id}`);
    if (!res.ok) {
      throw new WorldValidationError(res.issues);
    }
    stored.push({
      memory_id: mem.id,
      version: mem.version,
      status: mem.status,
      note: res.value,
    });
  }

  stored.sort((a, b) => {
    if (a.note.created_turn !== b.note.created_turn) return a.note.created_turn - b.note.created_turn;
    return a.memory_id < b.memory_id ? -1 : a.memory_id > b.memory_id ? 1 : 0;
  });

  return deepFreeze(stored);
}

export interface SweepExpiredHandoffNotesParams {
  readonly pcmStore: PcmStore;
  readonly project_id: string;
  readonly task_id?: string;
  readonly current_turn: number;
}

/**
 * Deterministic, idempotent turn-boundary sweep that soft-archives expired
 * `zylo_handoff_v1` `working_note` memories (`current_turn >= expires_at_turn`)
 * via `PcmStore.updateMemory({ status: 'archived' })` so fleeting subtext never
 * fossilizes into permanent lore.
 */
export async function sweepExpiredHandoffNotes(
  params: SweepExpiredHandoffNotesParams,
): Promise<TtlSweepResult> {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain SweepExpiredHandoffNotesParams object' },
    ]);
  }
  const issues: WorldValidationIssue[] = [];
  checkAllowedKeys(
    params as unknown as Record<string, unknown>,
    new Set(['pcmStore', 'project_id', 'task_id', 'current_turn']),
    'params',
    issues,
  );
  requireNonEmptyString(params as unknown as Record<string, unknown>, 'project_id', 'params', issues);
  requireSafeInt(params as unknown as Record<string, unknown>, 'current_turn', 'params', 0, issues);
  if (issues.length > 0) throw new WorldValidationError(issues);

  const memories = await fetchPagedAll((offset, limit) =>
    params.pcmStore.searchMemories({
      project_id: params.project_id,
      ...(params.task_id !== undefined ? { task_id: params.task_id } : {}),
      type: 'working_note',
      tag: ZYLO_HANDOFF_RECORD_TAG,
      include_expired: true,
      limit,
      offset,
    }),
  );

  const expiredIds: string[] = [];
  const retainedIds: string[] = [];
  const receipts: PcmReceiptRecord[] = [];
  let skippedNonHandoff = 0;

  for (const mem of memories) {
    if (mem.status !== 'active') continue;
    if (mem.project_id !== params.project_id) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(mem.content) as unknown;
    } catch {
      skippedNonHandoff += 1;
      continue;
    }
    if (!isPlainObject(parsed) || parsed['format'] !== ZYLO_HANDOFF_ENVELOPE_FORMAT) {
      skippedNonHandoff += 1;
      continue;
    }
    const res = validateHandoffWorkingNote(parsed, `memory:${mem.id}`);
    if (!res.ok) {
      throw new WorldValidationError(res.issues);
    }
    const note = res.value;
    if (params.current_turn >= note.expires_at_turn) {
      const archived = await params.pcmStore.updateMemory({
        id: mem.id,
        expected_version: mem.version,
        status: 'archived',
        idempotency_key: `zylo:handoff_expire:${params.project_id}:${mem.id}:v${mem.version}:t${note.expires_at_turn}`,
        change_summary: `Auto-expire handoff working_note ${note.handoff_id} at turn ${params.current_turn} (expires_at_turn=${note.expires_at_turn})`,
      });
      expiredIds.push(mem.id);
      receipts.push(archived.receipt);
    } else {
      retainedIds.push(mem.id);
    }
  }

  return deepFreeze({
    current_turn: params.current_turn,
    scanned_count: expiredIds.length + retainedIds.length,
    expired_memory_ids: expiredIds,
    retained_memory_ids: retainedIds,
    skipped_non_handoff_count: skippedNonHandoff,
    receipts,
    idempotent_no_op: expiredIds.length === 0,
  });
}
