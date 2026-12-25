import {
  ZYLO_EVENT_SCHEMA_VERSION,
  type MicroCheckpointEvent,
} from '../events/types.js';
import { parseEvent } from '../events/validate.js';
import type { ZyloRulesetManifest } from '../manifest/types.js';
import { parseRulesetManifest } from '../manifest/validate.js';
import {
  FORBIDDEN_WORLD_KEYS,
  WorldValidationError,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  hasOwn,
  isPlainObject,
  isValidIsoUtcTimestamp,
  requireNonEmptyString,
  requireSafeInt,
  type WorldValidationIssue,
  type WorldValidationResult,
} from '../world/shared.js';
import type {
  EmitMicroCheckpointResult,
  KernelLiveCounters,
  KernelSignalEvent,
  MicroCheckpointDecision,
} from './types.js';

const COUNTER_KEYS = new Set([
  'episode_id',
  'turn_start',
  'current_turn',
  'turns_elapsed',
  'last_checkpoint_turn',
  'turns_since_checkpoint',
  'user_energy_budget',
  'energy_by_entity',
  'mentions_by_entity',
  'emotion_shift_count',
  'scene_change_count',
  'rollback_count',
  'model_switch_count',
  'quick_polish_count',
  'active_scene_id',
  'crystallized_fact_refs',
  'pending_working_note_refs',
  'checkpoint_count',
]);

function validateNumberRecord(
  value: unknown,
  path: string,
  issues: WorldValidationIssue[],
  integerOnly: boolean,
): void {
  if (!isPlainObject(value)) {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected plain numeric map object' });
    return;
  }
  for (const key of Object.keys(value)) {
    const childPath = `${path}.${key}`;
    if (FORBIDDEN_WORLD_KEYS.has(key)) {
      issues.push({ path: childPath, code: 'FORBIDDEN_KEY', message: `Forbidden key "${key}"` });
      continue;
    }
    if (key.trim().length === 0) {
      issues.push({ path: childPath, code: 'EMPTY_STRING', message: 'Map key must be non-empty' });
      continue;
    }
    const v = value[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      issues.push({ path: childPath, code: 'OUT_OF_RANGE', message: 'Expected finite number >= 0' });
    } else if (integerOnly && !Number.isSafeInteger(v)) {
      issues.push({ path: childPath, code: 'INVALID_NUMBER', message: 'Expected safe integer >= 0' });
    }
  }
}

function validateRefArray(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: WorldValidationIssue[],
): void {
  const path = `${basePath}.${key}`;
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return;
  }
  const arr = obj[key];
  if (!Array.isArray(arr)) {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected string array' });
    return;
  }
  for (let i = 0; i < arr.length; i++) {
    if (typeof arr[i] !== 'string' || (arr[i] as string).trim().length === 0) {
      issues.push({ path: `${path}[${i}]`, code: 'EMPTY_STRING', message: 'Expected non-empty ref string' });
    }
  }
}

