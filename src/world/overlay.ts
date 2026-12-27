import {
  ZYLO_CANON_BASES,
  ZYLO_EPISTEMIC_STATUSES,
  ZYLO_EVENT_SCHEMA_VERSION,
  ZYLO_WORLD_DELTA_OPERATIONS,
  type WorldDeltaEvent,
} from '../events/types.js';
import { parseEvent } from '../events/validate.js';
import {
  evaluateDivergenceForManifest,
  type DivergencePolicyDecision,
} from '../manifest/tiers.js';
import type { ZyloRulesetManifest } from '../manifest/types.js';
import { parseRulesetManifest } from '../manifest/validate.js';
import type {
  PcmDecisionRecord,
  PcmMemoryRecord,
  PcmReceiptRecord,
  PcmStore,
} from '../pcm/types.js';
import {
  assertBaseMapImmutable,
  findBaseMapPathConflict,
  getBaseMapNode,
} from './base-map.js';
import {
  WorldValidationError,
  canonicalizeKey,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  hasOwn,
  isPlainObject,
  isValidIsoUtcTimestamp,
  joinPath,
  optionalNonEmptyString,
  optionalNullableNonEmptyString,
  optionalSafeInt,
  optionalUnitNumber,
  requireEnum,
  requireNonEmptyString,
  requireSafeInt,
  validateJsonValue,
  validateTargetPath,
  type WorldValidationIssue,
  type WorldValidationResult,
} from './shared.js';
import {
  ZYLO_OVERLAY_CATEGORIES,
  ZYLO_OVERLAY_ENTRY_KINDS,
  ZYLO_WORLD_SCHEMA_VERSION,
  type BaseMap,
  type CurrentReport,
  type CurrentReportEntry,
} from './types.js';

export const ZYLO_OVERLAY_RECORD_TAG = 'zylo_current_report' as const;
export const ZYLO_OVERLAY_ENVELOPE_MARKER = 'zylo_overlay_v1' as const;

const CURRENT_REPORT_KEYS = new Set([
  'schema_version',
  'project_id',
  'base_map_id',
  'base_map_version',
  'entries',
]);

const ENTRY_KEYS = new Set([
  'entry_id',
  'canonical_key',
  'entry_kind',
  'category',
  'link',
  'target_path',
  'operation',
  'previous_value',
  'new_value',
  'canon_basis',
  'epistemic_status',
  'relevance_reason',
  'episode_id',
  'turn',
  'timestamp',
  'decision_id',
  'memory_id',
  'receipt_id',
  'supersedes_entry_id',
  'energy_score',
  'mention_count',
]);

const BASE_NODE_LINK_KEYS = new Set(['kind', 'node_id']);
const WORLD_GAP_LINK_KEYS = new Set(['kind', 'gap_key']);

function validateSourceLink(
  link: unknown,
  basePath: string,
  issues: WorldValidationIssue[],
): { kind: 'base_map_node'; node_id: string } | { kind: 'world_gap'; gap_key: string } | null {
  if (!isPlainObject(link)) {
    issues.push({ path: basePath, code: 'INVALID_TYPE', message: 'Expected plain link object' });
    return null;
  }
  const kind = requireEnum(link, 'kind', ['base_map_node', 'world_gap'] as const, basePath, issues);
  if (kind === 'base_map_node') {
    checkAllowedKeys(link, BASE_NODE_LINK_KEYS, basePath, issues);
    const nodeId = requireNonEmptyString(link, 'node_id', basePath, issues);
    return nodeId ? { kind: 'base_map_node', node_id: nodeId } : null;
  }
  if (kind === 'world_gap') {
    checkAllowedKeys(link, WORLD_GAP_LINK_KEYS, basePath, issues);
    const gapKey = requireNonEmptyString(link, 'gap_key', basePath, issues);
    return gapKey ? { kind: 'world_gap', gap_key: gapKey } : null;
  }
  return null;
}

