import type { ZyloEvent } from '../events/types.js';
import {
  DEFAULT_DIFFICULTY_TIER,
  MAX_BLIND_WARNING_GATES,
  MIN_BLIND_WARNING_GATES,
  ZYLO_BLIND_REVEAL_TRIGGER_KINDS,
  type ZyloBlindModeConfig,
  type ZyloBlindRevealRule,
  type ZyloBlindWarningGate,
  type ZyloDifficultyTier,
  type ZyloImmersionName,
  type ZyloRulesetManifest,
} from '../manifest/types.js';
import {
  TIER_TO_IMMERSION,
  getEffectiveDifficultyTier,
} from '../manifest/tiers.js';
import {
  BLIND_MODE_KEYS,
  BLIND_REVEAL_RULE_KEYS,
  BLIND_WARNING_GATE_KEYS,
  parseRulesetManifest,
} from '../manifest/validate.js';
import type { PcmDecisionRecord, PcmReceiptRecord, PcmStore } from '../pcm/types.js';
import {
  WorldValidationError,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  hasOwn,
  isPlainObject,
  joinPath,
  optionalNonEmptyString,
  optionalSafeInt,
  requireBoolean,
  requireEnum,
  requireNonEmptyString,
  requireSafeInt,
  type WorldValidationIssue,
} from './shared.js';
import type { BaseMap, CurrentReport, EffectiveWorldState } from './types.js';

export const DEFAULT_BLIND_TITLE = 'Untitled Spoiler-Free World' as const;
export const DEFAULT_BLIND_BLURB =
  'Spoiler-free mode is active. Discover this world and its history through play.' as const;
export const BLIND_MODE_NOTICE =
  'Canon details, receipts, internal IDs, and lock metadata are hidden in spoiler-free mode.' as const;
export const BLIND_GATE_RECORD_PREFIX = 'zylo:blind_gate:' as const;

export interface BlindModeStatus {
  readonly active: boolean;
  readonly source: 'creator' | 'player_opt_in' | 'none';
  readonly opt_in_blocked: boolean;
  readonly persist_on_export: boolean;
}

export interface BlindDiscoveredEntry {
  readonly label: string;
  readonly summary: string;
  readonly discovered_turn?: number;
}

/**
 * Safe player-facing Layer 2 gate status.
 * Intentionally exposes ONLY the single next unacknowledged step (never future
 * gates ahead of sequence and never receipt/decision IDs).
 */
export interface BlindPlayerGateStatus {
  readonly total_gates: number;
  readonly acknowledged_count: number;
  readonly unlocked: boolean;
  readonly next_gate: ZyloBlindWarningGate | null;
}

/**
 * Full Layer 2 gate acknowledgement progress tracked internally and audited via
 * PCM receipts. Never projected verbatim into `BlindPlayerWorldView`.
 */
export interface BlindGateProgress {
  readonly total_gates: number;
  readonly next_step_index: number | null;
  readonly acknowledged_gate_ids: readonly string[];
  readonly acknowledged_receipt_ids: readonly string[];
  readonly unlocked: boolean;
}

export interface BlindGateAuditEntry {
  readonly step_index: number;
  readonly gate_id: string;
  readonly title: string;
  readonly acknowledged: boolean;
  readonly receipt_id: string | null;
}

export interface BlindGateAuditView {
  readonly total_gates: number;
  readonly unlocked: boolean;
  readonly steps: readonly BlindGateAuditEntry[];
}

export interface AcknowledgeBlindGateParams {
  readonly pcmStore: PcmStore;
  readonly manifest: ZyloRulesetManifest;
  readonly progress: BlindGateProgress;
  readonly gate_id: string;
  readonly step_index: number;
  readonly project_id: string;
  readonly task_id: string;
  readonly state_version_observed?: number;
}

export interface AcknowledgeBlindGateResult {
  readonly progress: BlindGateProgress;
  readonly decision: PcmDecisionRecord;
  readonly receipt: PcmReceiptRecord;
  readonly unlocked: boolean;
  readonly remaining_gates: number;
}

export interface BlindRevealTriggerInput {
  readonly currentReport?: CurrentReport;
  readonly milestones?: readonly string[];
  readonly events?: readonly ZyloEvent[];
  readonly crystallizedKeys?: readonly string[];
  readonly crystallizedNodeIds?: readonly string[];
  readonly currentTurn?: number;
}

export interface BlindRevealEvaluationResult {
  readonly unlocked_entries: readonly BlindDiscoveredEntry[];
  readonly unlocked_reveal_ids: readonly string[];
  readonly newly_unlocked_ids: readonly string[];
  readonly locked_count: number;
  readonly total_rules: number;
}

/**
 * Strict spoiler-free player-facing projection (Layers 1–3).
 * Intentionally omits Base Map nodes/titles, raw canon values, previous values,
 * target paths, decision/memory/receipt IDs, counts of hidden divergences,
 * locked reveal rules, future warning gates, and lock file status.
 */
export interface BlindPlayerWorldView {
  readonly view_mode: 'blind_player';
  readonly blind_mode: true;
  readonly blind_source: 'creator' | 'player_opt_in';
  readonly title: string;
  readonly blurb: string;
  readonly difficulty_tier: ZyloDifficultyTier;
  readonly immersion_name: ZyloImmersionName;
  readonly receipts_visible: false;
  readonly lock_visible: false;
  readonly discovered_entries: readonly BlindDiscoveredEntry[];
  readonly gate_status?: BlindPlayerGateStatus;
  readonly notice: string;
}

export interface BlindProjectionOptions {
  readonly playerOptIn?: boolean;
  readonly overrideTitle?: string;
  readonly overrideBlurb?: string;
  readonly discoveredEntries?: readonly BlindDiscoveredEntry[];
  readonly gateProgress?: BlindGateProgress;
  readonly revealInput?: BlindRevealTriggerInput;
  readonly unlockedRevealIds?: readonly string[];
}

