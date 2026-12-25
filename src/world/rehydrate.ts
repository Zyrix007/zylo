import type { PcmStore } from '../pcm/types.js';
import { assertBaseMapImmutable } from './base-map.js';
import { mergeEffectiveWorldState } from './merge.js';
import {
  ZYLO_OVERLAY_ENVELOPE_MARKER,
  ZYLO_OVERLAY_RECORD_TAG,
  appendOverlayEntry,
  createCurrentReport,
  validateCurrentReport,
  validateCurrentReportEntry,
} from './overlay.js';
import {
  FORBIDDEN_WORLD_KEYS,
  WorldValidationError,
  deepCloneJson,
  deepFreeze,
  fetchPagedAll,
  hasOwn,
  isPlainObject,
  type WorldValidationIssue,
  ZYLO_PCM_MAX_PAGES,
} from './shared.js';
import type {
  BaseMap,
  CurrentReport,
  CurrentReportEntry,
  CurrentReportSliceSelector,
  EffectiveWorldState,
} from './types.js';

const DEFAULT_REHYDRATE_LIMIT = 100;
const SLICE_KEYS = new Set(['upToEntryId', 'upToIndex', 'upToTurn']);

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

function validateSelector(selector: unknown): CurrentReportSliceSelector {
  if (!isPlainObject(selector)) {
    throw new WorldValidationError([
      { path: 'selector', code: 'INVALID_TYPE', message: 'Expected plain slice selector object' },
    ]);
  }
  const keys = Object.keys(selector);
  for (const key of keys) {
    if (FORBIDDEN_WORLD_KEYS.has(key)) {
      throw new WorldValidationError([
        { path: `selector.${key}`, code: 'FORBIDDEN_KEY', message: `Forbidden key "${key}"` },
      ]);
    }
    if (!SLICE_KEYS.has(key)) {
      throw new WorldValidationError([
        { path: `selector.${key}`, code: 'UNKNOWN_FIELD', message: `Unexpected selector key "${key}"` },
      ]);
    }
  }
  if (keys.length !== 1) {
    throw new WorldValidationError([
      {
        path: 'selector',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'Slice selector must specify exactly one of upToEntryId, upToIndex, or upToTurn',
      },
    ]);
  }

  if (hasOwn(selector, 'upToEntryId')) {
    const val = selector['upToEntryId'];
    if (typeof val !== 'string' || val.trim().length === 0) {
      throw new WorldValidationError([
        {
          path: 'selector.upToEntryId',
          code: 'INVALID_TYPE',
          message: 'upToEntryId must be a non-empty string',
        },
      ]);
    }
    return { upToEntryId: val };
  }

  if (hasOwn(selector, 'upToIndex')) {
    const val = selector['upToIndex'];
    if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < -1) {
      throw new WorldValidationError([
        {
          path: 'selector.upToIndex',
          code: 'OUT_OF_RANGE',
          message: 'upToIndex must be a safe integer >= -1',
        },
      ]);
    }
    return { upToIndex: val };
  }

  const val = selector['upToTurn'];
  if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < 0) {
    throw new WorldValidationError([
      {
        path: 'selector.upToTurn',
        code: 'OUT_OF_RANGE',
        message: 'upToTurn must be a safe integer >= 0',
      },
    ]);
  }
  return { upToTurn: val };
}

/**
 * Deterministically slices an append-only `CurrentReport` for rollback or
 * point-in-time replay (`ac_6` readiness) without mutating inputs.
 *
 * - `{ upToIndex: -1 }` returns an empty overlay (pure Base Map state).
 * - `{ upToEntryId }` includes entries up to and including that entry.
 * - `{ upToTurn }` includes all entries with `entry.turn <= upToTurn`.
 */
export function sliceCurrentReport(
  report: CurrentReport,
  baseMap: BaseMap,
  selector: CurrentReportSliceSelector,
): CurrentReport {
  assertBaseMapImmutable(baseMap);
  const reportRes = validateCurrentReport(report);
  if (!reportRes.ok) {
    throw new WorldValidationError(reportRes.issues);
  }
  assertReportMatchesBaseMap(reportRes.value, baseMap);
  const validSelector = validateSelector(selector);

  let slicedEntries: CurrentReportEntry[];
  if ('upToEntryId' in validSelector) {
    const idx = report.entries.findIndex((entry) => entry.entry_id === validSelector.upToEntryId);
    if (idx === -1) {
      throw new WorldValidationError([
        {
          path: 'selector.upToEntryId',
          code: 'CROSS_FIELD_INVARIANT',
          message: `Entry "${validSelector.upToEntryId}" does not exist in CurrentReport`,
        },
      ]);
    }
    slicedEntries = report.entries.slice(0, idx + 1).map((entry) => deepCloneJson(entry));
  } else if ('upToIndex' in validSelector) {
    if (validSelector.upToIndex >= report.entries.length) {
      throw new WorldValidationError([
        {
          path: 'selector.upToIndex',
          code: 'OUT_OF_RANGE',
          message: `upToIndex (${validSelector.upToIndex}) exceeds CurrentReport length (${report.entries.length})`,
        },
      ]);
    }
    slicedEntries =
      validSelector.upToIndex === -1
        ? []
        : report.entries.slice(0, validSelector.upToIndex + 1).map((entry) => deepCloneJson(entry));
  } else {
    slicedEntries = report.entries
      .filter((entry) => entry.turn <= validSelector.upToTurn)
      .map((entry) => deepCloneJson(entry));
  }

  const slicedReport: CurrentReport = {
    schema_version: report.schema_version,
    project_id: report.project_id,
    base_map_id: report.base_map_id,
    base_map_version: report.base_map_version,
    entries: slicedEntries,
  };

  const check = validateCurrentReport(slicedReport);
  if (!check.ok) {
    throw new WorldValidationError(check.issues);
  }
  return deepFreeze(slicedReport);
}