export function getActiveCrystallizationByKey(
  entries: readonly CurrentReportEntry[],
  canonicalKey: string,
): CurrentReportEntry | null {
  let latest: CurrentReportEntry | null = null;
  for (const entry of entries) {
    if (entry.entry_kind === 'crystallization' && entry.canonical_key === canonicalKey) {
      latest = entry;
    }
  }
  return latest;
}

export function validateCurrentReportEntry(
  input: unknown,
  basePath = '',
): WorldValidationResult<CurrentReportEntry> {
  const issues: WorldValidationIssue[] = [];
  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: basePath, code: 'INVALID_TYPE', message: 'Expected plain CurrentReportEntry object' }],
    };
  }

  checkAllowedKeys(input, ENTRY_KEYS, basePath, issues);
  requireNonEmptyString(input, 'entry_id', basePath, issues);
  const rawCanonKey = requireNonEmptyString(input, 'canonical_key', basePath, issues);
  if (rawCanonKey !== null) {
    try {
      const normalized = canonicalizeKey(rawCanonKey);
      if (normalized !== rawCanonKey) {
        issues.push({
          path: joinPath(basePath, 'canonical_key'),
          code: 'CROSS_FIELD_INVARIANT',
          message: `canonical_key must already be normalized ("${normalized}")`,
        });
      }
    } catch {
      issues.push({
        path: joinPath(basePath, 'canonical_key'),
        code: 'EMPTY_STRING',
        message: 'canonical_key must be non-empty',
      });
    }
  }

  const entryKind = requireEnum(input, 'entry_kind', ZYLO_OVERLAY_ENTRY_KINDS, basePath, issues);
  requireEnum(input, 'category', ZYLO_OVERLAY_CATEGORIES, basePath, issues);

  const link = hasOwn(input, 'link')
    ? validateSourceLink(input['link'], joinPath(basePath, 'link'), issues)
    : (issues.push({
        path: joinPath(basePath, 'link'),
        code: 'MISSING_FIELD',
        message: 'Required field "link" is missing',
      }),
      null);

  if (!hasOwn(input, 'target_path')) {
    issues.push({
      path: joinPath(basePath, 'target_path'),
      code: 'MISSING_FIELD',
      message: 'Required field "target_path" is missing',
    });
  } else {
    validateTargetPath(input['target_path'], joinPath(basePath, 'target_path'), issues);
  }

  const operation = requireEnum(input, 'operation', ZYLO_WORLD_DELTA_OPERATIONS, basePath, issues);

  const hasPrev = hasOwn(input, 'previous_value');
  if (!hasPrev) {
    issues.push({
      path: joinPath(basePath, 'previous_value'),
      code: 'MISSING_FIELD',
      message: 'Required field "previous_value" is missing',
    });
  } else {
    validateJsonValue(input['previous_value'], joinPath(basePath, 'previous_value'), issues);
  }

  const hasNext = hasOwn(input, 'new_value');
  if (!hasNext) {
    issues.push({
      path: joinPath(basePath, 'new_value'),
      code: 'MISSING_FIELD',
      message: 'Required field "new_value" is missing',
    });
  } else {
    validateJsonValue(input['new_value'], joinPath(basePath, 'new_value'), issues);
  }

  if (operation === 'increment') {
    if (hasNext && (typeof input['new_value'] !== 'number' || !Number.isFinite(input['new_value']))) {
      issues.push({
        path: joinPath(basePath, 'new_value'),
        code: 'CROSS_FIELD_INVARIANT',
        message: 'increment operation requires finite numeric new_value',
      });
    }
    if (
      hasPrev &&
      input['previous_value'] !== null &&
      (typeof input['previous_value'] !== 'number' || !Number.isFinite(input['previous_value']))
    ) {
      issues.push({
        path: joinPath(basePath, 'previous_value'),
        code: 'CROSS_FIELD_INVARIANT',
        message: 'increment operation requires finite numeric or null previous_value',
      });
    }
  }

  const canonBasis = requireEnum(input, 'canon_basis', ZYLO_CANON_BASES, basePath, issues);
  requireEnum(input, 'epistemic_status', ZYLO_EPISTEMIC_STATUSES, basePath, issues);
  requireNonEmptyString(input, 'relevance_reason', basePath, issues);
  requireNonEmptyString(input, 'episode_id', basePath, issues);
  requireSafeInt(input, 'turn', basePath, 0, issues);

  const timestamp = requireNonEmptyString(input, 'timestamp', basePath, issues);
  if (timestamp !== null && !isValidIsoUtcTimestamp(timestamp)) {
    issues.push({
      path: joinPath(basePath, 'timestamp'),
      code: 'INVALID_TIMESTAMP',
      message: 'Expected valid ISO 8601 UTC timestamp',
    });
  }

  optionalNonEmptyString(input, 'decision_id', basePath, issues);
  optionalNonEmptyString(input, 'memory_id', basePath, issues);
  optionalNonEmptyString(input, 'receipt_id', basePath, issues);
  optionalNullableNonEmptyString(input, 'supersedes_entry_id', basePath, issues);
  optionalUnitNumber(input, 'energy_score', basePath, issues);
  optionalSafeInt(input, 'mention_count', basePath, 0, issues);

  if (entryKind === 'crystallization' && link !== null) {
    if (link.kind !== 'world_gap') {
      issues.push({
        path: joinPath(basePath, 'link.kind'),
        code: 'BASE_MAP_IMMUTABLE',
        message: 'crystallization entries must link to world_gap, not base_map_node',
      });
    }
    if (canonBasis !== null && canonBasis !== 'gap_crystallized') {
      issues.push({
        path: joinPath(basePath, 'canon_basis'),
        code: 'CROSS_FIELD_INVARIANT',
        message: 'crystallization entries must use canon_basis "gap_crystallized"',
      });
    }
  }

  if ((entryKind === 'override' || entryKind === 'ripple') && link !== null) {
    if (link.kind !== 'base_map_node') {
      issues.push({
        path: joinPath(basePath, 'link.kind'),
        code: 'CROSS_FIELD_INVARIANT',
        message: `${entryKind} entries must link to a base_map_node`,
      });
    }
    if (canonBasis === 'gap_crystallized') {
      issues.push({
        path: joinPath(basePath, 'canon_basis'),
        code: 'CROSS_FIELD_INVARIANT',
        message: `${entryKind} entries cannot use canon_basis "gap_crystallized"`,
      });
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: input as unknown as CurrentReportEntry };
}