export interface ProjectBlindPlayerWorldViewParams extends BlindProjectionOptions {
  readonly manifest: ZyloRulesetManifest | null;
  /** Accepted so callers may pass full internal state safely; NEVER projected. */
  readonly baseMap?: BaseMap | null;
  /** Accepted so callers may pass full internal state safely; NEVER projected. */
  readonly currentReport?: CurrentReport | null;
  /** Accepted so callers may pass full internal state safely; NEVER projected. */
  readonly effectiveState?: EffectiveWorldState | null;
  /** Accepted so callers may pass full internal state safely; NEVER projected. */
  readonly receipts?: readonly unknown[];
  /** Accepted so callers may pass full internal state safely; NEVER projected. */
  readonly lockPresent?: boolean;
}

export interface BlindExportSnapshotInput<TManifest = ZyloRulesetManifest | null> {
  readonly format: 'zylo_fs_snapshot_v1';
  readonly exported_at: string;
  readonly manifest: TManifest;
  readonly base_map: BaseMap | null;
  readonly decisions: readonly unknown[];
  readonly memories: readonly unknown[];
  readonly episodes: readonly unknown[];
  readonly receipts: readonly unknown[];
}

export interface BlindExportOptions {
  readonly creatorUnlock?: boolean;
  readonly playerOptIn?: boolean;
  readonly gateProgress?: BlindGateProgress;
}

const DISCOVERED_ENTRY_KEYS = new Set(['label', 'summary', 'discovered_turn']);

function checkOptionalBoolean(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: WorldValidationIssue[],
): boolean | undefined {
  if (!hasOwn(obj, key)) return undefined;
  const value = obj[key];
  if (typeof value !== 'boolean') {
    issues.push({
      path: joinPath(basePath, key),
      code: 'INVALID_TYPE',
      message: 'Expected boolean',
    });
    return undefined;
  }
  return value;
}

function validateWarningGates(
  gatesRaw: unknown,
  issues: WorldValidationIssue[],
): readonly ZyloBlindWarningGate[] | undefined {
  if (gatesRaw === undefined) return undefined;
  if (!Array.isArray(gatesRaw)) {
    issues.push({
      path: 'blind_mode.warning_gates',
      code: 'INVALID_TYPE',
      message: 'Expected array of warning gate objects',
    });
    return undefined;
  }
  if (gatesRaw.length < MIN_BLIND_WARNING_GATES || gatesRaw.length > MAX_BLIND_WARNING_GATES) {
    issues.push({
      path: 'blind_mode.warning_gates',
      code: 'OUT_OF_RANGE',
      message: `warning_gates must contain between ${MIN_BLIND_WARNING_GATES} and ${MAX_BLIND_WARNING_GATES} sequential steps`,
    });
  }
  const seenIds = new Set<string>();
  const cleaned: ZyloBlindWarningGate[] = [];
  for (let i = 0; i < gatesRaw.length; i++) {
    const raw = gatesRaw[i];
    const gPath = `blind_mode.warning_gates[${i}]`;
    if (!isPlainObject(raw)) {
      issues.push({
        path: gPath,
        code: 'INVALID_TYPE',
        message: 'Expected plain warning gate object',
      });
      continue;
    }
    checkAllowedKeys(raw, BLIND_WARNING_GATE_KEYS, gPath, issues);
    const gateId = requireNonEmptyString(raw, 'gate_id', gPath, issues);
    if (gateId !== null) {
      if (seenIds.has(gateId)) {
        issues.push({
          path: `${gPath}.gate_id`,
          code: 'CROSS_FIELD_INVARIANT',
          message: `Duplicate gate_id "${gateId}"`,
        });
      }
      seenIds.add(gateId);
    }
    const step = requireSafeInt(raw, 'step_index', gPath, 1, issues);
    if (step !== null) {
      if (step > MAX_BLIND_WARNING_GATES) {
        issues.push({
          path: `${gPath}.step_index`,
          code: 'OUT_OF_RANGE',
          message: `step_index must be <= ${MAX_BLIND_WARNING_GATES}`,
        });
      } else if (step !== i + 1) {
        issues.push({
          path: `${gPath}.step_index`,
          code: 'CROSS_FIELD_INVARIANT',
          message: `warning_gates must be strictly sequential 1..${gatesRaw.length}; expected step_index ${i + 1}, got ${step}`,
        });
      }
    }
    const title = requireNonEmptyString(raw, 'title', gPath, issues);
    const warning = requireNonEmptyString(raw, 'warning', gPath, issues);
    optionalNonEmptyString(raw, 'acknowledge_label', gPath, issues);
    const ackLabel =
      typeof raw['acknowledge_label'] === 'string' ? raw['acknowledge_label'] : undefined;
    if (gateId !== null && step !== null && title !== null && warning !== null) {
      cleaned.push({
        gate_id: gateId,
        step_index: step,
        title,
        warning,
        ...(ackLabel !== undefined ? { acknowledge_label: ackLabel } : {}),
      });
    }
  }
  return cleaned;
}