/**
 * Computes the deterministic `EffectiveWorldState` at an earlier entry, index,
 * or turn by slicing `CurrentReport` and merging over the immutable `BaseMap`.
 */
export function replayEffectiveWorldStateAt(
  baseMap: BaseMap,
  report: CurrentReport,
  selector: CurrentReportSliceSelector,
): EffectiveWorldState {
  const sliced = sliceCurrentReport(report, baseMap, selector);
  return mergeEffectiveWorldState(baseMap, sliced);
}

export interface RehydrateCurrentReportParams {
  readonly pcmStore: PcmStore;
  readonly baseMap: BaseMap;
  readonly task_id?: string;
  readonly limit?: number;
}

function parseOverlayEnvelope(
  rawText: string | null,
  baseMap: BaseMap,
  sourceLabel: string,
  expectedRecordKind: 'decision' | 'memory',
  recordId: string,
): CurrentReportEntry | null {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText) as unknown;
  } catch {
    return null;
  }
  if (!isPlainObject(parsed) || parsed['format'] !== ZYLO_OVERLAY_ENVELOPE_MARKER) {
    return null;
  }
  if (
    parsed['project_id'] !== baseMap.project_id ||
    parsed['base_map_id'] !== baseMap.base_map_id ||
    parsed['base_map_version'] !== baseMap.version
  ) {
    return null;
  }

  const entryRes = validateCurrentReportEntry(parsed['entry'], `${sourceLabel}.entry`);
  if (!entryRes.ok) {
    throw new WorldValidationError(entryRes.issues);
  }
  const entry = entryRes.value;

  if (expectedRecordKind === 'decision' && entry.entry_kind === 'crystallization') {
    throw new WorldValidationError([
      {
        path: `${sourceLabel}.entry.entry_kind`,
        code: 'CROSS_FIELD_INVARIANT',
        message: 'Decision record cannot carry a crystallization overlay entry',
      },
    ]);
  }
  if (expectedRecordKind === 'memory' && entry.entry_kind !== 'crystallization') {
    throw new WorldValidationError([
      {
        path: `${sourceLabel}.entry.entry_kind`,
        code: 'CROSS_FIELD_INVARIANT',
        message: 'Memory record cannot carry an override/ripple overlay entry',
      },
    ]);
  }

  // Never trust embedded IDs; bind strictly to the real returned PCM record ID.
  const clean = deepCloneJson(entry) as unknown as Record<string, unknown>;
  delete clean['decision_id'];
  delete clean['memory_id'];
  delete clean['receipt_id'];

  if (expectedRecordKind === 'decision') {
    clean['decision_id'] = recordId;
  } else {
    clean['memory_id'] = recordId;
  }

  return deepFreeze(clean as unknown as CurrentReportEntry);
}

function compareEntries(a: CurrentReportEntry, b: CurrentReportEntry): number {
  if (a.turn !== b.turn) return a.turn - b.turn;
  if (a.timestamp < b.timestamp) return -1;
  if (a.timestamp > b.timestamp) return 1;
  if (a.entry_id < b.entry_id) return -1;
  if (a.entry_id > b.entry_id) return 1;
  return 0;
}