export function validateCurrentReport(input: unknown): WorldValidationResult<CurrentReport> {
  const issues: WorldValidationIssue[] = [];
  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: '', code: 'INVALID_TYPE', message: 'Expected plain CurrentReport object' }],
    };
  }

  checkAllowedKeys(input, CURRENT_REPORT_KEYS, '', issues);

  if (!hasOwn(input, 'schema_version')) {
    issues.push({
      path: 'schema_version',
      code: 'MISSING_FIELD',
      message: 'Required field "schema_version" is missing',
    });
  } else if (typeof input['schema_version'] !== 'string') {
    issues.push({ path: 'schema_version', code: 'INVALID_TYPE', message: 'Expected string' });
  } else if (input['schema_version'] !== ZYLO_WORLD_SCHEMA_VERSION) {
    issues.push({
      path: 'schema_version',
      code: 'INVALID_ENUM',
      message: `Expected schema_version "${ZYLO_WORLD_SCHEMA_VERSION}"`,
    });
  }

  requireNonEmptyString(input, 'project_id', '', issues);
  requireNonEmptyString(input, 'base_map_id', '', issues);
  requireSafeInt(input, 'base_map_version', '', 1, issues);

  if (!hasOwn(input, 'entries')) {
    issues.push({ path: 'entries', code: 'MISSING_FIELD', message: 'Required field "entries" is missing' });
  } else if (!Array.isArray(input['entries'])) {
    issues.push({ path: 'entries', code: 'INVALID_TYPE', message: 'Expected entries array' });
  } else {
    const seenIds = new Set<string>();
    const supersededIds = new Set<string>();
    const activeCrystalByKey = new Map<string, CurrentReportEntry>();

    for (let i = 0; i < input['entries'].length; i++) {
      const prefix = `entries[${i}]`;
      const res = validateCurrentReportEntry(input['entries'][i], prefix);
      if (!res.ok) {
        issues.push(...res.issues);
        continue;
      }
      const entry = res.value;
      const supersedesId =
        entry.supersedes_entry_id !== undefined && entry.supersedes_entry_id !== null
          ? entry.supersedes_entry_id
          : null;

      if (seenIds.has(entry.entry_id)) {
        issues.push({
          path: `${prefix}.entry_id`,
          code: 'DUPLICATE_VALUE',
          message: `Duplicate entry_id "${entry.entry_id}"`,
        });
      }

      if (supersedesId !== null) {
        if (!seenIds.has(supersedesId)) {
          issues.push({
            path: `${prefix}.supersedes_entry_id`,
            code: 'CROSS_FIELD_INVARIANT',
            message: `supersedes_entry_id "${supersedesId}" does not reference an earlier entry`,
          });
        } else if (supersededIds.has(supersedesId)) {
          issues.push({
            path: `${prefix}.supersedes_entry_id`,
            code: 'CROSS_FIELD_INVARIANT',
            message: `Entry "${supersedesId}" was already superseded (forked lineage rejected)`,
          });
        }
      }

      if (entry.entry_kind === 'crystallization') {
        const activePrior = activeCrystalByKey.get(entry.canonical_key);
        if (activePrior) {
          if (supersedesId !== activePrior.entry_id) {
            issues.push({
              path: `${prefix}.canonical_key`,
              code: 'DUPLICATE_CRYSTALLIZATION',
              message: `Duplicate crystallization for canonical_key "${entry.canonical_key}"; set supersedes_entry_id="${activePrior.entry_id}" to evolve it`,
            });
          } else if (entry.target_path !== activePrior.target_path) {
            issues.push({
              path: `${prefix}.target_path`,
              code: 'CROSS_FIELD_INVARIANT',
              message: `Superseded crystallization target_path "${entry.target_path}" must match "${activePrior.target_path}"`,
            });
          } else {
            supersededIds.add(activePrior.entry_id);
            activeCrystalByKey.set(entry.canonical_key, entry);
          }
        } else {
          if (supersedesId !== null) {
            issues.push({
              path: `${prefix}.supersedes_entry_id`,
              code: 'CROSS_FIELD_INVARIANT',
              message: `No active crystallization for "${entry.canonical_key}" to supersede`,
            });
          }
          activeCrystalByKey.set(entry.canonical_key, entry);
        }
      } else if (supersedesId !== null && seenIds.has(supersedesId)) {
        supersededIds.add(supersedesId);
      }

      seenIds.add(entry.entry_id);
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: input as unknown as CurrentReport };
}

