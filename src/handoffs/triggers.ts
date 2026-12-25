import {
  ZYLO_EVENT_SCHEMA_VERSION,
  type MicroCheckpointEvent,
  type ZyloEpistemicStatus,
} from '../events/types.js';
import { parseEvent, validateEvent } from '../events/validate.js';
import type { ZyloRulesetManifest } from '../manifest/types.js';
import { parseRulesetManifest } from '../manifest/validate.js';
import type { PcmStore } from '../pcm/types.js';
import {
  WorldValidationError,
  checkAllowedKeys,
  deepFreeze,
  hasOwn,
  isPlainObject,
  isValidIsoUtcTimestamp,
  type WorldValidationIssue,
} from '../world/shared.js';
import type { OverlayCategory } from '../world/types.js';
import { projectHandoffNoteForProvider } from './projection.js';
import { buildHandoffMemoryTags, createHandoffWorkingNote } from './ttl.js';
import type {
  DualProjectionPayload,
  ExecuteHandoffTriggerResult,
  HandoffTriggerDecision,
  HandoffTriggerInput,
  HandoffTriggerReason,
  ProviderTier,
  StoredHandoffWorkingNote,
} from './types.js';

const DEFAULT_VIBE_INTENSITY_THRESHOLD = 0.75;
const MAJOR_SCENE_TRANSITIONS = new Set(['location_move', 'time_skip']);

const TRIGGER_INPUT_KEYS = new Set([
  'model_switch',
  'scene_change',
  'emotion_shift',
  'manual',
  'vibe_intensity_threshold',
]);

const MODEL_SWITCH_KEYS = new Set(['from_model_id', 'to_model_id']);

const EXECUTE_PARAMS_KEYS = new Set([
  'pcmStore',
  'manifest',
  'trigger',
  'handoff_id',
  'project_id',
  'task_id',
  'episode_id',
  'current_turn',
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
  'target_provider_tier',
  'timestamp',
  'checkpoint',
]);

const CHECKPOINT_PARAMS_KEYS = new Set([
  'session_id',
  'event_id',
  'checkpoint_id',
  'sequence',
  'turn_start',
  'summary',
  'crystallized_fact_refs',
  'world_time',
  'model_id',
]);

/**
 * Deterministic automatic handoff trigger evaluator.
 *
 * Fires on:
 * - `model_switch`: when `from_model_id !== to_model_id`
 * - `scene_shift`: when `scene_change.payload.triggers_handoff === true` OR
 *   moving to a different scene via `location_move` / `time_skip`
 * - `vibe_shift`: when `emotion_shift` changes emotion with
 *   `intensity >= vibe_intensity_threshold` (default `0.75`)
 * - `manual`: when `manual === true`
 */