function validateRevealRules(
  rulesRaw: unknown,
  issues: WorldValidationIssue[],
): readonly ZyloBlindRevealRule[] | undefined {
  if (rulesRaw === undefined) return undefined;
  if (!Array.isArray(rulesRaw)) {
    issues.push({
      path: 'blind_mode.reveal_rules',
      code: 'INVALID_TYPE',
      message: 'Expected array of reveal rule objects',
    });
    return undefined;
  }
  const seenIds = new Set<string>();
  const cleaned: ZyloBlindRevealRule[] = [];
  for (let i = 0; i < rulesRaw.length; i++) {
    const raw = rulesRaw[i];
    const rPath = `blind_mode.reveal_rules[${i}]`;
    if (!isPlainObject(raw)) {
      issues.push({
        path: rPath,
        code: 'INVALID_TYPE',
        message: 'Expected plain reveal rule object',
      });
      continue;
    }
    checkAllowedKeys(raw, BLIND_REVEAL_RULE_KEYS, rPath, issues);
    const revealId = requireNonEmptyString(raw, 'reveal_id', rPath, issues);
    if (revealId !== null) {
      if (seenIds.has(revealId)) {
        issues.push({
          path: `${rPath}.reveal_id`,
          code: 'CROSS_FIELD_INVARIANT',
          message: `Duplicate reveal_id "${revealId}"`,
        });
      }
      seenIds.add(revealId);
    }
    const triggerKind = requireEnum(
      raw,
      'trigger_kind',
      ZYLO_BLIND_REVEAL_TRIGGER_KINDS,
      rPath,
      issues,
    );
    const triggerRef = requireNonEmptyString(raw, 'trigger_ref', rPath, issues);
    const label = requireNonEmptyString(raw, 'label', rPath, issues);
    const summary = requireNonEmptyString(raw, 'summary', rPath, issues);
    optionalNonEmptyString(raw, 'target_path', rPath, issues);
    optionalNonEmptyString(raw, 'node_id', rPath, issues);
    const targetPath = typeof raw['target_path'] === 'string' ? raw['target_path'] : undefined;
    const nodeId = typeof raw['node_id'] === 'string' ? raw['node_id'] : undefined;
    if (
      revealId !== null &&
      triggerKind !== null &&
      triggerRef !== null &&
      label !== null &&
      summary !== null
    ) {
      cleaned.push({
        reveal_id: revealId,
        trigger_kind: triggerKind,
        trigger_ref: triggerRef,
        label,
        summary,
        ...(targetPath !== undefined ? { target_path: targetPath } : {}),
        ...(nodeId !== undefined ? { node_id: nodeId } : {}),
      });
    }
  }
  return cleaned;
}

/**
 * Creates and deeply freezes a validated 3-layer `ZyloBlindModeConfig` with safe
 * defaults resolved (`persist_on_export: true`, `allow_player_opt_in: true`).
 */
export function createBlindModeConfig(input: unknown): ZyloBlindModeConfig {
  const issues: WorldValidationIssue[] = [];
  if (!isPlainObject(input)) {
    throw new WorldValidationError([
      { path: 'blind_mode', code: 'INVALID_TYPE', message: 'Expected plain blind_mode object' },
    ]);
  }
  checkAllowedKeys(input, BLIND_MODE_KEYS, 'blind_mode', issues);
  requireBoolean(input, 'enabled', 'blind_mode', issues);
  optionalNonEmptyString(input, 'title', 'blind_mode', issues);
  optionalNonEmptyString(input, 'blurb', 'blind_mode', issues);
  const allowOptIn = checkOptionalBoolean(input, 'allow_player_opt_in', 'blind_mode', issues);
  const persistOnExport = checkOptionalBoolean(input, 'persist_on_export', 'blind_mode', issues);
  const warningGates = hasOwn(input, 'warning_gates')
    ? validateWarningGates(input['warning_gates'], issues)
    : undefined;
  const revealRules = hasOwn(input, 'reveal_rules')
    ? validateRevealRules(input['reveal_rules'], issues)
    : undefined;

  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }

  const title = typeof input['title'] === 'string' ? input['title'] : undefined;
  const blurb = typeof input['blurb'] === 'string' ? input['blurb'] : undefined;

  return deepFreeze({
    enabled: input['enabled'] as boolean,
    ...(title !== undefined ? { title } : {}),
    ...(blurb !== undefined ? { blurb } : {}),
    allow_player_opt_in: allowOptIn ?? true,
    persist_on_export: persistOnExport ?? true,
    ...(warningGates !== undefined ? { warning_gates: warningGates } : {}),
    ...(revealRules !== undefined ? { reveal_rules: revealRules } : {}),
  });
}

/**
 * Layer 1 (Choice): resolves whether Blind Mode is active for the current view/export.
 * - Creator-marked blind world (`manifest.blind_mode.enabled === true`): always active.
 * - Non-blind world with `playerOptIn: true`: active unless creator set
 *   `allow_player_opt_in: false`. Never mutates `manifest.json` or `BaseMap`.
 */
export function resolveBlindModeStatus(
  manifest: ZyloRulesetManifest | null | undefined,
  options?: { readonly playerOptIn?: boolean },
): BlindModeStatus {
  const cfg = manifest?.blind_mode ?? null;
  if (cfg?.enabled === true) {
    return deepFreeze({
      active: true,
      source: 'creator',
      opt_in_blocked: false,
      persist_on_export: cfg.persist_on_export !== false,
    });
  }
  if (options?.playerOptIn === true) {
    if (cfg?.allow_player_opt_in === false) {
      return deepFreeze({
        active: false,
        source: 'none',
        opt_in_blocked: true,
        persist_on_export: false,
      });
    }
    return deepFreeze({
      active: true,
      source: 'player_opt_in',
      opt_in_blocked: false,
      persist_on_export: true,
    });
  }
  return deepFreeze({
    active: false,
    source: 'none',
    opt_in_blocked: false,
    persist_on_export: false,
  });
}

export function isBlindModeActive(
  manifest: ZyloRulesetManifest | null | undefined,
  options?: { readonly playerOptIn?: boolean },
): boolean {
  return resolveBlindModeStatus(manifest, options).active;
}

/**
 * Layer 2 (Gates): initializes sequential warning-gate progress for a manifest.
 */
export function createBlindGateProgress(
  manifest: ZyloRulesetManifest | null | undefined,
): BlindGateProgress {
  const gates = manifest?.blind_mode?.warning_gates ?? [];
  return deepFreeze({
    total_gates: gates.length,
    next_step_index: gates.length > 0 ? 1 : null,
    acknowledged_gate_ids: [],
    acknowledged_receipt_ids: [],
    unlocked: false,
  });
}

/**
 * Validates that `progress` strictly matches all creator-defined warning gates
 * in exact sequence (`1..N`) and optionally checks every receipt ID exists in
 * the store's audit ledger (preventing spoofed in-memory unlocks).
 */