export function validateKernelLiveCounters(
  input: unknown,
  basePath = 'counters',
): WorldValidationResult<KernelLiveCounters> {
  const issues: WorldValidationIssue[] = [];
  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: basePath, code: 'INVALID_TYPE', message: 'Expected plain KernelLiveCounters object' }],
    };
  }
  checkAllowedKeys(input, COUNTER_KEYS, basePath, issues);
  requireNonEmptyString(input, 'episode_id', basePath, issues);
  const turnStart = requireSafeInt(input, 'turn_start', basePath, 0, issues);
  const currentTurn = requireSafeInt(input, 'current_turn', basePath, 0, issues);
  requireSafeInt(input, 'turns_elapsed', basePath, 0, issues);
  const lastCkpt = requireSafeInt(input, 'last_checkpoint_turn', basePath, 0, issues);
  requireSafeInt(input, 'turns_since_checkpoint', basePath, 0, issues);
  if (turnStart !== null && currentTurn !== null && currentTurn < turnStart) {
    issues.push({
      path: `${basePath}.current_turn`,
      code: 'CROSS_FIELD_INVARIANT',
      message: `current_turn (${currentTurn}) must be >= turn_start (${turnStart})`,
    });
  }
  if (lastCkpt !== null && currentTurn !== null && lastCkpt > currentTurn) {
    issues.push({
      path: `${basePath}.last_checkpoint_turn`,
      code: 'CROSS_FIELD_INVARIANT',
      message: `last_checkpoint_turn (${lastCkpt}) must be <= current_turn (${currentTurn})`,
    });
  }
  if (!hasOwn(input, 'user_energy_budget')) {
    issues.push({
      path: `${basePath}.user_energy_budget`,
      code: 'MISSING_FIELD',
      message: 'Required field "user_energy_budget" is missing',
    });
  } else if (
    typeof input['user_energy_budget'] !== 'number' ||
    !Number.isFinite(input['user_energy_budget']) ||
    input['user_energy_budget'] < 0
  ) {
    issues.push({
      path: `${basePath}.user_energy_budget`,
      code: 'OUT_OF_RANGE',
      message: 'user_energy_budget must be a finite number >= 0',
    });
  }

  validateNumberRecord(input['energy_by_entity'], `${basePath}.energy_by_entity`, issues, false);
  validateNumberRecord(input['mentions_by_entity'], `${basePath}.mentions_by_entity`, issues, true);
  requireSafeInt(input, 'emotion_shift_count', basePath, 0, issues);
  requireSafeInt(input, 'scene_change_count', basePath, 0, issues);
  requireSafeInt(input, 'rollback_count', basePath, 0, issues);
  requireSafeInt(input, 'model_switch_count', basePath, 0, issues);
  requireSafeInt(input, 'quick_polish_count', basePath, 0, issues);
  requireNonEmptyString(input, 'active_scene_id', basePath, issues);
  validateRefArray(input, 'crystallized_fact_refs', basePath, issues);
  validateRefArray(input, 'pending_working_note_refs', basePath, issues);
  requireSafeInt(input, 'checkpoint_count', basePath, 0, issues);

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: deepCloneJson(input) as unknown as KernelLiveCounters };
}

export function createKernelLiveCounters(params: {
  readonly episode_id: string;
  readonly active_scene_id: string;
  readonly turn_start?: number;
}): KernelLiveCounters {
  const turnStart = params.turn_start ?? 0;
  const candidate = {
    episode_id: params.episode_id,
    turn_start: turnStart,
    current_turn: turnStart,
    turns_elapsed: 0,
    last_checkpoint_turn: turnStart,
    turns_since_checkpoint: 0,
    user_energy_budget: 0,
    energy_by_entity: {},
    mentions_by_entity: {},
    emotion_shift_count: 0,
    scene_change_count: 0,
    rollback_count: 0,
    model_switch_count: 0,
    quick_polish_count: 0,
    active_scene_id: params.active_scene_id,
    crystallized_fact_refs: [],
    pending_working_note_refs: [],
    checkpoint_count: 0,
  };
  const res = validateKernelLiveCounters(candidate);
  if (!res.ok) {
    throw new WorldValidationError(res.issues);
  }
  return deepFreeze(res.value);
}

/**
 * Pure Speed-1 zero-LLM live kernel counter update. Rejects prototype keys,
 * negative deltas, unknown signal kinds, and unknown fields.
 */
