import { assertBaseMapImmutable } from '../world/base-map.js';
import { validateCurrentReport } from '../world/overlay.js';
import {
  WorldValidationError,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  hasOwn,
  isPlainObject,
  requireSafeInt,
  requireUnitNumber,
  type WorldValidationIssue,
} from '../world/shared.js';
import type { BaseMap, CurrentReport, CurrentReportEntry } from '../world/types.js';
import type {
  SalienceEntryAssessment,
  SaliencePartitionResult,
  SaliencePolicy,
  SalienceTier,
} from './types.js';

const DEFAULT_DORMANT_AFTER_TURNS = 10;
const DEFAULT_MIN_HOT_ENERGY = 0.7;

const POLICY_KEYS = new Set([
  'dormant_after_turns',
  'min_hot_energy',
  'pinned_entry_ids',
  'unresolved_target_paths',
]);

function validatePolicy(raw: SaliencePolicy | undefined): {
  dormantAfterTurns: number;
  minHotEnergy: number;
  pinnedEntryIds: ReadonlySet<string>;
  unresolvedPaths: ReadonlySet<string>;
} {
  if (raw === undefined) {
    return {
      dormantAfterTurns: DEFAULT_DORMANT_AFTER_TURNS,
      minHotEnergy: DEFAULT_MIN_HOT_ENERGY,
      pinnedEntryIds: new Set(),
      unresolvedPaths: new Set(),
    };
  }
  if (!isPlainObject(raw)) {
    throw new WorldValidationError([
      { path: 'salience_policy', code: 'INVALID_TYPE', message: 'Expected plain SaliencePolicy object' },
    ]);
  }
  const issues: WorldValidationIssue[] = [];
  const obj = raw as unknown as Record<string, unknown>;
  checkAllowedKeys(obj, POLICY_KEYS, 'salience_policy', issues);
  const dormantAfterTurns = hasOwn(obj, 'dormant_after_turns')
    ? requireSafeInt(obj, 'dormant_after_turns', 'salience_policy', 1, issues)
    : DEFAULT_DORMANT_AFTER_TURNS;
  const minHotEnergy = hasOwn(obj, 'min_hot_energy')
    ? requireUnitNumber(obj, 'min_hot_energy', 'salience_policy', issues)
    : DEFAULT_MIN_HOT_ENERGY;

  const readStringSet = (key: 'pinned_entry_ids' | 'unresolved_target_paths'): Set<string> => {
    const out = new Set<string>();
    if (!hasOwn(obj, key)) return out;
    const arr = obj[key];
    if (!Array.isArray(arr)) {
      issues.push({ path: `salience_policy.${key}`, code: 'INVALID_TYPE', message: 'Expected string array' });
      return out;
    }
    for (let i = 0; i < arr.length; i++) {
      if (typeof arr[i] !== 'string' || (arr[i] as string).trim().length === 0) {
        issues.push({
          path: `salience_policy.${key}[${i}]`,
          code: 'EMPTY_STRING',
          message: 'Expected non-empty string',
        });
      } else {
        out.add(arr[i] as string);
      }
    }
    return out;
  };

  const pinnedEntryIds = readStringSet('pinned_entry_ids');
  const unresolvedPaths = readStringSet('unresolved_target_paths');

  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }
  return {
    dormantAfterTurns: dormantAfterTurns ?? DEFAULT_DORMANT_AFTER_TURNS,
    minHotEnergy: minHotEnergy ?? DEFAULT_MIN_HOT_ENERGY,
    pinnedEntryIds,
    unresolvedPaths,
  };
}

export interface EvaluateSalienceTieringParams {
  readonly baseMap: BaseMap;
  readonly currentReport: CurrentReport;
  readonly current_turn: number;
  readonly entity_energy?: Readonly<Record<string, number>>;
  readonly policy?: SaliencePolicy;
}