export function verifyBlindGateProgress(
  manifest: ZyloRulesetManifest | null | undefined,
  progress: BlindGateProgress | undefined,
  knownReceiptIds?: ReadonlySet<string>,
): { readonly ok: boolean; readonly code?: 'BLIND_GATE_LOCKED' | 'BLIND_GATE_RECEIPT_MISSING'; readonly message?: string } {
  const gates = manifest?.blind_mode?.warning_gates ?? [];
  if (gates.length === 0) {
    return { ok: true };
  }
  if (!progress || !isPlainObject(progress)) {
    return {
      ok: false,
      code: 'BLIND_GATE_LOCKED',
      message: `Blind Mode requires acknowledging all ${gates.length} sequential warning gates before lifting`,
    };
  }
  if (
    progress.unlocked !== true ||
    progress.total_gates !== gates.length ||
    !Array.isArray(progress.acknowledged_gate_ids) ||
    !Array.isArray(progress.acknowledged_receipt_ids) ||
    progress.acknowledged_gate_ids.length !== gates.length ||
    progress.acknowledged_receipt_ids.length !== gates.length
  ) {
    return {
      ok: false,
      code: 'BLIND_GATE_LOCKED',
      message: `Blind Mode soft lock active: ${progress.acknowledged_gate_ids?.length ?? 0}/${gates.length} warning gates acknowledged`,
    };
  }
  for (let i = 0; i < gates.length; i++) {
    const expected = gates[i]!;
    if (progress.acknowledged_gate_ids[i] !== expected.gate_id) {
      return {
        ok: false,
        code: 'BLIND_GATE_LOCKED',
        message: `Blind Mode gate sequence mismatch at step ${i + 1}: expected "${expected.gate_id}"`,
      };
    }
    const receiptId = progress.acknowledged_receipt_ids[i];
    if (typeof receiptId !== 'string' || receiptId.trim().length === 0) {
      return {
        ok: false,
        code: 'BLIND_GATE_RECEIPT_MISSING',
        message: `Missing receipt ID for warning gate "${expected.gate_id}" (step ${i + 1})`,
      };
    }
    if (knownReceiptIds && !knownReceiptIds.has(receiptId)) {
      return {
        ok: false,
        code: 'BLIND_GATE_RECEIPT_MISSING',
        message: `Receipt "${receiptId}" for warning gate "${expected.gate_id}" (step ${i + 1}) not found in audit receipts`,
      };
    }
  }
  return { ok: true };
}

/**
 * Layer 2 (Gates): acknowledges the next sequential creator warning gate IN ORDER
 * and records an auditable receipt in `PcmStore`. Out-of-order, unknown, or
 * duplicate acknowledgements throw with ZERO PCM writes.
 */
export async function acknowledgeBlindWarningGate(
  params: AcknowledgeBlindGateParams,
): Promise<AcknowledgeBlindGateResult> {
  const manifest = parseRulesetManifest(params.manifest);
  const gates = manifest.blind_mode?.warning_gates ?? [];
  if (gates.length === 0) {
    throw new WorldValidationError([
      {
        path: 'blind_mode.warning_gates',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'Manifest defines no sequential warning_gates to acknowledge',
      },
    ]);
  }
  if (!isPlainObject(params.progress)) {
    throw new WorldValidationError([
      { path: 'progress', code: 'INVALID_TYPE', message: 'Expected plain BlindGateProgress object' },
    ]);
  }
  if (params.progress.unlocked || params.progress.acknowledged_gate_ids.length >= gates.length) {
    throw new WorldValidationError([
      {
        path: 'gate_id',
        code: 'CROSS_FIELD_INVARIANT',
        message: `[DUPLICATE_GATE_ACK] All ${gates.length} warning gates are already acknowledged`,
      },
    ]);
  }
  const alreadyIdx = params.progress.acknowledged_gate_ids.indexOf(params.gate_id);
  if (alreadyIdx !== -1) {
    throw new WorldValidationError([
      {
        path: 'gate_id',
        code: 'CROSS_FIELD_INVARIANT',
        message: `[DUPLICATE_GATE_ACK] Warning gate "${params.gate_id}" was already acknowledged at step ${alreadyIdx + 1}`,
      },
    ]);
  }
  const expectedIndex = params.progress.acknowledged_gate_ids.length;
  const expectedGate = gates[expectedIndex]!;
  if (params.step_index !== expectedGate.step_index || params.gate_id !== expectedGate.gate_id) {
    throw new WorldValidationError([
      {
        path: 'step_index',
        code: 'CROSS_FIELD_INVARIANT',
        message: `[OUT_OF_ORDER_GATE] Must acknowledge step ${expectedGate.step_index} ("${expectedGate.gate_id}") before step ${params.step_index} ("${params.gate_id}")`,
      },
    ]);
  }

  const idemKey = `${BLIND_GATE_RECORD_PREFIX}${params.project_id}:${expectedGate.gate_id}:step_${expectedGate.step_index}`;
  const res = await params.pcmStore.appendDecision({
    task_id: params.task_id,
    project_id: params.project_id,
    state_version_observed: params.state_version_observed ?? 1,
    objective: `Acknowledge Blind Mode warning gate ${expectedGate.step_index}/${gates.length}: ${expectedGate.title}`,
    options: [
      { option_id: 'keep_blind', description: 'Keep Blind Mode active' },
      { option_id: 'acknowledge_gate', description: `Acknowledge step ${expectedGate.step_index}/${gates.length}` },
    ],
    chosen_option: 'acknowledge_gate',
    selection_basis: JSON.stringify({
      format: 'zylo_blind_gate_ack_v1',
      gate_id: expectedGate.gate_id,
      step_index: expectedGate.step_index,
      total_gates: gates.length,
    }),
    evidence_refs: [
      `blind_gate:${expectedGate.gate_id}`,
      `step:${expectedGate.step_index}/${gates.length}`,
    ],
    idempotency_key: idemKey,
    change_summary: `[blind_gate:${expectedGate.step_index}/${gates.length}] Acknowledged ${expectedGate.gate_id}`,
  });

  const nextGateIds = [...params.progress.acknowledged_gate_ids, expectedGate.gate_id];
  const nextReceiptIds = [...params.progress.acknowledged_receipt_ids, res.receipt.id];
  const unlocked = nextGateIds.length === gates.length;
  const nextProgress: BlindGateProgress = deepFreeze({
    total_gates: gates.length,
    next_step_index: unlocked ? null : nextGateIds.length + 1,
    acknowledged_gate_ids: nextGateIds,
    acknowledged_receipt_ids: nextReceiptIds,
    unlocked,
  });

  return deepFreeze({
    progress: nextProgress,
    decision: res.entity,
    receipt: res.receipt,
    unlocked,
    remaining_gates: gates.length - nextGateIds.length,
  });
}