export function evaluateHandoffTrigger(input: HandoffTriggerInput): HandoffTriggerDecision {
  if (!isPlainObject(input)) {
    throw new WorldValidationError([
      { path: 'trigger', code: 'INVALID_TYPE', message: 'Expected plain HandoffTriggerInput object' },
    ]);
  }
  const issues: WorldValidationIssue[] = [];
  const obj = input as unknown as Record<string, unknown>;
  checkAllowedKeys(obj, TRIGGER_INPUT_KEYS, 'trigger', issues);

  let threshold = DEFAULT_VIBE_INTENSITY_THRESHOLD;
  if (hasOwn(obj, 'vibe_intensity_threshold')) {
    const raw = obj['vibe_intensity_threshold'];
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 1) {
      issues.push({
        path: 'trigger.vibe_intensity_threshold',
        code: 'OUT_OF_RANGE',
        message: 'vibe_intensity_threshold must be a finite number in [0, 1]',
      });
    } else {
      threshold = raw;
    }
  }

  if (hasOwn(obj, 'manual') && typeof obj['manual'] !== 'boolean') {
    issues.push({ path: 'trigger.manual', code: 'INVALID_TYPE', message: 'Expected boolean' });
  }

  const reasons: HandoffTriggerReason[] = [];
  const rationaleParts: string[] = [];

  if (hasOwn(obj, 'model_switch') && obj['model_switch'] !== undefined) {
    const ms = obj['model_switch'];
    if (!isPlainObject(ms)) {
      issues.push({ path: 'trigger.model_switch', code: 'INVALID_TYPE', message: 'Expected plain object' });
    } else {
      checkAllowedKeys(ms, MODEL_SWITCH_KEYS, 'trigger.model_switch', issues);
      const fromId = ms['from_model_id'];
      const toId = ms['to_model_id'];
      if (typeof fromId !== 'string' || fromId.trim().length === 0) {
        issues.push({ path: 'trigger.model_switch.from_model_id', code: 'EMPTY_STRING', message: 'Expected non-empty string' });
      }
      if (typeof toId !== 'string' || toId.trim().length === 0) {
        issues.push({ path: 'trigger.model_switch.to_model_id', code: 'EMPTY_STRING', message: 'Expected non-empty string' });
      }
      if (typeof fromId === 'string' && typeof toId === 'string' && fromId !== toId) {
        reasons.push('model_switch');
        rationaleParts.push(`Model switched from "${fromId}" to "${toId}".`);
      }
    }
  }

  if (hasOwn(obj, 'scene_change') && obj['scene_change'] !== undefined) {
    const res = validateEvent(obj['scene_change']);
    if (!res.ok) {
      issues.push({
        path: 'trigger.scene_change',
        code: 'CROSS_FIELD_INVARIANT',
        message: `scene_change event failed ac_1 validateEvent: ${res.issues[0]?.message ?? 'invalid'}`,
      });
    } else if (res.value.type !== 'scene_change') {
      issues.push({
        path: 'trigger.scene_change.type',
        code: 'INVALID_ENUM',
        message: 'Expected ac_1 event type "scene_change"',
      });
    } else {
      const p = res.value.payload;
      const moved = p.from_scene_id !== null && p.from_scene_id !== p.to_scene_id;
      if (p.triggers_handoff === true || (moved && MAJOR_SCENE_TRANSITIONS.has(p.transition))) {
        reasons.push('scene_shift');
        rationaleParts.push(
          p.triggers_handoff === true
            ? `scene_change explicitly flagged triggers_handoff=true ("${p.to_scene_id}").`
            : `Major scene shift (${p.transition}) from "${p.from_scene_id}" to "${p.to_scene_id}".`,
        );
      }
    }
  }

  if (hasOwn(obj, 'emotion_shift') && obj['emotion_shift'] !== undefined) {
    const res = validateEvent(obj['emotion_shift']);
    if (!res.ok) {
      issues.push({
        path: 'trigger.emotion_shift',
        code: 'CROSS_FIELD_INVARIANT',
        message: `emotion_shift event failed ac_1 validateEvent: ${res.issues[0]?.message ?? 'invalid'}`,
      });
    } else if (res.value.type !== 'emotion_shift') {
      issues.push({
        path: 'trigger.emotion_shift.type',
        code: 'INVALID_ENUM',
        message: 'Expected ac_1 event type "emotion_shift"',
      });
    } else {
      const p = res.value.payload;
      if (p.from_emotion !== p.to_emotion && p.intensity >= threshold) {
        reasons.push('vibe_shift');
        rationaleParts.push(
          `Major vibe shift (${p.from_emotion ?? 'none'} -> ${p.to_emotion}, intensity=${p.intensity} >= ${threshold}).`,
        );
      }
    }
  }

  if (input.manual === true) {
    reasons.push('manual');
    rationaleParts.push('Explicit manual handoff requested.');
  }

  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }

  const primary = reasons[0] ?? null;
  const checkpointReason =
    primary === 'model_switch'
      ? 'model_switch'
      : primary === 'scene_shift'
        ? 'scene_shift'
        : primary === 'vibe_shift'
          ? 'phase_shift'
          : primary === 'manual'
            ? 'manual_save'
            : null;

  return deepFreeze({
    should_handoff: primary !== null,
    reasons,
    primary_reason: primary,
    should_emit_checkpoint: primary !== null,
    checkpoint_reason: checkpointReason,
    rationale:
      rationaleParts.length > 0
        ? rationaleParts.join(' ')
        : 'No handoff trigger threshold crossed.',
  });
}

export interface ExecuteHandoffCheckpointParams {
  readonly session_id: string;
  readonly event_id: string;
  readonly checkpoint_id: string;
  readonly sequence: number;
  readonly turn_start: number;
  readonly summary: string;
  readonly crystallized_fact_refs?: readonly string[];
  readonly world_time?: string | null;
  readonly model_id?: string;
}