export function createCurrentReport(baseMap: BaseMap): CurrentReport {
  assertBaseMapImmutable(baseMap);
  return deepFreeze({
    schema_version: ZYLO_WORLD_SCHEMA_VERSION,
    project_id: baseMap.project_id,
    base_map_id: baseMap.base_map_id,
    base_map_version: baseMap.version,
    entries: [],
  });
}

function assertReportMatchesBaseMap(report: CurrentReport, baseMap: BaseMap): void {
  const issues: WorldValidationIssue[] = [];
  if (report.project_id !== baseMap.project_id) {
    issues.push({
      path: 'project_id',
      code: 'SCOPE_MISMATCH',
      message: `CurrentReport project_id "${report.project_id}" does not match BaseMap "${baseMap.project_id}"`,
    });
  }
  if (report.base_map_id !== baseMap.base_map_id) {
    issues.push({
      path: 'base_map_id',
      code: 'SCOPE_MISMATCH',
      message: `CurrentReport base_map_id "${report.base_map_id}" does not match BaseMap "${baseMap.base_map_id}"`,
    });
  }
  if (report.base_map_version !== baseMap.version) {
    issues.push({
      path: 'base_map_version',
      code: 'SCOPE_MISMATCH',
      message: `CurrentReport base_map_version (${report.base_map_version}) does not match BaseMap (${baseMap.version})`,
    });
  }
  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }
}

