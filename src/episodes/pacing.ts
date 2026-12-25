import type { ZyloGravity, ZyloRulesetManifest } from '../manifest/types.js';
import { parseRulesetManifest } from '../manifest/validate.js';
import {
  WorldValidationError,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  hasOwn,
  isPlainObject,
  optionalNullableNonEmptyString,
  requireEnum,
  requireNonEmptyString,
  requireSafeInt,
  type WorldValidationIssue,
  type WorldValidationResult,
} from '../world/shared.js';
import {
  ZYLO_EXTERNAL_EVENT_PRIORITIES,
  type ExternalEventPriority,
  type KnockReadinessResult,
  type PendingExternalEvent,
  type WorldClockState,
} from './types.js';

const CLOCK_KEYS = new Set([
  'tick',
  'scene_stretch_turns',
  'elapsed_world_minutes',
  'world_time',
  'knock_cooldown_turns',
  'external_events_queued',
]);

const EXTERNAL_EVENT_KEYS = new Set([
  'event_id',
  'base_map_node_id',
  'title',
  'summary',
  'min_stretch_turns',
  'min_world_minutes',
  'priority',
  'tags',
]);

const GRAVITY_PACING_MULTIPLIER: Record<ZyloGravity, number> = {
  freefall: 2.0,
  balanced: 1.0,
  deep_immersive: 0.75,
};

const PRIORITY_RANK: Record<ExternalEventPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function validateExternalEvent(
  input: unknown,
  basePath: string,
  issues: WorldValidationIssue[],
): PendingExternalEvent | null {
  if (!isPlainObject(input)) {
    issues.push({ path: basePath, code: 'INVALID_TYPE', message: 'Expected plain PendingExternalEvent object' });
    return null;
  }
  checkAllowedKeys(input, EXTERNAL_EVENT_KEYS, basePath, issues);
  requireNonEmptyString(input, 'event_id', basePath, issues);
  requireNonEmptyString(input, 'base_map_node_id', basePath, issues);
  requireNonEmptyString(input, 'title', basePath, issues);
  requireNonEmptyString(input, 'summary', basePath, issues);
  requireSafeInt(input, 'min_stretch_turns', basePath, 0, issues);
  requireSafeInt(input, 'min_world_minutes', basePath, 0, issues);
  requireEnum(input, 'priority', ZYLO_EXTERNAL_EVENT_PRIORITIES, basePath, issues);
  if (hasOwn(input, 'tags')) {
    const tags = input['tags'];
    if (!Array.isArray(tags)) {
      issues.push({ path: `${basePath}.tags`, code: 'INVALID_TYPE', message: 'Expected string array' });
    } else {
      for (let i = 0; i < tags.length; i++) {
        if (typeof tags[i] !== 'string' || (tags[i] as string).trim().length === 0) {
          issues.push({
            path: `${basePath}.tags[${i}]`,
            code: 'INVALID_TYPE',
            message: 'Expected non-empty string tag',
          });
        }
      }
    }
  }
  return input as unknown as PendingExternalEvent;
}