/**
 * Rehydrates verified Layer 2 gate progress strictly from persisted PCM
 * decisions and audit receipts (cold-restart safe, tamper-resistant).
 */
export function deriveBlindGateProgressFromAudit(
  manifest: ZyloRulesetManifest | null | undefined,
  decisions: readonly PcmDecisionRecord[],
  receipts: readonly PcmReceiptRecord[],
): BlindGateProgress {
  const gates = manifest?.blind_mode?.warning_gates ?? [];
  if (gates.length === 0) {
    return createBlindGateProgress(manifest);
  }
  const receiptByDecisionId = new Map<string, PcmReceiptRecord>();
  for (const r of receipts) {
    if (r.outcome !== 'success') continue;
    for (const key of Object.keys(r.state_versions)) {
      if (key.startsWith('decision:')) {
        receiptByDecisionId.set(key.slice('decision:'.length), r);
      }
    }
  }

  const ackedByStep = new Map<number, { gate_id: string; receipt_id: string }>();
  for (const d of decisions) {
    if (d.chosen_option !== 'acknowledge_gate' || !d.selection_basis) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(d.selection_basis) as unknown;
    } catch {
      continue;
    }
    if (!isPlainObject(parsed) || parsed['format'] !== 'zylo_blind_gate_ack_v1') continue;
    const gateId = parsed['gate_id'];
    const stepIndex = parsed['step_index'];
    const totalGatesRecorded = parsed['total_gates'];
    if (
      typeof gateId !== 'string' ||
      typeof stepIndex !== 'number' ||
      !Number.isSafeInteger(stepIndex) ||
      stepIndex < 1 ||
      stepIndex > gates.length ||
      totalGatesRecorded !== gates.length
    ) {
      continue;
    }
    const rec = receiptByDecisionId.get(d.id);
    if (!rec) continue;
    const expected = gates[stepIndex - 1];
    if (expected && expected.gate_id === gateId && expected.step_index === stepIndex) {
      if (!ackedByStep.has(stepIndex)) {
        ackedByStep.set(stepIndex, { gate_id: gateId, receipt_id: rec.id });
      }
    }
  }

  const ackGateIds: string[] = [];
  const ackReceiptIds: string[] = [];
  for (let i = 0; i < gates.length; i++) {
    const entry = ackedByStep.get(i + 1);
    if (!entry) break;
    ackGateIds.push(entry.gate_id);
    ackReceiptIds.push(entry.receipt_id);
  }
  const unlocked = ackGateIds.length === gates.length;
  return deepFreeze({
    total_gates: gates.length,
    next_step_index: unlocked ? null : ackGateIds.length + 1,
    acknowledged_gate_ids: ackGateIds,
    acknowledged_receipt_ids: ackReceiptIds,
    unlocked,
  });
}

/**
 * Audit-only view of Layer 2 warning gates including receipt IDs.
 * Never pass this into `BlindPlayerWorldView`.
 */
export function getBlindGateAuditView(
  manifest: ZyloRulesetManifest | null | undefined,
  progress: BlindGateProgress,
): BlindGateAuditView {
  const gates = manifest?.blind_mode?.warning_gates ?? [];
  const steps: BlindGateAuditEntry[] = gates.map((gate, i) => {
    const acknowledged = progress.acknowledged_gate_ids[i] === gate.gate_id;
    return {
      step_index: gate.step_index,
      gate_id: gate.gate_id,
      title: gate.title,
      acknowledged,
      receipt_id: acknowledged ? (progress.acknowledged_receipt_ids[i] ?? null) : null,
    };
  });
  return deepFreeze({
    total_gates: gates.length,
    unlocked: verifyBlindGateProgress(manifest, progress).ok && gates.length > 0,
    steps,
  });
}

function buildPlayerGateStatus(
  manifest: ZyloRulesetManifest | null | undefined,
  progress: BlindGateProgress | undefined,
): BlindPlayerGateStatus | undefined {
  const gates = manifest?.blind_mode?.warning_gates;
  if (!gates || gates.length === 0) return undefined;
  const effective = progress ?? createBlindGateProgress(manifest);
  let ackCount = 0;
  for (let i = 0; i < gates.length; i++) {
    const expectedGate = gates[i]!;
    if (
      Array.isArray(effective.acknowledged_gate_ids) &&
      effective.acknowledged_gate_ids[i] === expectedGate.gate_id
    ) {
      ackCount += 1;
    } else {
      break;
    }
  }
  const unlocked = effective.unlocked === true && ackCount === gates.length;
  const nextGate = unlocked ? null : (gates[ackCount] ?? null);
  return deepFreeze({
    total_gates: gates.length,
    acknowledged_count: ackCount,
    unlocked,
    next_gate: nextGate ? deepCloneJson(nextGate) : null,
  });
}