/**
 * Pure append-only transition returning a brand-new deeply frozen CurrentReport.
 * Enforces Base Map immutability, node reference validity, lineage integrity
 * (including clean superseding of crystallized world_gap facts without forks),
 * and duplicate crystallization rejection.
 */
export function appendOverlayEntry(
  report: CurrentReport,
  baseMap: BaseMap,
  rawEntry: CurrentReportEntry,
): CurrentReport {
  assertBaseMapImmutable(baseMap);
  const reportRes = validateCurrentReport(report);
  if (!reportRes.ok) {
    throw new WorldValidationError(reportRes.issues);
  }
  assertReportMatchesBaseMap(reportRes.value, baseMap);

  const clonedEntry = deepCloneJson(rawEntry);
  const entryRes = validateCurrentReportEntry(clonedEntry, 'entry');
  if (!entryRes.ok) {
    throw new WorldValidationError(entryRes.issues);
  }
  const entry = entryRes.value;
  const supersedesId =
    entry.supersedes_entry_id !== undefined && entry.supersedes_entry_id !== null
      ? entry.supersedes_entry_id
      : null;

  const issues: WorldValidationIssue[] = [];
  if (report.entries.some((existing) => existing.entry_id === entry.entry_id)) {
    issues.push({
      path: 'entry.entry_id',
      code: 'DUPLICATE_VALUE',
      message: `Entry "${entry.entry_id}" already exists in CurrentReport`,
    });
  }

  if (supersedesId !== null) {
    if (!report.entries.some((existing) => existing.entry_id === supersedesId)) {
      issues.push({
        path: 'entry.supersedes_entry_id',
        code: 'CROSS_FIELD_INVARIANT',
        message: `supersedes_entry_id "${supersedesId}" does not exist in CurrentReport`,
      });
    } else if (
      report.entries.some((existing) => existing.supersedes_entry_id === supersedesId)
    ) {
      issues.push({
        path: 'entry.supersedes_entry_id',
        code: 'CROSS_FIELD_INVARIANT',
        message: `Entry "${supersedesId}" was already superseded (forked lineage rejected)`,
      });
    }
  }

  if (entry.entry_kind === 'override' || entry.entry_kind === 'ripple') {
    if (entry.link.kind !== 'base_map_node') {
      issues.push({
        path: 'entry.link.kind',
        code: 'CROSS_FIELD_INVARIANT',
        message: `${entry.entry_kind} entry must reference a BaseMap node`,
      });
    } else {
      const node = getBaseMapNode(baseMap, entry.link.node_id);
      if (!node) {
        issues.push({
          path: 'entry.link.node_id',
          code: 'CROSS_FIELD_INVARIANT',
          message: `BaseMap node "${entry.link.node_id}" does not exist`,
        });
      } else if (
        entry.target_path !== node.target_path &&
        !entry.target_path.startsWith(`${node.target_path}.`)
      ) {
        issues.push({
          path: 'entry.target_path',
          code: 'CROSS_FIELD_INVARIANT',
          message: `${entry.entry_kind} target_path "${entry.target_path}" must match or descend from linked BaseMap node "${node.node_id}" ("${node.target_path}")`,
        });
      }
    }
  } else if (entry.entry_kind === 'crystallization') {
    const conflict = findBaseMapPathConflict(baseMap, entry.target_path);
    if (conflict) {
      issues.push({
        path: 'entry.target_path',
        code: conflict.code,
        message: conflict.message,
      });
    }
    const activePrior = getActiveCrystallizationByKey(report.entries, entry.canonical_key);
    if (activePrior) {
      if (supersedesId !== activePrior.entry_id) {
        issues.push({
          path: 'entry.canonical_key',
          code: 'DUPLICATE_CRYSTALLIZATION',
          message: `Canonical key "${entry.canonical_key}" is already crystallized; pass supersedes_entry_id="${activePrior.entry_id}" to supersede it`,
        });
      } else if (entry.target_path !== activePrior.target_path) {
        issues.push({
          path: 'entry.target_path',
          code: 'CROSS_FIELD_INVARIANT',
          message: `Superseded crystallization target_path "${entry.target_path}" must match "${activePrior.target_path}"`,
        });
      }
    } else if (supersedesId !== null) {
      issues.push({
        path: 'entry.supersedes_entry_id',
        code: 'CROSS_FIELD_INVARIANT',
        message: `No active crystallization for "${entry.canonical_key}" to supersede`,
      });
    }
  }

  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }

  return deepFreeze({
    schema_version: report.schema_version,
    project_id: report.project_id,
    base_map_id: report.base_map_id,
    base_map_version: report.base_map_version,
    entries: [...report.entries.map((e) => deepCloneJson(e)), entry],
  });
}

