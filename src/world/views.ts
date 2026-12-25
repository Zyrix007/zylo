import type { PcmStore } from '../pcm/types.js';
import { mergeEffectiveWorldState } from './merge.js';
import { deepCloneJson, deepFreeze, fetchPagedAll, isPlainObject, ZYLO_PCM_MAX_PAGES } from './shared.js';
import {
  ZYLO_OVERLAY_CATEGORIES,
  type BaseMap,
  type CurrentReport,
  type CurrentReportEntry,
  type EffectiveWorldEntry,
  type EffectiveWorldState,
  type LineageDiffRecord,
  type OverlayCategory,
  type PendingWorkingNoteView,
} from './types.js';

const CATEGORY_SET = new Set<string>(ZYLO_OVERLAY_CATEGORIES);

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Returns all active Base Map divergences (`override` and `ripple` entries)
 * sorted deterministically by `target_path`, ready for `ac_4`/`ac_5` consumers.
 */
export function getActiveDivergences(
  effectiveState: EffectiveWorldState,
): readonly EffectiveWorldEntry[] {
  const results: EffectiveWorldEntry[] = [];
  for (const entry of Object.values(effectiveState.entries)) {
    if (entry.lineage === 'override' || entry.lineage === 'ripple') {
      results.push(deepCloneJson(entry));
    }
  }
  results.sort((a, b) => compareStrings(a.target_path, b.target_path));
  return deepFreeze(results);
}

/**
 * Returns all active crystallized `world_gap` entries sorted deterministically
 * by `target_path`, ready for `ac_4`/`ac_5` consumers.
 */
export function getActiveCrystallizations(
  effectiveState: EffectiveWorldState,
): readonly EffectiveWorldEntry[] {
  const results: EffectiveWorldEntry[] = [];
  for (const entry of Object.values(effectiveState.entries)) {
    if (entry.lineage === 'crystallized') {
      results.push(deepCloneJson(entry));
    }
  }
  results.sort((a, b) => compareStrings(a.target_path, b.target_path));
  return deepFreeze(results);
}

/**
 * Produces deterministic per-path lineage diffs comparing immutable Base Map
 * truth against Current Report chains, including explicitly superseded entry IDs.
 */
export function getLineageDiffs(
  baseMap: BaseMap,
  report: CurrentReport,
): readonly LineageDiffRecord[] {
  const effective = mergeEffectiveWorldState(baseMap, report);

  const chainsByPath = new Map<string, CurrentReportEntry[]>();
  const globallySuperseded = new Set<string>();
  for (const entry of report.entries) {
    const bucket = chainsByPath.get(entry.target_path) ?? [];
    bucket.push(deepCloneJson(entry));
    chainsByPath.set(entry.target_path, bucket);
    if (entry.supersedes_entry_id !== undefined && entry.supersedes_entry_id !== null) {
      globallySuperseded.add(entry.supersedes_entry_id);
    }
  }

  const paths = [...chainsByPath.keys()].sort(compareStrings);
  const diffs: LineageDiffRecord[] = [];
  for (const targetPath of paths) {
    const effectiveEntry = effective.entries[targetPath];
    const chain = chainsByPath.get(targetPath)!;
    if (!effectiveEntry) continue;
    const supersededIds = chain
      .map((item) => item.entry_id)
      .filter((id) => globallySuperseded.has(id));

    diffs.push({
      target_path: targetPath,
      lineage: effectiveEntry.lineage,
      base_node_id: effectiveEntry.base_node_id,
      base_value: deepCloneJson(effectiveEntry.base_value),
      current_value: deepCloneJson(effectiveEntry.value),
      active_entry_id: effectiveEntry.active_entry_id,
      epistemic_status: effectiveEntry.epistemic_status,
      canon_basis: effectiveEntry.canon_basis,
      superseded_entry_ids: supersededIds,
      chain,
    });
  }

  return deepFreeze(diffs);
}

export interface GetPendingWorkingNotesParams {
  readonly pcmStore: PcmStore;
  readonly project_id: string;
  readonly task_id?: string;
  readonly currentReport?: CurrentReport;
  readonly include_expired?: boolean;
  readonly limit?: number;
}

function parseIntTag(tags: readonly string[], prefix: string): number | null {
  for (const tag of tags) {
    if (tag.startsWith(prefix)) {
      const raw = tag.slice(prefix.length);
      if (/^\d+$/.test(raw)) {
        const num = Number(raw);
        if (Number.isSafeInteger(num)) {
          return num;
        }
      }
    }
  }
  return null;
}

/**
 * Lists buffered borderline crystallization candidates currently stored as
 * short-lived `working_note` memories, optionally filtering out keys already
 * promoted into `currentReport`.
 */
export async function getPendingWorkingNotes(
  params: GetPendingWorkingNotesParams,
): Promise<readonly PendingWorkingNoteView[]> {
  const crystallizedKeys = new Set<string>();
  if (params.currentReport) {
    for (const entry of params.currentReport.entries) {
      if (entry.entry_kind === 'crystallization') {
        crystallizedKeys.add(entry.canonical_key);
      }
    }
  }

  const limit = params.limit ?? 100;
  const memories = await fetchPagedAll(
    (offset, pageSize) =>
      params.pcmStore.searchMemories({
        project_id: params.project_id,
        ...(params.task_id ? { task_id: params.task_id } : {}),
        type: 'working_note',
        tag: 'crystallization_buffer',
        ...(params.include_expired !== undefined ? { include_expired: params.include_expired } : {}),
        limit: pageSize,
        offset,
      }),
    { pageSize: limit, maxPages: ZYLO_PCM_MAX_PAGES },
  );

  const views: PendingWorkingNoteView[] = [];
  for (const memory of memories) {
    if (memory.status !== 'active') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(memory.content) as unknown;
    } catch {
      continue;
    }
    if (!isPlainObject(parsed) || parsed['zylo_buffer'] !== 'crystallization_working_note') {
      continue;
    }
    const canonicalKey = parsed['canonical_key'];
    const targetPath = parsed['target_path'];
    const category = parsed['category'];
    const relevanceReason = parsed['relevance_reason'];
    if (
      typeof canonicalKey !== 'string' ||
      typeof targetPath !== 'string' ||
      typeof category !== 'string' ||
      !CATEGORY_SET.has(category) ||
      typeof relevanceReason !== 'string'
    ) {
      continue;
    }
    if (crystallizedKeys.has(canonicalKey)) {
      continue;
    }

    views.push({
      memory_id: memory.id,
      canonical_key: canonicalKey,
      target_path: targetPath,
      category: category as OverlayCategory,
      value: deepCloneJson(parsed['value'] ?? null) as PendingWorkingNoteView['value'],
      relevance_reason: relevanceReason,
      ttl_turns: parseIntTag(memory.tags, 'ttl_turns:'),
      created_turn: parseIntTag(memory.tags, 'created_turn:'),
      created_at: memory.created_at,
      expires_at: memory.expires_at,
    });
  }

  views.sort((a, b) => {
    const byTime = compareStrings(a.created_at, b.created_at);
    return byTime !== 0 ? byTime : compareStrings(a.memory_id, b.memory_id);
  });

  return deepFreeze(views);
}