function eventMatchesTrigger(event: ZyloEvent, triggerRef: string): boolean {
  if (event.event_id === triggerRef || event.type === triggerRef) return true;
  if (event.type === 'scene_change') {
    const sceneId = event.payload.to_scene_id;
    if (sceneId === triggerRef) return true;
  } else if (event.type === 'episode_closed') {
    if (event.payload.episode_id === triggerRef) return true;
  } else if (event.type === 'world_delta') {
    if (event.payload.target_path === triggerRef || event.payload.delta_id === triggerRef) {
      return true;
    }
  } else if (event.type === 'micro_checkpoint') {
    if (event.payload.checkpoint_id === triggerRef) return true;
  }
  return false;
}

/**
 * Layer 3 (Reveals): evaluates creator-authored reveal rules against live play
 * signals (crystallized entries, milestones, and emitted events). Locked rules
 * remain completely hidden; newly matching rules auto-unlock into safe
 * `{ label, summary, discovered_turn? }` entries with zero internal fields.
 */
export function evaluateBlindReveals(
  manifest: ZyloRulesetManifest | null | undefined,
  input: BlindRevealTriggerInput = {},
  alreadyUnlockedIds: readonly string[] = [],
): BlindRevealEvaluationResult {
  const rules = manifest?.blind_mode?.reveal_rules ?? [];
  if (rules.length === 0) {
    return deepFreeze({
      unlocked_entries: [],
      unlocked_reveal_ids: [],
      newly_unlocked_ids: [],
      locked_count: 0,
      total_rules: 0,
    });
  }

  const alreadySet = new Set(alreadyUnlockedIds);
  const crystalKeys = new Set<string>(input.crystallizedKeys ?? []);
  const crystalTurnByKey = new Map<string, number>();
  const crystalNodeIds = new Set<string>(input.crystallizedNodeIds ?? []);

  if (input.currentReport) {
    for (const entry of input.currentReport.entries) {
      if (entry.entry_kind !== 'crystallization') continue;
      crystalKeys.add(entry.canonical_key);
      crystalKeys.add(entry.target_path);
      crystalTurnByKey.set(entry.canonical_key, entry.turn);
      crystalTurnByKey.set(entry.target_path, entry.turn);
      if (entry.link.kind === 'world_gap') {
        crystalKeys.add(entry.link.gap_key);
        crystalTurnByKey.set(entry.link.gap_key, entry.turn);
      } else {
        crystalNodeIds.add(entry.link.node_id);
      }
    }
  }

  const milestoneSet = new Set<string>(input.milestones ?? []);
  const events = input.events ?? [];

  const unlockedEntries: BlindDiscoveredEntry[] = [];
  const unlockedIds: string[] = [];
  const newlyUnlockedIds: string[] = [];

  for (const rule of rules) {
    const wasUnlocked = alreadySet.has(rule.reveal_id);
    let matched = wasUnlocked;
    let discoveredTurn = input.currentTurn;

    if (!matched) {
      if (rule.trigger_kind === 'crystallization') {
        if (
          crystalKeys.has(rule.trigger_ref) ||
          (rule.target_path !== undefined && crystalKeys.has(rule.target_path)) ||
          (rule.node_id !== undefined && crystalNodeIds.has(rule.node_id))
        ) {
          matched = true;
          discoveredTurn =
            crystalTurnByKey.get(rule.trigger_ref) ??
            (rule.target_path !== undefined ? crystalTurnByKey.get(rule.target_path) : undefined) ??
            input.currentTurn;
        }
      } else if (rule.trigger_kind === 'milestone') {
        if (milestoneSet.has(rule.trigger_ref)) {
          matched = true;
        }
      } else if (rule.trigger_kind === 'event') {
        for (const ev of events) {
          if (eventMatchesTrigger(ev, rule.trigger_ref)) {
            matched = true;
            discoveredTurn = ev.turn;
            break;
          }
        }
      }
    }

    if (matched) {
      unlockedIds.push(rule.reveal_id);
      if (!wasUnlocked) {
        newlyUnlockedIds.push(rule.reveal_id);
      }
      unlockedEntries.push({
        label: rule.label,
        summary: rule.summary,
        ...(discoveredTurn !== undefined && Number.isSafeInteger(discoveredTurn) && discoveredTurn >= 0
          ? { discovered_turn: discoveredTurn }
          : {}),
      });
    }
  }

  return deepFreeze({
    unlocked_entries: unlockedEntries,
    unlocked_reveal_ids: unlockedIds,
    newly_unlocked_ids: newlyUnlockedIds,
    locked_count: rules.length - unlockedIds.length,
    total_rules: rules.length,
  });
}

function validateDiscoveredEntries(
  entries: readonly BlindDiscoveredEntry[] | undefined,
): readonly BlindDiscoveredEntry[] {
  if (entries === undefined) return [];
  if (!Array.isArray(entries)) {
    throw new WorldValidationError([
      {
        path: 'discoveredEntries',
        code: 'INVALID_TYPE',
        message: 'Expected array of BlindDiscoveredEntry objects',
      },
    ]);
  }
  const issues: WorldValidationIssue[] = [];
  const cleaned: BlindDiscoveredEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const raw = entries[i];
    const basePath = `discoveredEntries[${i}]`;
    if (!isPlainObject(raw)) {
      issues.push({
        path: basePath,
        code: 'INVALID_TYPE',
        message: 'Expected plain discovered entry object',
      });
      continue;
    }
    checkAllowedKeys(raw, DISCOVERED_ENTRY_KEYS, basePath, issues);
    const label = requireNonEmptyString(raw, 'label', basePath, issues);
    const summary = requireNonEmptyString(raw, 'summary', basePath, issues);
    optionalSafeInt(raw, 'discovered_turn', basePath, 0, issues);
    const turn = typeof raw['discovered_turn'] === 'number' ? raw['discovered_turn'] : undefined;
    if (label !== null && summary !== null) {
      cleaned.push({
        label,
        summary,
        ...(turn !== undefined ? { discovered_turn: turn } : {}),
      });
    }
  }
  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }
  return cleaned;
}

