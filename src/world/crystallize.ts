import {
  ZYLO_EPISTEMIC_STATUSES,
  ZYLO_WORLD_DELTA_OPERATIONS,
  type JsonValue,
} from '../events/types.js';
import type { ZyloCrystallizationPolicy, ZyloRulesetManifest } from '../manifest/types.js';
import { parseRulesetManifest } from '../manifest/validate.js';
import type { PcmStore } from '../pcm/types.js';
import { assertBaseMapImmutable, findBaseMapPathConflict } from './base-map.js';
import { mergeEffectiveWorldState } from './merge.js';
import {
  commitOverlayEntry,
  getActiveCrystallizationByKey,
  validateCurrentReport,
} from './overlay.js';
import {
  WorldValidationError,
  canonicalizeKey,
  checkAllowedKeys,
  deepCloneJson,
  hasOwn,
  isPlainObject,
  isValidIsoUtcTimestamp,
  optionalNonEmptyString,
  optionalNullableNonEmptyString,
  requireEnum,
  requireNonEmptyString,
  requireSafeInt,
  requireUnitNumber,
  validateJsonValue,
  validateTargetPath,
  type WorldValidationIssue,
} from './shared.js';
import {
  ZYLO_OVERLAY_CATEGORIES,
  type BaseMap,
  type CrystallizationCandidate,
  type CrystallizationEvaluation,
  type CrystallizationResult,
  type CrystallizationThresholds,
  type CurrentReport,
  type CurrentReportEntry,
  type OverlayCategory,
} from './types.js';

const DEFAULT_RELEVANCE_THRESHOLD = 0.6;
const DEFAULT_USER_ENERGY_THRESHOLD = 0.7;
const DEFAULT_MENTION_THRESHOLD = 2;

const CANDIDATE_KEYS = new Set([
  'candidate_id',
  'canonical_key',
  'category',
  'link',
  'target_path',
  'operation',
  'previous_value',
  'new_value',
  'epistemic_status',
  'relevance_reason',
  'relevance_score',
  'user_energy_score',
  'mention_count',
  'session_id',
  'episode_id',
  'sequence',
  'turn',
  'timestamp',
  'world_time',
  'model_id',
  'supersedes_entry_id',
]);

const BASE_NODE_LINK_KEYS = new Set(['kind', 'node_id']);
const WORLD_GAP_LINK_KEYS = new Set(['kind', 'gap_key']);

const POLICY_CATEGORY_ALLOWLIST: Record<
  Exclude<ZyloCrystallizationPolicy, 'off'>,
  ReadonlySet<OverlayCategory>
> = {
  structural_only: new Set(['structural']),
  personal_and_props: new Set(['structural', 'personal', 'prop']),
  strict: new Set(['structural', 'personal', 'prop', 'flavor']),
};

function validateThresholds(
  thresholds: CrystallizationThresholds | undefined,
  manifest: ZyloRulesetManifest,
): {
  relevanceThreshold: number;
  userEnergyThreshold: number;
  mentionThreshold: number;
  workingNoteTtlTurns: number;
} {
  if (thresholds === undefined) {
    return {
      relevanceThreshold: DEFAULT_RELEVANCE_THRESHOLD,
      userEnergyThreshold: DEFAULT_USER_ENERGY_THRESHOLD,
      mentionThreshold: DEFAULT_MENTION_THRESHOLD,
      workingNoteTtlTurns: manifest.handoff_note_ttl_turns,
    };
  }
  if (!isPlainObject(thresholds)) {
    throw new WorldValidationError([
      { path: 'thresholds', code: 'INVALID_TYPE', message: 'Expected plain thresholds object' },
    ]);
  }
  const issues: WorldValidationIssue[] = [];
  checkAllowedKeys(
    thresholds,
    new Set([
      'relevance_threshold',
      'user_energy_threshold',
      'mention_threshold',
      'working_note_ttl_turns',
    ]),
    'thresholds',
    issues,
  );
  const relevanceThreshold = hasOwn(thresholds, 'relevance_threshold')
    ? requireUnitNumber(thresholds, 'relevance_threshold', 'thresholds', issues)
    : DEFAULT_RELEVANCE_THRESHOLD;
  const userEnergyThreshold = hasOwn(thresholds, 'user_energy_threshold')
    ? requireUnitNumber(thresholds, 'user_energy_threshold', 'thresholds', issues)
    : DEFAULT_USER_ENERGY_THRESHOLD;
  const mentionThreshold = hasOwn(thresholds, 'mention_threshold')
    ? requireSafeInt(thresholds, 'mention_threshold', 'thresholds', 1, issues)
    : DEFAULT_MENTION_THRESHOLD;
  const workingNoteTtlTurns = hasOwn(thresholds, 'working_note_ttl_turns')
    ? requireSafeInt(thresholds, 'working_note_ttl_turns', 'thresholds', 1, issues)
    : manifest.handoff_note_ttl_turns;

  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }
  return {
    relevanceThreshold: relevanceThreshold ?? DEFAULT_RELEVANCE_THRESHOLD,
    userEnergyThreshold: userEnergyThreshold ?? DEFAULT_USER_ENERGY_THRESHOLD,
    mentionThreshold: mentionThreshold ?? DEFAULT_MENTION_THRESHOLD,
    workingNoteTtlTurns: workingNoteTtlTurns ?? manifest.handoff_note_ttl_turns,
  };
}