/**
 * Non-destructive Hot Desk vs Cold Storage tiering evaluated at Episode Close.
 *
 * High-energy, unresolved, structural, pinned, or recently touched entries stay
 * in the hot working set. Untouched low-salience entries decay to `cold`—NEVER
 * deleted or mutated—preserving full history for rollback, What-If forks, and
 * on-demand recall.
 */
export function evaluateSalienceTiering(
  params: EvaluateSalienceTieringParams,
): SaliencePartitionResult {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain EvaluateSalienceTieringParams object' },
    ]);
  }
  const paramIssues: WorldValidationIssue[] = [];
  checkAllowedKeys(
    params as unknown as Record<string, unknown>,
    new Set(['baseMap', 'currentReport', 'current_turn', 'entity_energy', 'policy']),
    'params',
    paramIssues,
  );
  if (paramIssues.length > 0) {
    throw new WorldValidationError(paramIssues);
  }
  if (params.entity_energy !== undefined) {
    if (!isPlainObject(params.entity_energy)) {
      throw new WorldValidationError([
        { path: 'entity_energy', code: 'INVALID_TYPE', message: 'Expected plain entity_energy record' },
      ]);
    }
    for (const key of Object.keys(params.entity_energy)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new WorldValidationError([
          { path: `entity_energy.${key}`, code: 'FORBIDDEN_KEY', message: `Forbidden key "${key}"` },
        ]);
      }
      const val = params.entity_energy[key];
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        throw new WorldValidationError([
          { path: `entity_energy.${key}`, code: 'OUT_OF_RANGE', message: 'Expected finite number >= 0' },
        ]);
      }
    }
  }
  assertBaseMapImmutable(params.baseMap);
  const reportRes = validateCurrentReport(params.currentReport);
  if (!reportRes.ok) {
    throw new WorldValidationError(reportRes.issues);
  }
  if (
    typeof params.current_turn !== 'number' ||
    !Number.isSafeInteger(params.current_turn) ||
    params.current_turn < 0
  ) {
    throw new WorldValidationError([
      { path: 'current_turn', code: 'OUT_OF_RANGE', message: 'current_turn must be a safe integer >= 0' },
    ]);
  }
  const policy = validatePolicy(params.policy);
  const report = reportRes.value;
  if (
    report.project_id !== params.baseMap.project_id ||
    report.base_map_id !== params.baseMap.base_map_id ||
    report.base_map_version !== params.baseMap.version
  ) {
    throw new WorldValidationError([
      {
        path: 'currentReport',
        code: 'SCOPE_MISMATCH',
        message: 'CurrentReport does not match BaseMap project/id/version',
      },
    ]);
  }

  // Track which entries are explicitly superseded so older chain members don't inflate hot desk.
  const supersededIds = new Set<string>();
  const lastTurnByPath = new Map<string, number>();
  for (const entry of report.entries) {
    if (entry.supersedes_entry_id !== undefined && entry.supersedes_entry_id !== null) {
      supersededIds.add(entry.supersedes_entry_id);
    }
    const prevTurn = lastTurnByPath.get(entry.target_path) ?? -1;
    if (entry.turn > prevTurn) {
      lastTurnByPath.set(entry.target_path, entry.turn);
    }
  }

  const hotEntries: CurrentReportEntry[] = [];
  const coldEntries: CurrentReportEntry[] = [];
  const assessments: SalienceEntryAssessment[] = [];

  for (const entry of report.entries) {
    const lastTouchedTurn = Math.max(entry.turn, lastTurnByPath.get(entry.target_path) ?? entry.turn);
    const age = Math.max(0, params.current_turn - lastTouchedTurn);
    const entitySignal = params.entity_energy?.[entry.target_path] ?? params.entity_energy?.[entry.canonical_key] ?? 0;
    const baseEnergy = entry.energy_score ?? 0;
    const energy = Math.min(1, Math.max(baseEnergy, entitySignal));
    const pinned = policy.pinnedEntryIds.has(entry.entry_id);
    const isUnresolved = policy.unresolvedPaths.has(entry.target_path);
    const isStructural = entry.category === 'structural';
    const isSuperseded = supersededIds.has(entry.entry_id);

    const reasons: string[] = [];
    let score = 0;

    if (pinned) {
      reasons.push('explicitly_pinned');
      score = Math.max(score, 1);
    }
    if (isSuperseded) {
      reasons.push('superseded_historical_lineage');
    } else {
      if (isStructural) {
        reasons.push('structurally_active');
        score += 0.45;
      }
      if (isUnresolved) {
        reasons.push('unresolved_thread_path');
        score += 0.45;
      }
      if (energy >= policy.minHotEnergy) {
        reasons.push(`high_energy(${energy})`);
        score += 0.4;
      } else {
        score += energy * 0.25;
      }
      if (age < policy.dormantAfterTurns) {
        const recencyBonus = ((policy.dormantAfterTurns - age) / policy.dormantAfterTurns) * 0.35;
        reasons.push(`recently_touched(age=${age}<${policy.dormantAfterTurns})`);
        score += recencyBonus;
      } else {
        reasons.push(`dormant_untouched(age=${age}>=${policy.dormantAfterTurns})`);
      }
    }

    const clampedScore = Number(Math.min(1, Math.max(0, score)).toFixed(4));
    const staysHot =
      pinned ||
      (!isSuperseded &&
        (isStructural || isUnresolved || energy >= policy.minHotEnergy || age < policy.dormantAfterTurns));
    const tier: SalienceTier = staysHot ? 'hot' : 'cold';

    const cloned = deepCloneJson(entry);
    if (tier === 'hot') {
      hotEntries.push(cloned);
    } else {
      coldEntries.push(cloned);
    }

    assessments.push({
      entry_id: entry.entry_id,
      canonical_key: entry.canonical_key,
      target_path: entry.target_path,
      tier,
      salience_score: clampedScore,
      last_touched_turn: lastTouchedTurn,
      energy_score: energy,
      pinned,
      reasons,
    });
  }

  return deepFreeze({
    hot_entries: hotEntries,
    cold_entries: coldEntries,
    hot_entry_ids: hotEntries.map((e) => e.entry_id),
    cold_entry_ids: coldEntries.map((e) => e.entry_id),
    assessments,
    preserved_in_storage: true,
    current_report_mutated: false,
  });
}