export function validateWorldClockState(
  input: unknown,
  basePath = 'clock',
): WorldValidationResult<WorldClockState> {
  const issues: WorldValidationIssue[] = [];
  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: basePath, code: 'INVALID_TYPE', message: 'Expected plain WorldClockState object' }],
    };
  }
  checkAllowedKeys(input, CLOCK_KEYS, basePath, issues);
  requireSafeInt(input, 'tick', basePath, 0, issues);
  requireSafeInt(input, 'scene_stretch_turns', basePath, 0, issues);
  requireSafeInt(input, 'elapsed_world_minutes', basePath, 0, issues);
  if (!hasOwn(input, 'world_time')) {
    issues.push({
      path: `${basePath}.world_time`,
      code: 'MISSING_FIELD',
      message: 'Required field "world_time" is missing (use null if unset)',
    });
  } else {
    optionalNullableNonEmptyString(input, 'world_time', basePath, issues);
  }
  requireSafeInt(input, 'knock_cooldown_turns', basePath, 0, issues);

  if (!hasOwn(input, 'external_events_queued')) {
    issues.push({
      path: `${basePath}.external_events_queued`,
      code: 'MISSING_FIELD',
      message: 'Required field "external_events_queued" is missing',
    });
  } else if (!Array.isArray(input['external_events_queued'])) {
    issues.push({
      path: `${basePath}.external_events_queued`,
      code: 'INVALID_TYPE',
      message: 'Expected external_events_queued array',
    });
  } else {
    const seen = new Set<string>();
    for (let i = 0; i < input['external_events_queued'].length; i++) {
      const ev = validateExternalEvent(
        input['external_events_queued'][i],
        `${basePath}.external_events_queued[${i}]`,
        issues,
      );
      if (ev && typeof ev.event_id === 'string') {
        if (seen.has(ev.event_id)) {
          issues.push({
            path: `${basePath}.external_events_queued[${i}].event_id`,
            code: 'DUPLICATE_VALUE',
            message: `Duplicate queued external event_id "${ev.event_id}"`,
          });
        } else {
          seen.add(ev.event_id);
        }
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: deepCloneJson(input) as unknown as WorldClockState };
}

export function createWorldClockState(
  input?: Partial<WorldClockState>,
): WorldClockState {
  if (input !== undefined && !isPlainObject(input)) {
    throw new WorldValidationError([
      { path: 'clock', code: 'INVALID_TYPE', message: 'Expected plain object for initial WorldClockState' },
    ]);
  }
  const base: Record<string, unknown> = {
    tick: 0,
    scene_stretch_turns: 0,
    elapsed_world_minutes: 0,
    world_time: null,
    knock_cooldown_turns: 0,
    external_events_queued: [],
  };
  if (input !== undefined) {
    const keyIssues: WorldValidationIssue[] = [];
    checkAllowedKeys(input as unknown as Record<string, unknown>, CLOCK_KEYS, 'clock', keyIssues);
    if (keyIssues.length > 0) {
      throw new WorldValidationError(keyIssues);
    }
    for (const key of Object.keys(input)) {
      base[key] = (input as unknown as Record<string, unknown>)[key];
    }
  }
  const res = validateWorldClockState(base);
  if (!res.ok) {
    throw new WorldValidationError(res.issues);
  }
  return deepFreeze(res.value);
}

export interface EvaluateWorldClockKnockParams {
  readonly clock: WorldClockState;
  readonly manifest: ZyloRulesetManifest;
  readonly turns_delta?: number;
  readonly world_minutes_delta?: number;
  readonly manual_advance?: boolean;
  readonly new_world_time?: string | null;
}

/**
 * Deterministic hybrid World Clock & Scene Stretch knock-on-the-door evaluator.
 *
 * Governed by `ac_2`'s `world_clock_mode` (`off` | `manual` | `hybrid_auto`) and
 * `gravity` dial (`freefall` slows knocks 2x, `balanced` 1x, `deep_immersive` 0.75x).
 * Always returns `force_scene_cut: false` ("facts, not orders").
 */
export function evaluateWorldClockKnock(
  params: EvaluateWorldClockKnockParams,
): KnockReadinessResult {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain object' },
    ]);
  }
  const manifest = parseRulesetManifest(params.manifest);
  const clockRes = validateWorldClockState(params.clock);
  if (!clockRes.ok) {
    throw new WorldValidationError(clockRes.issues);
  }
  const clock = clockRes.value;

  const issues: WorldValidationIssue[] = [];
  const pObj = params as unknown as Record<string, unknown>;
  checkAllowedKeys(
    pObj,
    new Set([
      'clock',
      'manifest',
      'turns_delta',
      'world_minutes_delta',
      'manual_advance',
      'new_world_time',
    ]),
    'params',
    issues,
  );
  const turnsDelta = hasOwn(pObj, 'turns_delta')
    ? requireSafeInt(pObj, 'turns_delta', 'params', 0, issues)
    : 0;
  const minutesDelta = hasOwn(pObj, 'world_minutes_delta')
    ? requireSafeInt(pObj, 'world_minutes_delta', 'params', 0, issues)
    : 0;
  if (hasOwn(pObj, 'manual_advance') && typeof pObj['manual_advance'] !== 'boolean') {
    issues.push({ path: 'params.manual_advance', code: 'INVALID_TYPE', message: 'Expected boolean' });
  }
  optionalNullableNonEmptyString(pObj, 'new_world_time', 'params', issues);
  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }

  const mode = manifest.world_clock_mode;
  const gravity = manifest.gravity;
  const td = turnsDelta ?? 0;
  const md = minutesDelta ?? 0;
  const manualAdvance = params.manual_advance === true;

  if (mode === 'off') {
    return deepFreeze({
      clock_mode: mode,
      gravity,
      force_scene_cut: false,
      world_clock_advanced: false,
      ready_events: [],
      waiting_events: [...clock.external_events_queued],
      next_clock_state: clock,
      rationale: 'world_clock_mode is "off": clock paused and external knock events held back.',
    });
  }

  const shouldAdvance = mode === 'hybrid_auto' ? td > 0 || md > 0 || manualAdvance : manualAdvance;
  const nextTick = shouldAdvance ? clock.tick + 1 : clock.tick;
  const nextStretch = clock.scene_stretch_turns + td;
  const nextMinutes = shouldAdvance ? clock.elapsed_world_minutes + md : clock.elapsed_world_minutes;
  const nextCooldown = Math.max(0, clock.knock_cooldown_turns - td);
  const nextWorldTime = shouldAdvance && hasOwn(pObj, 'new_world_time')
    ? (params.new_world_time ?? null)
    : clock.world_time;

  const multiplier = GRAVITY_PACING_MULTIPLIER[gravity];
  const ready: PendingExternalEvent[] = [];
  const waiting: PendingExternalEvent[] = [];

  for (const event of clock.external_events_queued) {
    const reqStretch = Math.ceil(event.min_stretch_turns * multiplier);
    const reqMinutes = Math.ceil(event.min_world_minutes * multiplier);
    const stretchedEnough = nextStretch >= reqStretch;
    const timedEnough = nextMinutes >= reqMinutes;
    const cooling = nextCooldown > 0 && event.priority !== 'high';

    if (mode === 'manual' && !manualAdvance) {
      waiting.push(event);
    } else if (!cooling && (stretchedEnough && timedEnough)) {
      ready.push(event);
    } else {
      waiting.push(event);
    }
  }

  ready.sort((a, b) => {
    const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (pr !== 0) return pr;
    return a.event_id < b.event_id ? -1 : a.event_id > b.event_id ? 1 : 0;
  });

  const nextClockState: WorldClockState = {
    tick: nextTick,
    scene_stretch_turns: nextStretch,
    elapsed_world_minutes: nextMinutes,
    world_time: nextWorldTime,
    knock_cooldown_turns: nextCooldown,
    external_events_queued: [...clock.external_events_queued],
  };

  return deepFreeze({
    clock_mode: mode,
    gravity,
    force_scene_cut: false,
    world_clock_advanced: shouldAdvance,
    ready_events: ready,
    waiting_events: waiting,
    next_clock_state: nextClockState,
    rationale:
      mode === 'manual' && !manualAdvance
        ? 'world_clock_mode is "manual": waiting for explicit manual_advance before advancing clock or emitting knocks.'
        : `Evaluated ${clock.external_events_queued.length} queued event(s) under ${mode}/${gravity} (multiplier=${multiplier}, stretch=${nextStretch}, elapsed_min=${nextMinutes}) -> ${ready.length} ready, ${waiting.length} waiting.`,
  });
}