export function buildWorldDeltaEvent(params: {
  readonly entry: CurrentReportEntry;
  readonly event_id: string;
  readonly session_id: string;
  readonly project_id: string;
  readonly sequence: number;
  readonly world_time?: string | null;
  readonly model_id?: string;
}): WorldDeltaEvent {
  const { entry } = params;
  const payload: Record<string, unknown> = {
    delta_id: entry.entry_id,
    delta_kind:
      entry.entry_kind === 'crystallization' ? 'crystallized_detail' : 'canon_divergence',
    target_path: entry.target_path,
    operation: entry.operation,
    previous_value: entry.previous_value,
    new_value: entry.new_value,
    canon_basis: entry.canon_basis,
    epistemic_status: entry.epistemic_status,
    relevance_reason: entry.relevance_reason,
  };
  if (entry.decision_id !== undefined) payload['decision_id'] = entry.decision_id;
  if (entry.memory_id !== undefined) payload['memory_id'] = entry.memory_id;
  if (entry.receipt_id !== undefined) payload['receipt_id'] = entry.receipt_id;

  const source: Record<string, unknown> = { layer: 'archivist' };
  if (params.model_id !== undefined) source['model_id'] = params.model_id;
  if (entry.receipt_id !== undefined) source['receipt_id'] = entry.receipt_id;

  const envelope: Record<string, unknown> = {
    schema_version: ZYLO_EVENT_SCHEMA_VERSION,
    event_id: params.event_id,
    session_id: params.session_id,
    project_id: params.project_id,
    episode_id: entry.episode_id,
    sequence: params.sequence,
    turn: entry.turn,
    timestamp: entry.timestamp,
    source,
    type: 'world_delta',
    payload,
  };
  if (params.world_time !== undefined) envelope['world_time'] = params.world_time;

  return parseEvent(envelope) as WorldDeltaEvent;
}

export interface CommitOverlayEntryParams {
  readonly pcmStore: PcmStore;
  readonly baseMap: BaseMap;
  readonly report: CurrentReport;
  readonly entry: CurrentReportEntry;
  readonly task_id: string;
  readonly session_id: string;
  readonly event_id: string;
  readonly sequence: number;
  readonly state_version_observed?: number;
  readonly world_time?: string | null;
  readonly model_id?: string;
  readonly manifest?: ZyloRulesetManifest;
  readonly explicit_what_if?: boolean;
  readonly contradicts_canon?: boolean;
  readonly forbidden_canon_patterns?: readonly string[];
}