function validateCandidate(input: unknown): CrystallizationCandidate {
  const issues: WorldValidationIssue[] = [];
  if (!isPlainObject(input)) {
    throw new WorldValidationError([
      { path: 'candidate', code: 'INVALID_TYPE', message: 'Expected plain candidate object' },
    ]);
  }

  checkAllowedKeys(input, CANDIDATE_KEYS, 'candidate', issues);
  requireNonEmptyString(input, 'candidate_id', 'candidate', issues);
  optionalNonEmptyString(input, 'canonical_key', 'candidate', issues);
  requireEnum(input, 'category', ZYLO_OVERLAY_CATEGORIES, 'candidate', issues);

  if (!hasOwn(input, 'link')) {
    issues.push({ path: 'candidate.link', code: 'MISSING_FIELD', message: 'Required field "link" is missing' });
  } else if (!isPlainObject(input['link'])) {
    issues.push({ path: 'candidate.link', code: 'INVALID_TYPE', message: 'Expected plain link object' });
  } else {
    const linkKind = requireEnum(
      input['link'],
      'kind',
      ['base_map_node', 'world_gap'] as const,
      'candidate.link',
      issues,
    );
    if (linkKind === 'base_map_node') {
      checkAllowedKeys(input['link'], BASE_NODE_LINK_KEYS, 'candidate.link', issues);
      requireNonEmptyString(input['link'], 'node_id', 'candidate.link', issues);
    } else if (linkKind === 'world_gap') {
      checkAllowedKeys(input['link'], WORLD_GAP_LINK_KEYS, 'candidate.link', issues);
      requireNonEmptyString(input['link'], 'gap_key', 'candidate.link', issues);
    }
  }

  if (!hasOwn(input, 'target_path')) {
    issues.push({
      path: 'candidate.target_path',
      code: 'MISSING_FIELD',
      message: 'Required field "target_path" is missing',
    });
  } else {
    validateTargetPath(input['target_path'], 'candidate.target_path', issues);
  }

  const operation = requireEnum(input, 'operation', ZYLO_WORLD_DELTA_OPERATIONS, 'candidate', issues);
  if (hasOwn(input, 'previous_value')) {
    validateJsonValue(input['previous_value'], 'candidate.previous_value', issues);
    if (
      operation === 'increment' &&
      input['previous_value'] !== null &&
      (typeof input['previous_value'] !== 'number' || !Number.isFinite(input['previous_value']))
    ) {
      issues.push({
        path: 'candidate.previous_value',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'increment operation requires finite numeric or null previous_value',
      });
    }
  }
  if (!hasOwn(input, 'new_value')) {
    issues.push({
      path: 'candidate.new_value',
      code: 'MISSING_FIELD',
      message: 'Required field "new_value" is missing',
    });
  } else {
    validateJsonValue(input['new_value'], 'candidate.new_value', issues);
    if (operation === 'increment' && (typeof input['new_value'] !== 'number' || !Number.isFinite(input['new_value']))) {
      issues.push({
        path: 'candidate.new_value',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'increment operation requires finite numeric new_value',
      });
    }
  }

  requireEnum(input, 'epistemic_status', ZYLO_EPISTEMIC_STATUSES, 'candidate', issues);
  requireNonEmptyString(input, 'relevance_reason', 'candidate', issues);
  requireUnitNumber(input, 'relevance_score', 'candidate', issues);
  requireUnitNumber(input, 'user_energy_score', 'candidate', issues);
  requireSafeInt(input, 'mention_count', 'candidate', 0, issues);
  requireNonEmptyString(input, 'session_id', 'candidate', issues);
  requireNonEmptyString(input, 'episode_id', 'candidate', issues);
  requireSafeInt(input, 'sequence', 'candidate', 0, issues);
  requireSafeInt(input, 'turn', 'candidate', 0, issues);

  const timestamp = requireNonEmptyString(input, 'timestamp', 'candidate', issues);
  if (timestamp !== null && !isValidIsoUtcTimestamp(timestamp)) {
    issues.push({
      path: 'candidate.timestamp',
      code: 'INVALID_TIMESTAMP',
      message: 'Expected valid ISO 8601 UTC timestamp',
    });
  }

  optionalNullableNonEmptyString(input, 'world_time', 'candidate', issues);
  optionalNonEmptyString(input, 'model_id', 'candidate', issues);
  optionalNullableNonEmptyString(input, 'supersedes_entry_id', 'candidate', issues);

  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }
  return deepCloneJson(input) as unknown as CrystallizationCandidate;
}