export interface ExecuteHandoffTriggerParams {
  readonly pcmStore: PcmStore;
  readonly manifest: ZyloRulesetManifest;
  readonly trigger: HandoffTriggerInput;
  readonly handoff_id: string;
  readonly project_id: string;
  readonly task_id?: string | null;
  readonly episode_id: string;
  readonly current_turn: number;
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
  readonly target_provider_tier?: ProviderTier;
  readonly timestamp: string;
  readonly checkpoint?: ExecuteHandoffCheckpointParams;
}

/**
 * Evaluates automatic handoff triggers and—only when fired—persists a
 * validated `zylo_handoff_v1` `working_note` memory to `PcmStore`, returns the
 * target-provider-filtered projection (defaulting safely to `'standard'`), and
 * optionally emits an `ac_1`-validated `micro_checkpoint` event.
 */
export async function executeHandoffTrigger(
  params: ExecuteHandoffTriggerParams,
): Promise<ExecuteHandoffTriggerResult> {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain ExecuteHandoffTriggerParams object' },
    ]);
  }
  const pIssues: WorldValidationIssue[] = [];
  checkAllowedKeys(params as unknown as Record<string, unknown>, EXECUTE_PARAMS_KEYS, 'params', pIssues);
  if (pIssues.length > 0) throw new WorldValidationError(pIssues);

  const manifest = parseRulesetManifest(params.manifest);
  const decision = evaluateHandoffTrigger(params.trigger);

  if (!decision.should_handoff || decision.primary_reason === null) {
    return { decision };
  }

  if (!isValidIsoUtcTimestamp(params.timestamp)) {
    throw new WorldValidationError([
      { path: 'timestamp', code: 'INVALID_TIMESTAMP', message: 'Expected valid ISO 8601 UTC timestamp' },
    ]);
  }

  const sourceEventId =
    params.trigger.scene_change?.event_id ??
    params.trigger.emotion_shift?.event_id ??
    null;

  const note = createHandoffWorkingNote(
    {
      handoff_id: params.handoff_id,
      project_id: params.project_id,
      task_id: params.task_id ?? null,
      episode_id: params.episode_id,
      reason: decision.primary_reason,
      created_turn: params.current_turn,
      active_scene_id: params.active_scene_id,
      active_mood: params.active_mood,
      subtext_summary: params.subtext_summary,
      created_at: params.timestamp,
      from_model_id: params.trigger.model_switch?.from_model_id ?? null,
      to_model_id: params.trigger.model_switch?.to_model_id ?? null,
      source_event_id: sourceEventId,
      ...(params.ttl_turns_override !== undefined ? { ttl_turns_override: params.ttl_turns_override } : {}),
      ...(params.dual_projection !== undefined ? { dual_projection: params.dual_projection } : {}),
      ...(params.canonical_key !== undefined ? { canonical_key: params.canonical_key } : {}),
      ...(params.target_path !== undefined ? { target_path: params.target_path } : {}),
      ...(params.category !== undefined ? { category: params.category } : {}),
      ...(params.epistemic_status !== undefined ? { epistemic_status: params.epistemic_status } : {}),
      ...(params.repeat_count !== undefined ? { repeat_count: params.repeat_count } : {}),
    },
    manifest,
  );

  // Dry-run validate the ac_1 micro_checkpoint envelope BEFORE writing to PCM so invalid calls leave zero orphan side effects.
  if (params.checkpoint !== undefined) {
    if (!isPlainObject(params.checkpoint)) {
      throw new WorldValidationError([
        { path: 'checkpoint', code: 'INVALID_TYPE', message: 'Expected plain checkpoint object' },
      ]);
    }
    const ckIssues: WorldValidationIssue[] = [];
    checkAllowedKeys(
      params.checkpoint as unknown as Record<string, unknown>,
      CHECKPOINT_PARAMS_KEYS,
      'checkpoint',
      ckIssues,
    );
    if (ckIssues.length > 0) throw new WorldValidationError(ckIssues);
    if (decision.checkpoint_reason !== null) {
      const ck = params.checkpoint;
      const drySource: Record<string, unknown> = {
        layer: 'kernel',
        receipt_id: 'dry_run_receipt',
      };
      const modelId = ck.model_id ?? params.trigger.model_switch?.to_model_id;
      if (modelId !== undefined) drySource['model_id'] = modelId;
      const dryEnvelope: Record<string, unknown> = {
        schema_version: ZYLO_EVENT_SCHEMA_VERSION,
        event_id: ck.event_id,
        session_id: ck.session_id,
        project_id: note.project_id,
        episode_id: note.episode_id,
        sequence: ck.sequence,
        turn: params.current_turn,
        timestamp: params.timestamp,
        source: drySource,
        type: 'micro_checkpoint',
        payload: {
          checkpoint_id: ck.checkpoint_id,
          episode_id: note.episode_id,
          turn_start: ck.turn_start,
          turn_end: params.current_turn,
          reason: decision.checkpoint_reason,
          summary: ck.summary,
          active_scene_id: note.active_scene_id,
          crystallized_fact_refs: [...(ck.crystallized_fact_refs ?? [])],
          working_note_ref: 'dry_run_working_note',
          pcm_receipt_id: 'dry_run_receipt',
          silent: !decision.reasons.includes('manual'),
        },
      };
      if (ck.world_time !== undefined) dryEnvelope['world_time'] = ck.world_time;
      parseEvent(dryEnvelope);
    }
  }

  const memRes = await params.pcmStore.createMemory({
    content: JSON.stringify(note),
    type: 'working_note',
    scope: note.task_id ? 'task' : 'project',
    project_id: note.project_id,
    ...(note.task_id ? { task_id: note.task_id } : {}),
    tags: buildHandoffMemoryTags(note),
    source_type: 'handoff_trigger',
    source_ref: sourceEventId ?? note.handoff_id,
    privacy_classification: note.dual_projection?.sensitive ? 'confidential' : 'internal',
    idempotency_key: `zylo:handoff:${note.project_id}:${note.handoff_id}`,
    change_summary: `Auto-handoff working_note ${note.handoff_id} (${note.reason}, ttl=${note.ttl_turns} turns)`,
  });

  const stored: StoredHandoffWorkingNote = deepFreeze({
    memory_id: memRes.entity.id,
    version: memRes.entity.version,
    status: memRes.entity.status,
    note,
  });

  // Fail-safe default tier is 'standard' so sensitive full_detail never leaks unless caller asks for 'permissive'.
  const targetTier: ProviderTier = params.target_provider_tier ?? 'standard';
  const projectedNote = projectHandoffNoteForProvider(note, targetTier);

  let microCheckpointEvent: MicroCheckpointEvent | undefined;
  if (params.checkpoint !== undefined && decision.checkpoint_reason !== null) {
    const ck = params.checkpoint;
    const source: Record<string, unknown> = {
      layer: 'kernel',
      receipt_id: memRes.receipt.id,
    };
    const modelId = ck.model_id ?? params.trigger.model_switch?.to_model_id;
    if (modelId !== undefined) source['model_id'] = modelId;

    const envelope: Record<string, unknown> = {
      schema_version: ZYLO_EVENT_SCHEMA_VERSION,
      event_id: ck.event_id,
      session_id: ck.session_id,
      project_id: note.project_id,
      episode_id: note.episode_id,
      sequence: ck.sequence,
      turn: params.current_turn,
      timestamp: params.timestamp,
      source,
      type: 'micro_checkpoint',
      payload: {
        checkpoint_id: ck.checkpoint_id,
        episode_id: note.episode_id,
        turn_start: ck.turn_start,
        turn_end: params.current_turn,
        reason: decision.checkpoint_reason,
        summary: ck.summary,
        active_scene_id: note.active_scene_id,
        crystallized_fact_refs: [...(ck.crystallized_fact_refs ?? [])],
        working_note_ref: memRes.entity.id,
        pcm_receipt_id: memRes.receipt.id,
        silent: !decision.reasons.includes('manual'),
      },
    };
    if (ck.world_time !== undefined) envelope['world_time'] = ck.world_time;

    microCheckpointEvent = parseEvent(envelope) as MicroCheckpointEvent;
  }

  return {
    decision,
    stored,
    projected_note: projectedNote,
    ...(microCheckpointEvent !== undefined ? { micro_checkpoint_event: microCheckpointEvent } : {}),
    receipt: memRes.receipt,
  };
}