function sanitizeSafeText(value: string | undefined, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

/**
 * Projects a strictly spoiler-free player-facing view across all 3 layers:
 * - Layer 1 (Choice): creator blind config or player opt-in.
 * - Layer 2 (Gates): shows only the next unacknowledged warning step (never receipts).
 * - Layer 3 (Reveals): auto-unlocks matching reveal rules from `revealInput` /
 *   `currentReport` while keeping all locked rules completely invisible.
 *
 * Security invariant: NEVER reads `manifest.name`, `manifest.description`,
 * `baseMap.title`, `baseMap.nodes`, `effectiveState`, `receipts`, or `lockPresent`
 * into the returned object.
 */
export function projectBlindPlayerWorldView(
  params: ProjectBlindPlayerWorldViewParams,
): BlindPlayerWorldView {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain params object' },
    ]);
  }
  const status = resolveBlindModeStatus(
    params.manifest,
    params.playerOptIn !== undefined ? { playerOptIn: params.playerOptIn } : undefined,
  );
  if (!status.active || status.source === 'none') {
    throw new WorldValidationError([
      {
        path: 'blind_mode',
        code: 'CROSS_FIELD_INVARIANT',
        message: status.opt_in_blocked
          ? 'Player blind-mode opt-in is disabled by creator manifest (allow_player_opt_in: false)'
          : 'Blind mode is not active for this manifest or projection request',
      },
    ]);
  }

  const tier = params.manifest
    ? getEffectiveDifficultyTier(params.manifest)
    : DEFAULT_DIFFICULTY_TIER;
  const cfg = params.manifest?.blind_mode ?? null;

  const title = sanitizeSafeText(
    cfg?.title ?? params.overrideTitle,
    DEFAULT_BLIND_TITLE,
  );
  const blurb = sanitizeSafeText(
    cfg?.blurb ?? params.overrideBlurb,
    DEFAULT_BLIND_BLURB,
  );

  const manualDiscovered = validateDiscoveredEntries(params.discoveredEntries);
  const effectiveRevealInput: BlindRevealTriggerInput =
    params.revealInput !== undefined
      ? {
          ...params.revealInput,
          ...(params.revealInput.currentReport === undefined && params.currentReport
            ? { currentReport: params.currentReport }
            : {}),
        }
      : params.currentReport
        ? { currentReport: params.currentReport }
        : {};
  const revealEval = evaluateBlindReveals(
    params.manifest,
    effectiveRevealInput,
    params.unlockedRevealIds,
  );

  // Merge manual discovered entries with auto-unlocked reveals without duplicates.
  const seenKey = new Set<string>();
  const combined: BlindDiscoveredEntry[] = [];
  for (const item of [...manualDiscovered, ...revealEval.unlocked_entries]) {
    const k = `${item.label}\0${item.summary}`;
    if (!seenKey.has(k)) {
      seenKey.add(k);
      combined.push(item);
    }
  }

  const gateStatus = buildPlayerGateStatus(params.manifest, params.gateProgress);

  return deepFreeze({
    view_mode: 'blind_player',
    blind_mode: true,
    blind_source: status.source,
    title,
    blurb,
    difficulty_tier: tier,
    immersion_name: TIER_TO_IMMERSION[tier],
    receipts_visible: false,
    lock_visible: false,
    discovered_entries: combined,
    ...(gateStatus !== undefined ? { gate_status: gateStatus } : {}),
    notice: BLIND_MODE_NOTICE,
  });
}

function buildRedactedManifest(
  manifest: ZyloRulesetManifest,
  blindView: BlindPlayerWorldView,
): ZyloRulesetManifest {
  const safeBlind: ZyloBlindModeConfig = {
    enabled: true,
    title: blindView.title,
    blurb: blindView.blurb,
    allow_player_opt_in: manifest.blind_mode?.allow_player_opt_in ?? true,
    persist_on_export: true,
    ...(manifest.blind_mode?.warning_gates !== undefined
      ? { warning_gates: deepCloneJson(manifest.blind_mode.warning_gates) }
      : {}),
    // Strip locked reveal_rules from exported blind manifests so rule triggers/summaries cannot leak!
  };
  const redacted: Record<string, unknown> = {
    schema_version: manifest.schema_version,
    stage: manifest.stage,
    gravity: manifest.gravity,
    ...(manifest.difficulty_tier !== undefined
      ? { difficulty_tier: manifest.difficulty_tier }
      : {}),
    ...(manifest.immersion_policy !== undefined
      ? { immersion_policy: deepCloneJson(manifest.immersion_policy) }
      : {}),
    blind_mode: safeBlind,
    source_and_depth: deepCloneJson(manifest.source_and_depth),
    crystallization: deepCloneJson(manifest.crystallization),
    micro_checkpoint_trigger: deepCloneJson(manifest.micro_checkpoint_trigger),
    handoff_note_ttl_turns: manifest.handoff_note_ttl_turns,
    world_clock_mode: manifest.world_clock_mode,
    narration_guardrails: deepCloneJson(manifest.narration_guardrails),
    style_module: null,
    boundary_analysis: deepCloneJson(manifest.boundary_analysis),
  };
  return parseRulesetManifest(redacted);
}

/**
 * Resolves export redaction across all 3 layers:
 * - Rejects contradictory `{ creatorUnlock: true, playerOptIn: true }`.
 * - If `creatorUnlock: true` AND manifest defines Layer 2 `warning_gates`,
 *   enforces the soft lock: ALL gates `1..N` must be acknowledged in order with
 *   valid receipts before lifting Blind Mode (`BLIND_GATE_LOCKED` /
 *   `BLIND_GATE_RECEIPT_MISSING`).
 * - Redacted exports persist `blind_mode.enabled: true` and strip `reveal_rules`,
 *   `base_map`, `decisions`, `memories`, `episodes`, `receipts`, `id`, `name`,
 *   `description`, and `style_module`.
 */