function topoSortEntries(entries: readonly CurrentReportEntry[]): CurrentReportEntry[] {
  const byId = new Map<string, CurrentReportEntry>();
  for (const entry of entries) {
    if (byId.has(entry.entry_id)) {
      throw new WorldValidationError([
        {
          path: 'rehydrate.entries',
          code: 'DUPLICATE_VALUE',
          message: `Duplicate entry_id "${entry.entry_id}" encountered during PCM rehydration`,
        },
      ]);
    }
    byId.set(entry.entry_id, entry);
  }

  const inDegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const entry of entries) {
    inDegree.set(entry.entry_id, 0);
    children.set(entry.entry_id, []);
  }

  for (const entry of entries) {
    const parentId =
      entry.supersedes_entry_id !== undefined && entry.supersedes_entry_id !== null
        ? entry.supersedes_entry_id
        : null;
    if (parentId !== null) {
      if (!byId.has(parentId)) {
        throw new WorldValidationError([
          {
            path: `rehydrate.${entry.entry_id}.supersedes_entry_id`,
            code: 'CROSS_FIELD_INVARIANT',
            message: `Missing superseded parent entry "${parentId}" during PCM rehydration`,
          },
        ]);
      }
      inDegree.set(entry.entry_id, (inDegree.get(entry.entry_id) ?? 0) + 1);
      children.get(parentId)!.push(entry.entry_id);
    }
  }

  const ready: CurrentReportEntry[] = [];
  for (const entry of entries) {
    if (inDegree.get(entry.entry_id) === 0) {
      ready.push(entry);
    }
  }
  ready.sort(compareEntries);

  const ordered: CurrentReportEntry[] = [];
  while (ready.length > 0) {
    const next = ready.shift()!;
    ordered.push(next);
    const nextChildren = children.get(next.entry_id) ?? [];
    let added = false;
    for (const childId of nextChildren) {
      const remaining = (inDegree.get(childId) ?? 0) - 1;
      inDegree.set(childId, remaining);
      if (remaining === 0) {
        ready.push(byId.get(childId)!);
        added = true;
      }
    }
    if (added) {
      ready.sort(compareEntries);
    }
  }

  if (ordered.length !== entries.length) {
    throw new WorldValidationError([
      {
        path: 'rehydrate.entries',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'Cycle detected in supersedes_entry_id lineage during PCM rehydration',
      },
    ]);
  }

  return ordered;
}

/**
 * Cold-start rehydration: rebuilds a validated, deeply frozen `CurrentReport`
 * strictly from persisted `zylo_overlay_v1` PCM records (matching the given
 * `BaseMap`'s `project_id`, `base_map_id`, and `base_map_version`).
 *
 * - Fetches `override`/`ripple` decisions when `task_id` is supplied.
 * - Always fetches project-scoped `crystallization` memories tagged
 *   `zylo_current_report`.
 * - Topologically orders superseding chains (tie-broken by `turn`, `timestamp`,
 *   `entry_id`) and replays every entry through `appendOverlayEntry`.
 * - Auto-paginates PCM v4 queries (per-request `limit` capped at 100) with an
 *   offset loop and a `ZYLO_PCM_MAX_PAGES` safety guard so overlays larger
 *   than a single page are fully recovered.
 */
export async function rehydrateCurrentReportFromPcm(
  params: RehydrateCurrentReportParams,
): Promise<CurrentReport> {
  assertBaseMapImmutable(params.baseMap);
  const limit = params.limit ?? DEFAULT_REHYDRATE_LIMIT;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new WorldValidationError([
      {
        path: 'limit',
        code: 'OUT_OF_RANGE',
        message: 'limit must be an integer between 1 and 100 (PCM v4 page maximum)',
      },
    ]);
  }

  const [decisions, memories] = await Promise.all([
    params.task_id
      ? fetchPagedAll(
          (_offset, pageSize) =>
            params.pcmStore.listDecisions({
              task_id: params.task_id!,
              limit: pageSize,
              offset: _offset,
            }),
          { pageSize: limit, maxPages: ZYLO_PCM_MAX_PAGES },
        )
      : Promise.resolve([]),
    fetchPagedAll(
      (offset, pageSize) =>
        params.pcmStore.searchMemories({
          project_id: params.baseMap.project_id,
          tag: ZYLO_OVERLAY_RECORD_TAG,
          limit: pageSize,
          offset,
        }),
      { pageSize: limit, maxPages: ZYLO_PCM_MAX_PAGES },
    ),
  ]);

  const recovered: CurrentReportEntry[] = [];

  for (const decision of decisions) {
    if (decision.project_id !== null && decision.project_id !== params.baseMap.project_id) {
      continue;
    }
    const parsed = parseOverlayEnvelope(
      decision.selection_basis,
      params.baseMap,
      `decision:${decision.id}`,
      'decision',
      decision.id,
    );
    if (parsed) {
      recovered.push(parsed);
    }
  }

  for (const memory of memories) {
    if (memory.status !== 'active') continue;
    if (memory.project_id !== params.baseMap.project_id) continue;
    const parsed = parseOverlayEnvelope(
      memory.content,
      params.baseMap,
      `memory:${memory.id}`,
      'memory',
      memory.id,
    );
    if (parsed) {
      recovered.push(parsed);
    }
  }

  const ordered = topoSortEntries(recovered);
  let report = createCurrentReport(params.baseMap);
  for (const entry of ordered) {
    report = appendOverlayEntry(report, params.baseMap, entry);
  }
  return report;
}