export interface EvaluateCrystallizationParams {
  readonly candidate: CrystallizationCandidate;
  readonly manifest: ZyloRulesetManifest;
  readonly baseMap: BaseMap;
  readonly currentReport: CurrentReport;
  readonly thresholds?: CrystallizationThresholds;
}

/**
 * Pure deterministic Just-in-Time Crystallization Gate wired to `ac_2`
 * manifest.crystallization settings:
 * - Rejects attempts to crystallize directly over immutable Base Map canon.
 * - Deduplicates by normalized `canonical_key`.
 * - Respects `policy` (`off` | `personal_and_props` | `structural_only` | `strict`),
 *   `require_relevance_filter`, and `use_user_energy_signal`.
 * - Routes borderline details to short-lived `working_note` and throwaway
 *   one-offs to `discard`.
 */
export function evaluateCrystallization(
  params: EvaluateCrystallizationParams,
): CrystallizationEvaluation {
  assertBaseMapImmutable(params.baseMap);
  const manifest = parseRulesetManifest(params.manifest);
  const reportRes = validateCurrentReport(params.currentReport);
  if (!reportRes.ok) {
    throw new WorldValidationError(reportRes.issues);
  }
  if (
    params.currentReport.project_id !== params.baseMap.project_id ||
    params.currentReport.base_map_id !== params.baseMap.base_map_id ||
    params.currentReport.base_map_version !== params.baseMap.version
  ) {
    throw new WorldValidationError([
      {
        path: 'currentReport',
        code: 'SCOPE_MISMATCH',
        message: 'CurrentReport does not match BaseMap project/id/version',
      },
    ]);
  }

  const candidate = validateCandidate(params.candidate);
  const cfg = validateThresholds(params.thresholds, manifest);
  const canonicalKey = canonicalizeKey(candidate.canonical_key ?? candidate.target_path);

  if (candidate.link.kind === 'base_map_node') {
    throw new WorldValidationError([
      {
        path: 'candidate.link.kind',
        code: 'BASE_MAP_IMMUTABLE',
        message: 'Cannot crystallize over a base_map_node; emit an override or ripple entry instead',
      },
    ]);
  }

  const conflict = findBaseMapPathConflict(params.baseMap, candidate.target_path);
  if (conflict) {
    throw new WorldValidationError([
      {
        path: 'candidate.target_path',
        code: conflict.code,
        message: conflict.message,
      },
    ]);
  }

  const { policy, use_user_energy_signal, require_relevance_filter } = manifest.crystallization;
  if (policy === 'off') {
    return {
      disposition: 'discard',
      reason: 'Manifest crystallization policy is "off".',
      canonical_key: canonicalKey,
    };
  }

  const existing = getActiveCrystallizationByKey(params.currentReport.entries, canonicalKey);
  const supersedesId =
    candidate.supersedes_entry_id !== undefined && candidate.supersedes_entry_id !== null
      ? candidate.supersedes_entry_id
      : null;

  if (supersedesId !== null) {
    if (!existing || existing.entry_id !== supersedesId) {
      throw new WorldValidationError([
        {
          path: 'candidate.supersedes_entry_id',
          code: 'CROSS_FIELD_INVARIANT',
          message: existing
            ? `supersedes_entry_id "${supersedesId}" does not match active crystallization "${existing.entry_id}" for "${canonicalKey}"`
            : `No active crystallization exists for "${canonicalKey}" to supersede`,
        },
      ]);
    }
    if (candidate.target_path !== existing.target_path) {
      throw new WorldValidationError([
        {
          path: 'candidate.target_path',
          code: 'CROSS_FIELD_INVARIANT',
          message: `Superseded crystallization target_path "${candidate.target_path}" must match "${existing.target_path}"`,
        },
      ]);
    }
  } else if (existing) {
    return {
      disposition: 'duplicate_skipped',
      reason: `Canonical key "${canonicalKey}" is already crystallized in Current Report.`,
      canonical_key: canonicalKey,
      existing_entry_id: existing.entry_id,
    };
  }

  const policyMatches = POLICY_CATEGORY_ALLOWLIST[policy].has(candidate.category);
  const relevancePass =
    !require_relevance_filter || candidate.relevance_score >= cfg.relevanceThreshold;
  const energyPass =
    use_user_energy_signal &&
    (candidate.user_energy_score >= cfg.userEnergyThreshold ||
      candidate.mention_count >= cfg.mentionThreshold);

  if (policyMatches && relevancePass) {
    return {
      disposition: 'crystallize',
      reason: require_relevance_filter
        ? `Category "${candidate.category}" matches policy "${policy}" and relevance (${candidate.relevance_score}) >= ${cfg.relevanceThreshold}.`
        : `Category "${candidate.category}" matches policy "${policy}" (relevance filter disabled).`,
      canonical_key: canonicalKey,
      ...(supersedesId !== null ? { supersedes_entry_id: supersedesId } : {}),
    };
  }

  if (energyPass) {
    return {
      disposition: 'crystallize',
      reason: `Promoted via User Energy priority signal (energy=${candidate.user_energy_score}, mentions=${candidate.mention_count}).`,
      canonical_key: canonicalKey,
      ...(supersedesId !== null ? { supersedes_entry_id: supersedesId } : {}),
    };
  }

  const shouldBuffer =
    candidate.category !== 'flavor' ||
    candidate.mention_count >= 1 ||
    candidate.user_energy_score >= cfg.userEnergyThreshold * 0.5;

  if (shouldBuffer) {
    return {
      disposition: 'working_note',
      reason: policyMatches
        ? `Below relevance (${candidate.relevance_score} < ${cfg.relevanceThreshold}) and energy thresholds; buffered as short-lived working_note.`
        : `Category "${candidate.category}" outside policy "${policy}"; buffered as short-lived working_note.`,
      canonical_key: canonicalKey,
      working_note_ttl_turns: cfg.workingNoteTtlTurns,
    };
  }

  return {
    disposition: 'discard',
    reason: 'Low-relevance throwaway flavor below User Energy threshold.',
    canonical_key: canonicalKey,
  };
}