export function shouldRedactSnapshotForExport(
  manifest: ZyloRulesetManifest | null | undefined,
  options?: BlindExportOptions,
  knownReceiptIds?: ReadonlySet<string>,
): { readonly redact: boolean; readonly source: 'creator' | 'player_opt_in' | 'none' } {
  if (options?.creatorUnlock === true && options?.playerOptIn === true) {
    throw new WorldValidationError([
      {
        path: 'options',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'Cannot pass both creatorUnlock=true and playerOptIn=true',
      },
    ]);
  }
  if (options?.creatorUnlock === true) {
    const gateCheck = verifyBlindGateProgress(manifest, options.gateProgress, knownReceiptIds);
    if (!gateCheck.ok) {
      throw new WorldValidationError([
        {
          path: 'blind_mode.warning_gates',
          code: 'CROSS_FIELD_INVARIANT',
          message: `[${gateCheck.code}] ${gateCheck.message}`,
        },
      ]);
    }
    return { redact: false, source: 'none' };
  }
  const blindOpts =
    options?.playerOptIn !== undefined ? { playerOptIn: options.playerOptIn } : undefined;
  const status = resolveBlindModeStatus(manifest, blindOpts);
  if (status.opt_in_blocked) {
    throw new WorldValidationError([
      {
        path: 'blind_mode.allow_player_opt_in',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'Player blind-mode opt-in is disabled by creator manifest (allow_player_opt_in: false)',
      },
    ]);
  }
  if (!status.active) {
    return { redact: false, source: 'none' };
  }
  if (status.source === 'creator' && !status.persist_on_export && options?.playerOptIn !== true) {
    return { redact: false, source: 'none' };
  }
  return { redact: true, source: status.source };
}

export function projectBlindExportSnapshot<TSnapshot extends BlindExportSnapshotInput>(
  snapshot: TSnapshot,
  options?: BlindExportOptions,
): TSnapshot & {
  readonly blind_redacted?: true;
  readonly blind_projection?: BlindPlayerWorldView;
} {
  const knownReceiptIds = new Set<string>();
  for (const r of snapshot.receipts) {
    if (isPlainObject(r) && typeof r['id'] === 'string') {
      knownReceiptIds.add(r['id']);
    }
  }
  if (options?.creatorUnlock === true && options?.playerOptIn === true) {
    throw new WorldValidationError([
      {
        path: 'options',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'Cannot pass both creatorUnlock=true and playerOptIn=true',
      },
    ]);
  }
  let effectiveOptions: BlindExportOptions | undefined = options;
  if (options?.creatorUnlock === true) {
    const gates = snapshot.manifest?.blind_mode?.warning_gates ?? [];
    if (gates.length > 0) {
      const validDecisions = snapshot.decisions.filter(
        (d): d is PcmDecisionRecord =>
          isPlainObject(d) && typeof d['id'] === 'string',
      );
      const validReceipts = snapshot.receipts.filter(
        (r): r is PcmReceiptRecord =>
          isPlainObject(r) &&
          typeof r['id'] === 'string' &&
          typeof r['outcome'] === 'string' &&
          isPlainObject(r['state_versions']),
      );
      const auditProgress = deriveBlindGateProgressFromAudit(
        snapshot.manifest,
        validDecisions,
        validReceipts,
      );
      if (options.gateProgress !== undefined) {
        const providedCheck = verifyBlindGateProgress(
          snapshot.manifest,
          options.gateProgress,
          knownReceiptIds,
        );
        if (!providedCheck.ok) {
          throw new WorldValidationError([
            {
              path: 'blind_mode.warning_gates',
              code: 'CROSS_FIELD_INVARIANT',
              message: `[${providedCheck.code}] ${providedCheck.message}`,
            },
          ]);
        }
        // Verify each provided receipt actually corresponds to the audited gate decision at that step.
        for (let i = 0; i < gates.length; i++) {
          const auditReceiptId = auditProgress.acknowledged_receipt_ids[i];
          const providedReceiptId = options.gateProgress.acknowledged_receipt_ids[i];
          if (!auditReceiptId || auditReceiptId !== providedReceiptId) {
            throw new WorldValidationError([
              {
                path: 'blind_mode.warning_gates',
                code: 'CROSS_FIELD_INVARIANT',
                message: `[BLIND_GATE_RECEIPT_MISSING] Receipt "${providedReceiptId}" does not match an audited gate-ack decision for "${gates[i]!.gate_id}" (step ${i + 1})`,
              },
            ]);
          }
        }
      } else if (!auditProgress.unlocked) {
        throw new WorldValidationError([
          {
            path: 'blind_mode.warning_gates',
            code: 'CROSS_FIELD_INVARIANT',
            message: `[BLIND_GATE_LOCKED] Blind Mode soft lock active: ${auditProgress.acknowledged_gate_ids.length}/${gates.length} warning gates acknowledged`,
          },
        ]);
      } else {
        effectiveOptions = { ...options, gateProgress: auditProgress };
      }
    }
  }
  const decision = shouldRedactSnapshotForExport(snapshot.manifest, effectiveOptions, knownReceiptIds);
  if (!decision.redact) {
    return deepCloneJson(snapshot);
  }
  const blindView = projectBlindPlayerWorldView({
    manifest: snapshot.manifest,
    ...(options?.playerOptIn !== undefined ? { playerOptIn: options.playerOptIn } : {}),
    ...(options?.gateProgress !== undefined ? { gateProgress: options.gateProgress } : {}),
  });
  const redactedManifest = snapshot.manifest
    ? buildRedactedManifest(snapshot.manifest, blindView)
    : null;

  return deepFreeze({
    format: 'zylo_fs_snapshot_v1',
    exported_at: snapshot.exported_at,
    manifest: redactedManifest,
    base_map: null,
    decisions: [],
    memories: [],
    episodes: [],
    receipts: [],
    blind_redacted: true as const,
    blind_projection: blindView,
  }) as unknown as TSnapshot & {
    readonly blind_redacted?: true;
    readonly blind_projection?: BlindPlayerWorldView;
  };
}