/**
 * Returns a non-destructive hot-tier CurrentReport view containing only `hot`
 * entries (plus any ancestor `supersedes_entry_id` target needed to preserve
 * chain validity if a superseding entry is hot and its parent went cold!).
 * Never mutates the full persisted `CurrentReport`.
 */
export function filterHotCurrentReport(
  baseMap: BaseMap,
  currentReport: CurrentReport,
  partition: SaliencePartitionResult,
): CurrentReport {
  assertBaseMapImmutable(baseMap);
  const reportRes = validateCurrentReport(currentReport);
  if (!reportRes.ok) {
    throw new WorldValidationError(reportRes.issues);
  }
  const byId = new Map<string, CurrentReportEntry>();
  for (const entry of currentReport.entries) {
    byId.set(entry.entry_id, entry);
  }

  const included = new Set<string>(partition.hot_entry_ids);
  // Ensure superseding lineage stays valid inside the hot view without breaking validateCurrentReport.
  const queue = [...included];
  while (queue.length > 0) {
    const id = queue.pop()!;
    const entry = byId.get(id);
    if (entry && entry.supersedes_entry_id && !included.has(entry.supersedes_entry_id)) {
      included.add(entry.supersedes_entry_id);
      queue.push(entry.supersedes_entry_id);
    }
  }

  const filteredEntries = currentReport.entries
    .filter((e) => included.has(e.entry_id))
    .map((e) => deepCloneJson(e));

  const view: CurrentReport = {
    schema_version: currentReport.schema_version,
    project_id: currentReport.project_id,
    base_map_id: currentReport.base_map_id,
    base_map_version: currentReport.base_map_version,
    entries: filteredEntries,
  };
  const check = validateCurrentReport(view);
  if (!check.ok) {
    throw new WorldValidationError(check.issues);
  }
  return deepFreeze(view);
}