export function recordKernelSignal(
  counters: KernelLiveCounters,
  signal: KernelSignalEvent,
): KernelLiveCounters {
  const res = validateKernelLiveCounters(counters);
  if (!res.ok) {
    throw new WorldValidationError(res.issues);
  }
  if (!isPlainObject(signal)) {
    throw new WorldValidationError([
      { path: 'signal', code: 'INVALID_TYPE', message: 'Expected plain KernelSignalEvent object' },
    ]);
  }
  const s = signal as unknown as Record<string, unknown>;
  const kind = s['kind'];
  const next = deepCloneJson(res.value) as unknown as {
    current_turn: number;
    turns_elapsed: number;
    turns_since_checkpoint: number;
    user_energy_budget: number;
    energy_by_entity: Record<string, number>;
    mentions_by_entity: Record<string, number>;
    emotion_shift_count: number;
    scene_change_count: number;
    rollback_count: number;
    model_switch_count: number;
    quick_polish_count: number;
    active_scene_id: string;
    crystallized_fact_refs: string[];
    pending_working_note_refs: string[];
    checkpoint_count: number;
    episode_id: string;
    turn_start: number;
    last_checkpoint_turn: number;
  };

  const issues: WorldValidationIssue[] = [];

  switch (kind) {
    case 'turn_completed': {
      checkAllowedKeys(s, new Set(['kind', 'turn']), 'signal', issues);
      if (hasOwn(s, 'turn')) {
        const turnVal = requireSafeInt(s, 'turn', 'signal', next.current_turn, issues);
        if (turnVal !== null) {
          const delta = Math.max(1, turnVal - next.current_turn);
          next.current_turn = turnVal;
          next.turns_elapsed += delta;
          next.turns_since_checkpoint += delta;
        }
      } else {
        next.current_turn += 1;
        next.turns_elapsed += 1;
        next.turns_since_checkpoint += 1;
      }
      break;
    }
    case 'entity_mention': {
      checkAllowedKeys(s, new Set(['kind', 'entity_id', 'energy_delta', 'count']), 'signal', issues);
      const entityId = requireNonEmptyString(s, 'entity_id', 'signal', issues);
      if (entityId !== null && FORBIDDEN_WORLD_KEYS.has(entityId)) {
        issues.push({ path: 'signal.entity_id', code: 'FORBIDDEN_KEY', message: `Forbidden entity_id "${entityId}"` });
      }
      const count = hasOwn(s, 'count') ? requireSafeInt(s, 'count', 'signal', 1, issues) : 1;
      let energyDelta = 1;
      if (hasOwn(s, 'energy_delta')) {
        const raw = s['energy_delta'];
        if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
          issues.push({
            path: 'signal.energy_delta',
            code: 'OUT_OF_RANGE',
            message: 'energy_delta must be a finite number >= 0',
          });
        } else {
          energyDelta = raw;
        }
      }
      if (issues.length === 0 && entityId !== null) {
        next.mentions_by_entity[entityId] = (next.mentions_by_entity[entityId] ?? 0) + (count ?? 1);
        next.energy_by_entity[entityId] = Number(
          ((next.energy_by_entity[entityId] ?? 0) + energyDelta).toFixed(6),
        );
        next.user_energy_budget = Number((next.user_energy_budget + energyDelta).toFixed(6));
      }
      break;
    }
    case 'emotion_shift': {
      checkAllowedKeys(s, new Set(['kind', 'entity_id', 'energy_delta']), 'signal', issues);
      next.emotion_shift_count += 1;
      if (hasOwn(s, 'entity_id')) {
        const entityId = requireNonEmptyString(s, 'entity_id', 'signal', issues);
        if (entityId !== null && FORBIDDEN_WORLD_KEYS.has(entityId)) {
          issues.push({ path: 'signal.entity_id', code: 'FORBIDDEN_KEY', message: `Forbidden entity_id "${entityId}"` });
        }
        let energyDelta = 0.5;
        if (hasOwn(s, 'energy_delta')) {
          const raw = s['energy_delta'];
          if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
            issues.push({
              path: 'signal.energy_delta',
              code: 'OUT_OF_RANGE',
              message: 'energy_delta must be a finite number >= 0',
            });
          } else {
            energyDelta = raw;
          }
        }
        if (issues.length === 0 && entityId !== null) {
          next.energy_by_entity[entityId] = Number(
            ((next.energy_by_entity[entityId] ?? 0) + energyDelta).toFixed(6),
          );
          next.user_energy_budget = Number((next.user_energy_budget + energyDelta).toFixed(6));
        }
      } else if (hasOwn(s, 'energy_delta')) {
        const raw = s['energy_delta'];
        if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
          issues.push({
            path: 'signal.energy_delta',
            code: 'OUT_OF_RANGE',
            message: 'energy_delta must be a finite number >= 0',
          });
        } else {
          next.user_energy_budget = Number((next.user_energy_budget + raw).toFixed(6));
        }
      }
      break;
    }
    case 'scene_change': {
      checkAllowedKeys(s, new Set(['kind', 'to_scene_id']), 'signal', issues);
      const toScene = requireNonEmptyString(s, 'to_scene_id', 'signal', issues);
      if (toScene !== null) {
        next.scene_change_count += 1;
        next.active_scene_id = toScene;
      }
      break;
    }
    case 'rollback_undo': {
      checkAllowedKeys(s, new Set(['kind', 'count']), 'signal', issues);
      const count = hasOwn(s, 'count') ? requireSafeInt(s, 'count', 'signal', 1, issues) : 1;
      next.rollback_count += count ?? 1;
      break;
    }
    case 'model_switch': {
      checkAllowedKeys(s, new Set(['kind', 'count']), 'signal', issues);
      const count = hasOwn(s, 'count') ? requireSafeInt(s, 'count', 'signal', 1, issues) : 1;
      next.model_switch_count += count ?? 1;
      break;
    }
    case 'quick_polish': {
      checkAllowedKeys(s, new Set(['kind', 'count']), 'signal', issues);
      const count = hasOwn(s, 'count') ? requireSafeInt(s, 'count', 'signal', 1, issues) : 1;
      next.quick_polish_count += count ?? 1;
      break;
    }
    case 'crystallized_fact': {
      checkAllowedKeys(s, new Set(['kind', 'fact_ref']), 'signal', issues);
      const factRef = requireNonEmptyString(s, 'fact_ref', 'signal', issues);
      if (factRef !== null && !next.crystallized_fact_refs.includes(factRef)) {
        next.crystallized_fact_refs.push(factRef);
      }
      break;
    }
    case 'working_note_ref': {
      checkAllowedKeys(s, new Set(['kind', 'note_ref']), 'signal', issues);
      const noteRef = requireNonEmptyString(s, 'note_ref', 'signal', issues);
      if (noteRef !== null && !next.pending_working_note_refs.includes(noteRef)) {
        next.pending_working_note_refs.push(noteRef);
      }
      break;
    }
    default: {
      issues.push({
        path: 'signal.kind',
        code: 'INVALID_ENUM',
        message: 'Unknown KernelSignalEvent kind',
      });
    }
  }

  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }
  return deepFreeze(next);
}