export interface CommitOverlayEntryResult {
  readonly report: CurrentReport;
  readonly entry: CurrentReportEntry;
  readonly world_delta_event: WorldDeltaEvent;
  readonly decision?: PcmDecisionRecord;
  readonly memory?: PcmMemoryRecord;
  readonly receipt: PcmReceiptRecord;
  readonly policy_decision?: DivergencePolicyDecision;
}

function encodeOverlayEnvelope(baseMap: BaseMap, entry: CurrentReportEntry): string {
  const cleanEntry = deepCloneJson(entry) as unknown as Record<string, unknown>;
  delete cleanEntry['decision_id'];
  delete cleanEntry['memory_id'];
  delete cleanEntry['receipt_id'];
  return JSON.stringify({
    format: ZYLO_OVERLAY_ENVELOPE_MARKER,
    project_id: baseMap.project_id,
    base_map_id: baseMap.base_map_id,
    base_map_version: baseMap.version,
    entry: cleanEntry,
  });
}

/**
 * Validates an overlay mutation locally, persists a lossless `zylo_overlay_v1`
 * envelope through the decoupled `PcmStore` boundary (`pcm_decision_append` for
 * overrides/ripples, `pcm_memory_create` for crystallizations), appends the
 * receipt-linked entry to a new frozen `CurrentReport`, and emits a validated
 * `ac_1` `world_delta` event.
 *
 * When `params.manifest` is supplied, also enforces the active 5-level
 * Difficulty/Immersion Ladder divergence policy BEFORE writing to PCM.
 */