export interface ProcessCrystallizationParams extends EvaluateCrystallizationParams {
  readonly pcmStore: PcmStore;
  readonly task_id?: string;
  readonly event_id: string;
}

/**
 * Evaluates a Just-in-Time Crystallization candidate and executes the resulting
 * action against `PcmStore`:
 * - `crystallize`: commits project-scoped epistemic memory, appends Current Report
 *   entry, and returns a validated `ac_1` `world_delta` event.
 * - `working_note`: saves a short-lived `working_note` memory tagged with
 *   `ttl_turns:<N>` without polluting the Current Report.
 * - `duplicate_skipped` / `discard`: performs zero PCM writes.
 */
export async function processCrystallization(
  params: ProcessCrystallizationParams,
): Promise<CrystallizationResult> {
  const evaluation = evaluateCrystallization(params);

  if (evaluation.disposition === 'discard' || evaluation.disposition === 'duplicate_skipped') {
    return {
      evaluation,
      report: params.currentReport,
    };
  }

  if (evaluation.disposition === 'working_note') {
    const ttl = evaluation.working_note_ttl_turns ?? params.manifest.handoff_note_ttl_turns;
    const memRes = await params.pcmStore.createMemory({
      content: JSON.stringify({
        zylo_buffer: 'crystallization_working_note',
        canonical_key: evaluation.canonical_key,
        target_path: params.candidate.target_path,
        category: params.candidate.category,
        value: params.candidate.new_value,
        relevance_reason: params.candidate.relevance_reason,
      }),
      type: 'working_note',
      scope: params.task_id ? 'task' : 'project',
      project_id: params.baseMap.project_id,
      ...(params.task_id ? { task_id: params.task_id } : {}),
      tags: [
        'zylo',
        'crystallization_buffer',
        `ttl_turns:${ttl}`,
        `created_turn:${params.candidate.turn}`,
        `canon_key:${evaluation.canonical_key}`,
      ],
      source_type: 'world_gap',
      source_ref:
        params.candidate.link.kind === 'world_gap'
          ? params.candidate.link.gap_key
          : params.candidate.target_path,
      privacy_classification: 'internal',
      idempotency_key: `zylo:wn:${params.baseMap.project_id}:${params.candidate.candidate_id}`,
      change_summary: `Buffer borderline detail ${evaluation.canonical_key} as working_note (ttl=${ttl} turns)`,
    });
    return {
      evaluation,
      report: params.currentReport,
      working_note_memory: memRes.entity,
      receipt: memRes.receipt,
    };
  }

  const effective = mergeEffectiveWorldState(params.baseMap, params.currentReport);
  const previousValue: JsonValue =
    params.candidate.previous_value !== undefined
      ? params.candidate.previous_value
      : (effective.entries[params.candidate.target_path]?.value ?? null);

  const entry: CurrentReportEntry = {
    entry_id: params.candidate.candidate_id,
    canonical_key: evaluation.canonical_key,
    entry_kind: 'crystallization',
    category: params.candidate.category,
    link: params.candidate.link,
    target_path: params.candidate.target_path,
    operation: params.candidate.operation,
    previous_value: deepCloneJson(previousValue),
    new_value: deepCloneJson(params.candidate.new_value),
    canon_basis: 'gap_crystallized',
    epistemic_status: params.candidate.epistemic_status,
    relevance_reason: params.candidate.relevance_reason,
    episode_id: params.candidate.episode_id,
    turn: params.candidate.turn,
    timestamp: params.candidate.timestamp,
    energy_score: params.candidate.user_energy_score,
    mention_count: params.candidate.mention_count,
    ...(evaluation.supersedes_entry_id !== undefined
      ? { supersedes_entry_id: evaluation.supersedes_entry_id }
      : {}),
  };

  const committed = await commitOverlayEntry({
    pcmStore: params.pcmStore,
    baseMap: params.baseMap,
    report: params.currentReport,
    entry,
    task_id: params.task_id ?? `task_project_${params.baseMap.project_id}`,
    session_id: params.candidate.session_id,
    event_id: params.event_id,
    sequence: params.candidate.sequence,
    ...(params.candidate.world_time !== undefined
      ? { world_time: params.candidate.world_time }
      : {}),
    ...(params.candidate.model_id !== undefined ? { model_id: params.candidate.model_id } : {}),
  });

  return {
    evaluation,
    report: committed.report,
    entry: committed.entry,
    world_delta_event: committed.world_delta_event,
    ...(committed.decision ? { decision: committed.decision } : {}),
    ...(committed.memory ? { memory: committed.memory } : {}),
    receipt: committed.receipt,
  };
}