/**
 * Evaluates whether a silent mid-episode micro-checkpoint should fire based on
 * `ac_2`'s `micro_checkpoint_trigger` (`turns` | `energy` | `first_reached` | `off`).
 */
export function evaluateMicroCheckpoint(
  counters: KernelLiveCounters,
  manifest: ZyloRulesetManifest,
): MicroCheckpointDecision {
  const counterRes = validateKernelLiveCounters(counters);
  if (!counterRes.ok) {
    throw new WorldValidationError(counterRes.issues);
  }
  const validManifest = parseRulesetManifest(manifest);
  const trigger = validManifest.micro_checkpoint_trigger;
  const c = counterRes.value;

  if (trigger.mode === 'off') {
    return deepFreeze({
      should_checkpoint: false,
      reason: null,
      trigger_mode: 'off',
      triggers_fired: [],
      turn_interval: trigger.turn_interval,
      energy_threshold: trigger.energy_threshold,
      turns_since_checkpoint: c.turns_since_checkpoint,
      user_energy_budget: c.user_energy_budget,
    });
  }

  const turnsHit =
    trigger.turn_interval !== null && c.turns_since_checkpoint >= trigger.turn_interval;
  const energyHit =
    trigger.energy_threshold !== null && c.user_energy_budget >= trigger.energy_threshold;

  const fired: Array<'turns' | 'energy'> = [];
  if (trigger.mode === 'turns' && turnsHit) fired.push('turns');
  if (trigger.mode === 'energy' && energyHit) fired.push('energy');
  if (trigger.mode === 'first_reached') {
    if (turnsHit) fired.push('turns');
    if (energyHit) fired.push('energy');
  }

  const shouldCheckpoint = fired.length > 0;
  // ac_1 ZyloMicroCheckpointReason maps energy triggers to `phase_shift` and turn intervals to `turn_interval`.
  const reason = !shouldCheckpoint
    ? null
    : fired.includes('turns')
      ? 'turn_interval'
      : 'phase_shift';

  return deepFreeze({
    should_checkpoint: shouldCheckpoint,
    reason,
    trigger_mode: trigger.mode,
    triggers_fired: fired,
    turn_interval: trigger.turn_interval,
    energy_threshold: trigger.energy_threshold,
    turns_since_checkpoint: c.turns_since_checkpoint,
    user_energy_budget: c.user_energy_budget,
  });
}

