import type { WorkingNoteTriageReport } from '../episodes/types.js';
import type { JsonValue, WorldDeltaEvent } from '../events/types.js';
import type { ZyloRulesetManifest } from '../manifest/types.js';
import { parseRulesetManifest } from '../manifest/validate.js';
import type { PcmReceiptRecord, PcmStore } from '../pcm/types.js';
import { assertBaseMapImmutable, findBaseMapPathConflict } from '../world/base-map.js';
import {
  commitOverlayEntry,
  getActiveCrystallizationByKey,
  validateCurrentReport,
} from '../world/overlay.js';
import {
  WorldValidationError,
  assertNoForbiddenKeys,
  canonicalizeKey,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  isPlainObject,
  isValidIsoUtcTimestamp,
  type WorldValidationIssue,
} from '../world/shared.js';
import type { BaseMap, CurrentReport, CurrentReportEntry } from '../world/types.js';
import {
  buildHandoffMemoryTags,
  loadActiveHandoffNotes,
  refreshHandoffWorkingNote,
  validateHandoffWorkingNote,
} from './ttl.js';
import type {
  StoredHandoffWorkingNote,
  TriageExecutionAction,
  TriageExecutionResult,
} from './types.js';

const TRIAGE_PARAMS_KEYS = new Set([
  'triage',
  'pcmStore',
  'baseMap',
  'currentReport',
  'manifest',
  'task_id',
  'session_id',
  'episode_id',
  'current_turn',
  'timestamp',
  'starting_sequence',
  'event_id_prefix',
  'note_records',
  'promote_values',
  'refresh_retained',
  'world_time',
  'model_id',
]);

const TRIAGE_REPORT_KEYS = new Set([
  'items',
  'expired_ids',
  'promotion_candidate_ids',
  'retained_ids',
]);

const TRIAGE_ITEM_KEYS = new Set([
  'note_id',
  'canonical_key',
  'action',
  'reason',
]);

export interface ExecuteWorkingNoteTriageParams {
  readonly triage: WorkingNoteTriageReport;
  readonly pcmStore: PcmStore;
  readonly baseMap: BaseMap;
  readonly currentReport: CurrentReport;
  readonly manifest: ZyloRulesetManifest;
  readonly task_id: string;
  readonly session_id: string;
  readonly episode_id: string;
  readonly current_turn: number;
  readonly timestamp: string;
  readonly starting_sequence: number;
  readonly event_id_prefix: string;
  readonly note_records?: readonly StoredHandoffWorkingNote[];
  readonly promote_values?: Readonly<Record<string, JsonValue>>;
  readonly refresh_retained?: boolean;
  readonly world_time?: string | null;
  readonly model_id?: string;
}

function validateTriageReport(triage: unknown): WorkingNoteTriageReport {
  if (!isPlainObject(triage)) {
    throw new WorldValidationError([
      { path: 'triage', code: 'INVALID_TYPE', message: 'Expected plain WorkingNoteTriageReport object' },
    ]);
  }
  const issues: WorldValidationIssue[] = [];
  checkAllowedKeys(triage, TRIAGE_REPORT_KEYS, 'triage', issues);
  if (!Array.isArray(triage['items'])) {
    issues.push({ path: 'triage.items', code: 'INVALID_TYPE', message: 'Expected triage.items array' });
  } else {
    for (let i = 0; i < triage['items'].length; i++) {
      const item = triage['items'][i];
      const prefix = `triage.items[${i}]`;
      if (!isPlainObject(item)) {
        issues.push({ path: prefix, code: 'INVALID_TYPE', message: 'Expected plain triage item object' });
        continue;
      }
      checkAllowedKeys(item, TRIAGE_ITEM_KEYS, prefix, issues);
      if (typeof item['note_id'] !== 'string' || item['note_id'].trim().length === 0) {
        issues.push({ path: `${prefix}.note_id`, code: 'EMPTY_STRING', message: 'Expected non-empty note_id' });
      }
      if (typeof item['canonical_key'] !== 'string' || item['canonical_key'].trim().length === 0) {
        issues.push({ path: `${prefix}.canonical_key`, code: 'EMPTY_STRING', message: 'Expected non-empty canonical_key' });
      }
      const action = item['action'];
      if (action !== 'expire' && action !== 'promote_to_current_report' && action !== 'retain') {
        issues.push({
          path: `${prefix}.action`,
          code: 'INVALID_ENUM',
          message: 'Expected expire, promote_to_current_report, or retain',
        });
      }
    }
  }
  if (issues.length > 0) throw new WorldValidationError(issues);
  return triage as unknown as WorkingNoteTriageReport;
}