export async function commitOverlayEntry(
  params: CommitOverlayEntryParams,
): Promise<CommitOverlayEntryResult> {
  // Dry-run local validation BEFORE writing to PCM so rejected mutations leave zero side effects.
  appendOverlayEntry(params.report, params.baseMap, params.entry);

  let policyDecision: DivergencePolicyDecision | undefined;
  if (params.manifest !== undefined) {
    const manifest = parseRulesetManifest(params.manifest);
    const newValueText =
      typeof params.entry.new_value === 'string'
        ? params.entry.new_value
        : JSON.stringify(params.entry.new_value);
    policyDecision = evaluateDivergenceForManifest(manifest, {
      entry_kind: params.entry.entry_kind,
      canon_basis: params.entry.canon_basis,
      epistemic_status: params.entry.epistemic_status,
      relevance_reason: params.entry.relevance_reason,
      ...(params.explicit_what_if !== undefined
        ? { explicit_what_if: params.explicit_what_if }
        : {}),
      ...(params.contradicts_canon !== undefined
        ? { contradicts_canon: params.contradicts_canon }
        : {}),
      ...(params.forbidden_canon_patterns !== undefined
        ? { forbidden_canon_patterns: params.forbidden_canon_patterns }
        : {}),
      new_value_text: newValueText,
    });
    if (!policyDecision.allowed) {
      throw new WorldValidationError([
        {
          path: 'entry',
          code: 'CROSS_FIELD_INVARIANT',
          message: `[${policyDecision.violation_code ?? 'TIER_POLICY_REJECTED'}] ${policyDecision.reason}`,
        },
      ]);
    }
  }

  const envelopeJson = encodeOverlayEnvelope(params.baseMap, params.entry);

  let decision: PcmDecisionRecord | undefined;
  let memory: PcmMemoryRecord | undefined;
  let receipt: PcmReceiptRecord;

  if (params.entry.entry_kind === 'override' || params.entry.entry_kind === 'ripple') {
    const decisionRes = await params.pcmStore.appendDecision({
      task_id: params.task_id,
      project_id: params.baseMap.project_id,
      state_version_observed: params.state_version_observed ?? params.baseMap.version,
      objective: `Current Report ${params.entry.entry_kind} at ${params.entry.target_path}: ${params.entry.relevance_reason}`,
      options: [
        { option_id: 'preserve_base_map', description: 'Keep immutable Base Map canon unchanged' },
        { option_id: 'apply_overlay', description: `Record ${params.entry.entry_kind} in Current Report overlay` },
      ],
      chosen_option: 'apply_overlay',
      selection_basis: envelopeJson,
      evidence_refs: [
        `base_map:${params.baseMap.base_map_id}@v${params.baseMap.version}`,
        params.entry.link.kind === 'base_map_node'
          ? `node:${params.entry.link.node_id}`
          : `gap:${params.entry.link.gap_key}`,
        ...(policyDecision?.requires_receipt_flag
          ? [`tier_flag:${policyDecision.tier}:${policyDecision.immersion_name}:ripple=${policyDecision.ripple_propagation}`]
          : []),
      ],
      idempotency_key: `zylo:overlay:${params.baseMap.project_id}:${params.entry.entry_id}`,
      change_summary: policyDecision?.requires_receipt_flag
        ? `[${policyDecision.tier}:${policyDecision.immersion_name}:ripple=${policyDecision.ripple_propagation}] Append ${params.entry.entry_kind} overlay entry ${params.entry.entry_id}`
        : `Append ${params.entry.entry_kind} overlay entry ${params.entry.entry_id}`,
    });
    decision = decisionRes.entity;
    receipt = decisionRes.receipt;
  } else {
    const memRes = await params.pcmStore.createMemory({
      content: envelopeJson,
      type: params.entry.epistemic_status,
      scope: 'project',
      project_id: params.baseMap.project_id,
      tags: [
        'zylo',
        ZYLO_OVERLAY_RECORD_TAG,
        'crystallization',
        params.entry.category,
        `canon_key:${params.entry.canonical_key}`,
      ],
      source_type: 'world_gap',
      source_ref:
        params.entry.link.kind === 'world_gap' ? params.entry.link.gap_key : params.entry.target_path,
      privacy_classification: 'internal',
      // Keyed by entry_id so superseding evolutions of the same canonical_key do not collide.
      idempotency_key: `zylo:crystal:${params.baseMap.project_id}:${params.entry.canonical_key}:${params.entry.entry_id}`,
      change_summary: `Crystallize ${params.entry.canonical_key} (${params.entry.entry_id}) into Current Report`,
    });
    memory = memRes.entity;
    receipt = memRes.receipt;
  }

  const cleanBase = deepCloneJson(params.entry) as unknown as Record<string, unknown>;
  delete cleanBase['decision_id'];
  delete cleanBase['memory_id'];
  delete cleanBase['receipt_id'];

  const enrichedEntry: CurrentReportEntry = deepFreeze({
    ...(cleanBase as unknown as CurrentReportEntry),
    receipt_id: receipt.id,
    ...(decision ? { decision_id: decision.id } : {}),
    ...(memory ? { memory_id: memory.id } : {}),
  });

  const nextReport = appendOverlayEntry(params.report, params.baseMap, enrichedEntry);
  const worldDelta = buildWorldDeltaEvent({
    entry: enrichedEntry,
    event_id: params.event_id,
    session_id: params.session_id,
    project_id: params.baseMap.project_id,
    sequence: params.sequence,
    ...(params.world_time !== undefined ? { world_time: params.world_time } : {}),
    ...(params.model_id !== undefined ? { model_id: params.model_id } : {}),
  });

  return {
    report: nextReport,
    entry: enrichedEntry,
    world_delta_event: worldDelta,
    ...(decision ? { decision } : {}),
    ...(memory ? { memory } : {}),
    receipt,
    ...(policyDecision ? { policy_decision: policyDecision } : {}),
  };
}