export interface EmitMicroCheckpointParams {
  readonly counters: KernelLiveCounters;
  readonly manifest: ZyloRulesetManifest;
  readonly session_id: string;
  readonly project_id: string;
  readonly event_id: string;
  readonly checkpoint_id: string;
  readonly sequence: number;
  readonly timestamp: string;
  readonly summary: string;
  readonly working_note_ref?: string;
  readonly pcm_receipt_id?: string;
  readonly world_time?: string | null;
  readonly model_id?: string;
  readonly force_reason?: 'manual_save' | 'model_switch' | 'scene_shift';
}

/**
 * Emits an `ac_1`-validated `micro_checkpoint` event (always `silent: true`
 * for automated triggers) and returns reset live budget counters for the next
 * window.
 */
export function emitMicroCheckpoint(
  params: EmitMicroCheckpointParams,
): EmitMicroCheckpointResult {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain EmitMicroCheckpointParams object' },
    ]);
  }
  const paramIssues: WorldValidationIssue[] = [];
  checkAllowedKeys(
    params as unknown as Record<string, unknown>,
    new Set([
      'counters',
      'manifest',
      'session_id',
      'project_id',
      'event_id',
      'checkpoint_id',
      'sequence',
      'timestamp',
      'summary',
      'working_note_ref',
      'pcm_receipt_id',
      'world_time',
      'model_id',
      'force_reason',
    ]),
    'params',
    paramIssues,
  );
  if (paramIssues.length > 0) {
    throw new WorldValidationError(paramIssues);
  }
  const decision = evaluateMicroCheckpoint(params.counters, params.manifest);
  const reason = params.force_reason ?? decision.reason;
  if (reason === null) {
    throw new WorldValidationError([
      {
        path: 'manifest.micro_checkpoint_trigger',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'Micro-checkpoint trigger did not fire; pass force_reason for manual/model/scene checkpoints',
      },
    ]);
  }
  if (!isValidIsoUtcTimestamp(params.timestamp)) {
    throw new WorldValidationError([
      { path: 'timestamp', code: 'INVALID_TIMESTAMP', message: 'Expected valid ISO 8601 UTC timestamp' },
    ]);
  }

  const c = params.counters;
  const payload: Record<string, unknown> = {
    checkpoint_id: params.checkpoint_id,
    episode_id: c.episode_id,
    turn_start: c.last_checkpoint_turn,
    turn_end: c.current_turn,
    reason,
    summary: params.summary,
    active_scene_id: c.active_scene_id,
    crystallized_fact_refs: [...c.crystallized_fact_refs],
    silent: params.force_reason !== 'manual_save',
  };
  const wnRef = params.working_note_ref ?? c.pending_working_note_refs[0];
  if (wnRef !== undefined) payload['working_note_ref'] = wnRef;
  if (params.pcm_receipt_id !== undefined) payload['pcm_receipt_id'] = params.pcm_receipt_id;

  const source: Record<string, unknown> = { layer: 'kernel' };
  if (params.model_id !== undefined) source['model_id'] = params.model_id;
  if (params.pcm_receipt_id !== undefined) source['receipt_id'] = params.pcm_receipt_id;

  const envelope: Record<string, unknown> = {
    schema_version: ZYLO_EVENT_SCHEMA_VERSION,
    event_id: params.event_id,
    session_id: params.session_id,
    project_id: params.project_id,
    episode_id: c.episode_id,
    sequence: params.sequence,
    turn: c.current_turn,
    timestamp: params.timestamp,
    source,
    type: 'micro_checkpoint',
    payload,
  };
  if (params.world_time !== undefined) envelope['world_time'] = params.world_time;

  const event = parseEvent(envelope) as MicroCheckpointEvent;

  const nextCounters: KernelLiveCounters = deepFreeze({
    ...deepCloneJson(c),
    last_checkpoint_turn: c.current_turn,
    turns_since_checkpoint: 0,
    user_energy_budget: 0,
    checkpoint_count: c.checkpoint_count + 1,
  });

  return {
    event,
    counters: nextCounters,
    decision,
  };
}