/**
 * Executes `ac_4` Episode Close `working_note_triage` recommendations against
 * `PcmStore` and the `ac_3` `CurrentReport` overlay idempotently and
 * non-destructively:
 * - `expire`: soft-archives fleeting notes in `PcmStore`.
 * - `promote_to_current_report`: commits a validated `crystallization` entry
 *   (preserving `epistemic_status`, `dual_projection` safety, and source
 *   `working_note` lineage, refusing to overwrite Base Map canon) and
 *   soft-archives the consumed note with `superseded_by_entry_id`.
 * - `retain`: preserves active notes within TTL (optionally refreshing TTL
 *   from `manifest.handoff_note_ttl_turns` when `refresh_retained === true`).
 */
export async function executeWorkingNoteTriage(
  params: ExecuteWorkingNoteTriageParams,
): Promise<TriageExecutionResult> {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain ExecuteWorkingNoteTriageParams object' },
    ]);
  }
  const pIssues: WorldValidationIssue[] = [];
  checkAllowedKeys(params as unknown as Record<string, unknown>, TRIAGE_PARAMS_KEYS, 'params', pIssues);
  if (pIssues.length > 0) throw new WorldValidationError(pIssues);

  assertBaseMapImmutable(params.baseMap);
  const manifest = parseRulesetManifest(params.manifest);
  const reportRes = validateCurrentReport(params.currentReport);
  if (!reportRes.ok) throw new WorldValidationError(reportRes.issues);
  const triage = validateTriageReport(params.triage);

  if (!isValidIsoUtcTimestamp(params.timestamp)) {
    throw new WorldValidationError([
      { path: 'timestamp', code: 'INVALID_TIMESTAMP', message: 'Expected valid ISO 8601 UTC timestamp' },
    ]);
  }
  if (!Number.isSafeInteger(params.current_turn) || params.current_turn < 0) {
    throw new WorldValidationError([
      { path: 'current_turn', code: 'OUT_OF_RANGE', message: 'current_turn must be safe integer >= 0' },
    ]);
  }
  if (!Number.isSafeInteger(params.starting_sequence) || params.starting_sequence < 0) {
    throw new WorldValidationError([
      { path: 'starting_sequence', code: 'OUT_OF_RANGE', message: 'starting_sequence must be safe integer >= 0' },
    ]);
  }
  if (params.promote_values !== undefined) {
    if (!isPlainObject(params.promote_values)) {
      throw new WorldValidationError([
        { path: 'promote_values', code: 'INVALID_TYPE', message: 'Expected plain promote_values map' },
      ]);
    }
    assertNoForbiddenKeys(params.promote_values, 'promote_values');
  }

  const baseSnapshot = params.baseMap;
  if (
    reportRes.value.project_id !== baseSnapshot.project_id ||
    reportRes.value.base_map_id !== baseSnapshot.base_map_id ||
    reportRes.value.base_map_version !== baseSnapshot.version
  ) {
    throw new WorldValidationError([
      {
        path: 'currentReport',
        code: 'SCOPE_MISMATCH',
        message: 'CurrentReport does not match BaseMap project/id/version',
      },
    ]);
  }

  let loadedRecords: readonly StoredHandoffWorkingNote[];
  if (params.note_records !== undefined) {
    if (!Array.isArray(params.note_records)) {
      throw new WorldValidationError([
        { path: 'note_records', code: 'INVALID_TYPE', message: 'Expected note_records array' },
      ]);
    }
    const validated: StoredHandoffWorkingNote[] = [];
    for (let i = 0; i < params.note_records.length; i++) {
      const rec = params.note_records[i];
      const prefix = `note_records[${i}]`;
      if (!isPlainObject(rec)) {
        throw new WorldValidationError([
          { path: prefix, code: 'INVALID_TYPE', message: 'Expected plain StoredHandoffWorkingNote object' },
        ]);
      }
      const rIssues: WorldValidationIssue[] = [];
      checkAllowedKeys(rec, new Set(['memory_id', 'version', 'status', 'note']), prefix, rIssues);
      if (typeof rec['memory_id'] !== 'string' || rec['memory_id'].trim().length === 0) {
        rIssues.push({ path: `${prefix}.memory_id`, code: 'EMPTY_STRING', message: 'Expected non-empty memory_id' });
      }
      if (typeof rec['version'] !== 'number' || !Number.isSafeInteger(rec['version']) || rec['version'] < 1) {
        rIssues.push({ path: `${prefix}.version`, code: 'OUT_OF_RANGE', message: 'Expected integer version >= 1' });
      }
      if (rec['status'] !== 'active' && rec['status'] !== 'archived') {
        rIssues.push({ path: `${prefix}.status`, code: 'INVALID_ENUM', message: 'Expected active or archived' });
      }
      const nRes = validateHandoffWorkingNote(rec['note'], `${prefix}.note`);
      if (!nRes.ok) {
        rIssues.push(...nRes.issues);
      } else if (nRes.value.project_id !== baseSnapshot.project_id) {
        rIssues.push({
          path: `${prefix}.note.project_id`,
          code: 'SCOPE_MISMATCH',
          message: `Handoff note project_id "${nRes.value.project_id}" does not match BaseMap "${baseSnapshot.project_id}"`,
        });
      }
      if (rIssues.length > 0) throw new WorldValidationError(rIssues);
      validated.push({
        memory_id: rec['memory_id'] as string,
        version: rec['version'] as number,
        status: rec['status'] as 'active' | 'archived',
        note: nRes.ok ? nRes.value : (rec['note'] as StoredHandoffWorkingNote['note']),
      });
    }
    loadedRecords = validated;
  } else {
    loadedRecords = await loadActiveHandoffNotes({
      pcmStore: params.pcmStore,
      project_id: params.baseMap.project_id,
      task_id: params.task_id,
      include_expired: true,
    });
  }

  const byMemoryId = new Map<string, StoredHandoffWorkingNote>();
  const byHandoffId = new Map<string, StoredHandoffWorkingNote>();
  for (const rec of loadedRecords) {
    byMemoryId.set(rec.memory_id, rec);
    byHandoffId.set(rec.note.handoff_id, rec);
  }

  let report = reportRes.value;
  let seq = params.starting_sequence;
  const actions: TriageExecutionAction[] = [];
  const archivedIds: string[] = [];
  const promotedIds: string[] = [];
  const retainedIds: string[] = [];
  const worldDeltaEvents: WorldDeltaEvent[] = [];
  const receipts: PcmReceiptRecord[] = [];
  const handledMemoryIds = new Set<string>();

  for (const item of triage.items) {
    const stored = byMemoryId.get(item.note_id) ?? byHandoffId.get(item.note_id) ?? null;
    if (!stored) {
      actions.push({
        note_id: item.note_id,
        memory_id: null,
        canonical_key: item.canonical_key,
        action: item.action,
        status: 'skipped_missing',
        reason: `No active handoff working_note found for "${item.note_id}".`,
      });
      continue;
    }

    if (stored.status === 'archived' || handledMemoryIds.has(stored.memory_id)) {
      actions.push({
        note_id: item.note_id,
        memory_id: stored.memory_id,
        canonical_key: item.canonical_key,
        action: item.action,
        status: 'skipped_already_handled',
        reason: `Working note "${stored.memory_id}" was already archived/processed.`,
      });
      continue;
    }

    if (item.action === 'expire') {
      const archived = await params.pcmStore.updateMemory({
        id: stored.memory_id,
        expected_version: stored.version,
        status: 'archived',
        idempotency_key: `zylo:triage_expire:${baseSnapshot.project_id}:${stored.memory_id}:v${stored.version}`,
        change_summary: `Episode Close triage expired working_note ${stored.note.handoff_id}: ${item.reason}`,
      });
      handledMemoryIds.add(stored.memory_id);
      archivedIds.push(stored.memory_id);
      receipts.push(archived.receipt);
      actions.push({
        note_id: item.note_id,
        memory_id: stored.memory_id,
        canonical_key: item.canonical_key,
        action: 'expire',
        status: 'applied',
        receipt_id: archived.receipt.id,
        reason: item.reason,
      });
      continue;
    }

    if (item.action === 'retain') {
      const isExpired = params.current_turn >= stored.note.expires_at_turn;
      if (isExpired && params.refresh_retained !== true) {
        throw new WorldValidationError([
          {
            path: `triage.${item.note_id}`,
            code: 'CROSS_FIELD_INVARIANT',
            message: `Cannot retain expired working_note "${stored.memory_id}" (turn ${params.current_turn} >= expires_at_turn ${stored.note.expires_at_turn}) without refresh_retained=true`,
          },
        ]);
      }

      if (params.refresh_retained === true) {
        const refreshed = refreshHandoffWorkingNote(
          stored.note,
          params.current_turn,
          manifest.handoff_note_ttl_turns,
        );
        const updated = await params.pcmStore.updateMemory({
          id: stored.memory_id,
          expected_version: stored.version,
          content: JSON.stringify(refreshed),
          tags: buildHandoffMemoryTags(refreshed),
          idempotency_key: `zylo:triage_retain:${baseSnapshot.project_id}:${stored.memory_id}:v${stored.version}:t${params.current_turn}`,
          change_summary: `Refresh retained working_note ${refreshed.handoff_id} ttl=${refreshed.ttl_turns} (expires_at_turn=${refreshed.expires_at_turn})`,
        });
        receipts.push(updated.receipt);
        actions.push({
          note_id: item.note_id,
          memory_id: stored.memory_id,
          canonical_key: item.canonical_key,
          action: 'retain',
          status: 'applied',
          receipt_id: updated.receipt.id,
          reason: `Refreshed TTL to turn ${refreshed.expires_at_turn}.`,
        });
      } else {
        actions.push({
          note_id: item.note_id,
          memory_id: stored.memory_id,
          canonical_key: item.canonical_key,
          action: 'retain',
          status: 'applied',
          reason: `Retained active note within TTL (expires_at_turn=${stored.note.expires_at_turn}).`,
        });
      }
      handledMemoryIds.add(stored.memory_id);
      retainedIds.push(stored.memory_id);
      continue;
    }

    // action === 'promote_to_current_report'
    const normalizedKey = canonicalizeKey(stored.note.canonical_key ?? item.canonical_key);
    const targetPath = stored.note.target_path ?? normalizedKey;

    const baseConflict = findBaseMapPathConflict(baseSnapshot, targetPath);
    if (baseConflict) {
      throw new WorldValidationError([
        {
          path: `triage.${item.note_id}.target_path`,
          code: baseConflict.code,
          message: baseConflict.message,
        },
      ]);
    }

    const existing = getActiveCrystallizationByKey(report.entries, normalizedKey);
    if (existing) {
      const supersededContent = JSON.stringify({
        ...deepCloneJson(stored.note),
        superseded_by_entry_id: existing.entry_id,
      });
      const archived = await params.pcmStore.updateMemory({
        id: stored.memory_id,
        expected_version: stored.version,
        content: supersededContent,
        status: 'archived',
        idempotency_key: `zylo:triage_dedup:${baseSnapshot.project_id}:${stored.memory_id}:v${stored.version}`,
        change_summary: `Archived consumed working_note ${stored.note.handoff_id}; canonical_key already crystallized as ${existing.entry_id}`,
      });
      handledMemoryIds.add(stored.memory_id);
      archivedIds.push(stored.memory_id);
      receipts.push(archived.receipt);
      actions.push({
        note_id: item.note_id,
        memory_id: stored.memory_id,
        canonical_key: normalizedKey,
        action: 'promote_to_current_report',
        status: 'skipped_already_handled',
        entry_id: existing.entry_id,
        receipt_id: archived.receipt.id,
        reason: `Canonical key "${normalizedKey}" already crystallized as "${existing.entry_id}".`,
      });
      continue;
    }

    const promoteValue: JsonValue =
      params.promote_values !== undefined && Object.prototype.hasOwnProperty.call(params.promote_values, item.note_id)
        ? deepCloneJson(params.promote_values[item.note_id]!)
        : stored.note.dual_projection !== undefined
          ? (deepCloneJson(stored.note.dual_projection) as unknown as JsonValue)
          : stored.note.subtext_summary;

    const entryId = `cr_promo_${stored.note.handoff_id}`;
    const entry: CurrentReportEntry = {
      entry_id: entryId,
      canonical_key: normalizedKey,
      entry_kind: 'crystallization',
      category: stored.note.category ?? 'personal',
      link: { kind: 'world_gap', gap_key: `gap_${normalizedKey}` },
      target_path: targetPath,
      operation: 'set',
      previous_value: null,
      new_value: promoteValue,
      canon_basis: 'gap_crystallized',
      // Preserve source epistemic provenance; never silently promote unconfirmed claims to confirmed_fact.
      epistemic_status: stored.note.epistemic_status ?? 'model_claim',
      relevance_reason: `Promoted from working_note ${stored.memory_id} (${stored.note.handoff_id}): ${item.reason}`,
      episode_id: params.episode_id,
      turn: params.current_turn,
      timestamp: params.timestamp,
      ...(stored.note.repeat_count !== undefined ? { mention_count: stored.note.repeat_count } : {}),
    };

    const committed = await commitOverlayEntry({
      pcmStore: params.pcmStore,
      baseMap: baseSnapshot,
      report,
      entry,
      task_id: params.task_id,
      session_id: params.session_id,
      event_id: `${params.event_id_prefix}_${seq}`,
      sequence: seq,
      ...(params.world_time !== undefined ? { world_time: params.world_time } : {}),
      ...(params.model_id !== undefined ? { model_id: params.model_id } : {}),
    });
    seq += 1;
    report = committed.report;
    worldDeltaEvents.push(committed.world_delta_event);
    promotedIds.push(entryId);
    receipts.push(committed.receipt);

    const archivedContent = JSON.stringify({
      ...deepCloneJson(stored.note),
      superseded_by_entry_id: entryId,
    });
    const archived = await params.pcmStore.updateMemory({
      id: stored.memory_id,
      expected_version: stored.version,
      content: archivedContent,
      status: 'archived',
      idempotency_key: `zylo:triage_promote_archive:${baseSnapshot.project_id}:${stored.memory_id}:v${stored.version}`,
      change_summary: `Superseded promoted working_note ${stored.note.handoff_id} -> Current Report ${entryId}`,
    });
    handledMemoryIds.add(stored.memory_id);
    archivedIds.push(stored.memory_id);
    receipts.push(archived.receipt);

    actions.push({
      note_id: item.note_id,
      memory_id: stored.memory_id,
      canonical_key: normalizedKey,
      action: 'promote_to_current_report',
      status: 'applied',
      entry_id: entryId,
      receipt_id: committed.receipt.id,
      reason: `Promoted to Current Report (${entryId}) and soft-archived source working_note.`,
    });
  }

  return deepFreeze({
    report,
    actions,
    archived_memory_ids: archivedIds,
    promoted_entry_ids: promotedIds,
    retained_memory_ids: retainedIds,
    world_delta_events: worldDeltaEvents,
    receipts,
    base_map_mutated: false,
  });
}
