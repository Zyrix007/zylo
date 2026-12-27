import {
  PCM_MEMORY_SCOPES,
  PCM_MEMORY_TYPES,
  PCM_PRIVACY_CLASSIFICATIONS,
  PcmStoreError,
  type PcmDecisionInput,
  type PcmDecisionListParams,
  type PcmDecisionRecord,
  type PcmMemoryForgetInput,
  type PcmMemoryForgetResult,
  type PcmMemoryInput,
  type PcmMemoryRecord,
  type PcmMemoryScope,
  type PcmMemorySearchParams,
  type PcmMemoryUpdateInput,
  type PcmReceiptRecord,
  type PcmStore,
  type PcmWriteResult,
} from './types.js';
import { deepCloneJson, assertNoForbiddenKeys, isPlainObject } from '../world/shared.js';

export interface InMemoryPcmStoreOptions {
  readonly now?: () => string;
}

const FORBIDDEN_NAMESPACE_KEYS = new Set(['namespace', 'namespace_id']);

interface IdempotencyEntry {
  readonly operation: string;
  readonly payloadHash: string;
  readonly entityId: string;
  readonly response: PcmWriteResult<unknown>;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function assertCleanPayload(value: unknown, path: string): void {
  if (!isPlainObject(value)) {
    throw new PcmStoreError('INVALID_INPUT', `${path} must be a plain object`);
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_NAMESPACE_KEYS.has(key)) {
      throw new PcmStoreError(
        'NAMESPACE_MISMATCH',
        `Caller-supplied "${key}" is forbidden on PCM boundary`,
      );
    }
  }
  assertNoForbiddenKeys(value, path);
}

/**
 * Deterministic in-memory PcmStore mock for offline unit/CI tests.
 * Matches real PCM v4 semantics on:
 * - deep-clone isolation (zero mutation leaks),
 * - caller-supplied namespace rejection & prototype-pollution guards,
 * - cross-operation idempotency replay vs DUPLICATE_IDEMPOTENCY_KEY conflicts,
 * - optimistic concurrency VERSION_CONFLICT on expected_version mismatches,
 * - permanent memory forgetting purging storage, idempotency cache, and receipts.
 */
export class InMemoryPcmStore implements PcmStore {
  private readonly now: () => string;
  private lastTimestamp: string;
  private decisionSeq = 0;
  private memorySeq = 0;
  private receiptSeq = 0;

  private readonly decisions = new Map<string, PcmDecisionRecord>();
  private readonly memories = new Map<string, PcmMemoryRecord>();
  private readonly receipts: PcmReceiptRecord[] = [];
  private readonly idempotencyKeys = new Map<string, IdempotencyEntry>();

  constructor(options: InMemoryPcmStoreOptions = {}) {
    let tick = 0;
    this.now =
      options.now ??
      (() => {
        const ms = Date.UTC(2026, 11, 25, 0, 0, 0) + tick * 1000;
        tick += 1;
        return new Date(ms).toISOString();
      });
    this.lastTimestamp = new Date(Date.UTC(2026, 11, 25, 0, 0, 0)).toISOString();
  }

  private nextTimestamp(): string {
    const ts = this.now();
    this.lastTimestamp = ts;
    return ts;
  }

  private validateIdempotencyKey(key: unknown): string | undefined {
    if (key === undefined) return undefined;
    if (typeof key !== 'string' || key.trim().length === 0) {
      throw new PcmStoreError('INVALID_INPUT', 'idempotency_key must be a non-empty string');
    }
    return key;
  }

  private checkIdempotency<T>(
    key: string | undefined,
    operation: string,
    payload: unknown,
  ): PcmWriteResult<T> | null {
    if (!key) return null;
    const existing = this.idempotencyKeys.get(key);
    if (!existing) return null;
    const payloadHash = stableStringify(payload);
    if (existing.operation !== operation || existing.payloadHash !== payloadHash) {
      throw new PcmStoreError(
        'DUPLICATE_IDEMPOTENCY_KEY',
        `Idempotency key "${key}" was already used with a different operation or payload`,
      );
    }
    return {
      entity: deepCloneJson(existing.response.entity as T),
      receipt: deepCloneJson(existing.response.receipt),
      idempotent_replay: true,
    };
  }

  private recordIdempotency<T>(
    key: string | undefined,
    operation: string,
    payload: unknown,
    entityId: string,
    response: PcmWriteResult<T>,
  ): void {
    if (!key) return;
    this.idempotencyKeys.set(key, {
      operation,
      payloadHash: stableStringify(payload),
      entityId,
      response: deepCloneJson(response),
    });
  }

  async appendDecision(input: PcmDecisionInput): Promise<PcmWriteResult<PcmDecisionRecord>> {
    assertCleanPayload(input, 'decision');
    if (typeof input.task_id !== 'string' || input.task_id.trim().length === 0) {
      throw new PcmStoreError('INVALID_INPUT', 'task_id must be a non-empty string');
    }
    if (!Number.isSafeInteger(input.state_version_observed) || input.state_version_observed < 1) {
      throw new PcmStoreError('INVALID_INPUT', 'state_version_observed must be integer >= 1');
    }
    if (typeof input.objective !== 'string' || input.objective.trim().length === 0) {
      throw new PcmStoreError('INVALID_INPUT', 'objective must be a non-empty string');
    }
    if (!Array.isArray(input.options) || input.options.length === 0) {
      throw new PcmStoreError('INVALID_INPUT', 'options must be a non-empty array');
    }
    if (!input.options.some((opt) => opt.option_id === input.chosen_option)) {
      throw new PcmStoreError('INVALID_INPUT', 'chosen_option must match one of options[].option_id');
    }

    const idemKey = this.validateIdempotencyKey(input.idempotency_key);
    const replay = this.checkIdempotency<PcmDecisionRecord>(idemKey, 'decision_append', input);
    if (replay) return replay;

    this.decisionSeq += 1;
    const id = input.id ?? `dec_mock_${this.decisionSeq}`;
    if (this.decisions.has(id)) {
      throw new PcmStoreError('CONFLICT', `Decision "${id}" already exists`);
    }

    const timestamp = this.nextTimestamp();
    const record: PcmDecisionRecord = deepCloneJson({
      id,
      task_id: input.task_id,
      project_id: input.project_id ?? null,
      state_version_observed: input.state_version_observed,
      objective: input.objective,
      options: [...input.options],
      chosen_option: input.chosen_option,
      selection_basis: input.selection_basis ?? null,
      assessment_confidence: input.assessment_confidence ?? null,
      evidence_refs: input.evidence_refs ? [...input.evidence_refs] : [],
      created_at: timestamp,
    });

    this.receiptSeq += 1;
    const receipt: PcmReceiptRecord = {
      id: `rcpt_mock_${this.receiptSeq}`,
      event_type: 'decision.appended',
      operation: 'decision_append',
      timestamp,
      outcome: 'success',
      summary:
        typeof input.change_summary === 'string' && input.change_summary.trim().length > 0
          ? input.change_summary.trim()
          : `Appended decision ${id} (chosen=${input.chosen_option})`,
      project_id: record.project_id,
      task_id: record.task_id,
      idempotency_key: idemKey ?? null,
      state_versions: { [`decision:${id}`]: 1 },
    };

    this.decisions.set(id, record);
    this.receipts.push(receipt);

    const result: PcmWriteResult<PcmDecisionRecord> = {
      entity: record,
      receipt,
      idempotent_replay: false,
    };
    this.recordIdempotency(idemKey, 'decision_append', input, id, result);

    return deepCloneJson(result);
  }

  async listDecisions(params: PcmDecisionListParams): Promise<readonly PcmDecisionRecord[]> {
    assertCleanPayload(params, 'listDecisions');
    if (typeof params.task_id !== 'string' || params.task_id.trim().length === 0) {
      throw new PcmStoreError('INVALID_INPUT', 'task_id must be a non-empty string');
    }
    const limit = params.limit ?? 100;
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new PcmStoreError('INVALID_INPUT', 'limit must be integer >= 1');
    }

    const matches: PcmDecisionRecord[] = [];
    const offset = Math.max(0, params.offset ?? 0);
    let skipped = 0;
    for (const decision of this.decisions.values()) {
      if (decision.task_id !== params.task_id) continue;
      if (skipped < offset) {
        skipped += 1;
        continue;
      }
      matches.push(deepCloneJson(decision));
      if (matches.length >= limit) break;
    }
    return matches;
  }

  async createMemory(input: PcmMemoryInput): Promise<PcmWriteResult<PcmMemoryRecord>> {
    assertCleanPayload(input, 'memory');
    if (typeof input.content !== 'string' || input.content.trim().length === 0) {
      throw new PcmStoreError('INVALID_INPUT', 'content must be a non-empty string');
    }
    if (!PCM_MEMORY_TYPES.includes(input.type)) {
      throw new PcmStoreError('INVALID_INPUT', `Invalid memory type "${String(input.type)}"`);
    }

    const scope: PcmMemoryScope =
      input.scope ??
      (input.task_id ? 'task' : input.project_id ? 'project' : 'user');
    if (!PCM_MEMORY_SCOPES.includes(scope)) {
      throw new PcmStoreError('INVALID_INPUT', `Invalid memory scope "${String(scope)}"`);
    }
    if (scope === 'user' && (input.project_id !== undefined || input.task_id !== undefined)) {
      throw new PcmStoreError(
        'INVALID_INPUT',
        'scope="user" memories must remain strictly global (no project_id or task_id)',
      );
    }

    const privacy = input.privacy_classification ?? 'internal';
    if (!PCM_PRIVACY_CLASSIFICATIONS.includes(privacy)) {
      throw new PcmStoreError('INVALID_INPUT', `Invalid privacy_classification "${String(privacy)}"`);
    }
    if (
      input.confidence !== undefined &&
      (typeof input.confidence !== 'number' ||
        !Number.isFinite(input.confidence) ||
        input.confidence < 0 ||
        input.confidence > 1)
    ) {
      throw new PcmStoreError('INVALID_INPUT', 'confidence must be a finite number in [0, 1]');
    }

    const idemKey = this.validateIdempotencyKey(input.idempotency_key);
    const replay = this.checkIdempotency<PcmMemoryRecord>(idemKey, 'memory_create', input);
    if (replay) return replay;

    this.memorySeq += 1;
    const id = input.id ?? `mem_mock_${this.memorySeq}`;
    if (this.memories.has(id)) {
      throw new PcmStoreError('CONFLICT', `Memory "${id}" already exists`);
    }

    const timestamp = this.nextTimestamp();
    const record: PcmMemoryRecord = deepCloneJson({
      id,
      content: input.content,
      type: input.type,
      scope,
      project_id: input.project_id ?? null,
      task_id: input.task_id ?? null,
      tags: input.tags ? [...input.tags] : [],
      source_type: input.source_type ?? null,
      source_ref: input.source_ref ?? null,
      confidence: input.confidence ?? null,
      privacy_classification: privacy,
      expires_at: input.expires_at ?? null,
      status: 'active',
      version: 1,
      created_at: timestamp,
      updated_at: timestamp,
    });

    this.receiptSeq += 1;
    const receipt: PcmReceiptRecord = {
      id: `rcpt_mock_${this.receiptSeq}`,
      event_type: 'memory.created',
      operation: 'memory_create',
      timestamp,
      outcome: 'success',
      summary: `Created ${record.type} memory ${id} (scope=${scope})`,
      project_id: record.project_id,
      task_id: record.task_id,
      idempotency_key: idemKey ?? null,
      state_versions: { [`memory:${id}`]: 1 },
    };

    this.memories.set(id, record);
    this.receipts.push(receipt);

    const result: PcmWriteResult<PcmMemoryRecord> = {
      entity: record,
      receipt,
      idempotent_replay: false,
    };
    this.recordIdempotency(idemKey, 'memory_create', input, id, result);

    return deepCloneJson(result);
  }

  async updateMemory(input: PcmMemoryUpdateInput): Promise<PcmWriteResult<PcmMemoryRecord>> {
    assertCleanPayload(input, 'memoryUpdate');
    if (typeof input.id !== 'string' || input.id.trim().length === 0) {
      throw new PcmStoreError('INVALID_INPUT', 'id must be a non-empty string');
    }
    if (!Number.isSafeInteger(input.expected_version) || input.expected_version < 1) {
      throw new PcmStoreError('INVALID_INPUT', 'expected_version must be integer >= 1');
    }

    const idemKey = this.validateIdempotencyKey(input.idempotency_key);
    const replay = this.checkIdempotency<PcmMemoryRecord>(idemKey, 'memory_update', input);
    if (replay) return replay;

    const current = this.memories.get(input.id);
    if (!current) {
      throw new PcmStoreError('NOT_FOUND', `Memory "${input.id}" not found`);
    }
    if (current.version !== input.expected_version) {
      throw new PcmStoreError(
        'VERSION_CONFLICT',
        `Memory "${input.id}" version mismatch: expected ${input.expected_version}, actual ${current.version}`,
      );
    }

    if (input.content !== undefined && (typeof input.content !== 'string' || input.content.trim().length === 0)) {
      throw new PcmStoreError('INVALID_INPUT', 'content must be a non-empty string');
    }
    if (input.type !== undefined && !PCM_MEMORY_TYPES.includes(input.type)) {
      throw new PcmStoreError('INVALID_INPUT', `Invalid memory type "${String(input.type)}"`);
    }
    if (input.privacy_classification !== undefined && !PCM_PRIVACY_CLASSIFICATIONS.includes(input.privacy_classification)) {
      throw new PcmStoreError('INVALID_INPUT', `Invalid privacy_classification "${String(input.privacy_classification)}"`);
    }

    const timestamp = this.nextTimestamp();
    const updated: PcmMemoryRecord = deepCloneJson({
      ...current,
      content: input.content ?? current.content,
      type: input.type ?? current.type,
      tags: input.tags !== undefined ? [...input.tags] : [...current.tags],
      confidence: input.confidence !== undefined ? input.confidence : current.confidence,
      privacy_classification: input.privacy_classification ?? current.privacy_classification,
      expires_at: input.expires_at !== undefined ? input.expires_at : current.expires_at,
      source_type: input.source_type !== undefined ? input.source_type : current.source_type,
      source_ref: input.source_ref !== undefined ? input.source_ref : current.source_ref,
      status: input.status ?? current.status,
      version: current.version + 1,
      updated_at: timestamp,
    });

    this.receiptSeq += 1;
    const receipt: PcmReceiptRecord = {
      id: `rcpt_mock_${this.receiptSeq}`,
      event_type: 'memory.updated',
      operation: 'memory_update',
      timestamp,
      outcome: 'success',
      summary: `Updated memory ${updated.id} to v${updated.version} (status=${updated.status})`,
      project_id: updated.project_id,
      task_id: updated.task_id,
      idempotency_key: idemKey ?? null,
      state_versions: { [`memory:${updated.id}`]: updated.version },
    };

    this.memories.set(updated.id, updated);
    this.receipts.push(receipt);

    const result: PcmWriteResult<PcmMemoryRecord> = {
      entity: updated,
      receipt,
      idempotent_replay: false,
    };
    this.recordIdempotency(idemKey, 'memory_update', input, updated.id, result);

    return deepCloneJson(result);
  }

  async forgetMemory(input: PcmMemoryForgetInput): Promise<PcmWriteResult<PcmMemoryForgetResult>> {
    assertCleanPayload(input, 'memoryForget');
    if (typeof input.id !== 'string' || input.id.trim().length === 0) {
      throw new PcmStoreError('INVALID_INPUT', 'id must be a non-empty string');
    }
    if (input.confirm_permanent_delete !== true || input.confirmation_phrase !== 'PERMANENTLY_FORGET') {
      throw new PcmStoreError(
        'INVALID_INPUT',
        'Permanent memory forgetting requires confirm_permanent_delete=true and confirmation_phrase="PERMANENTLY_FORGET"',
      );
    }
    const idemKey = this.validateIdempotencyKey(input.idempotency_key);
    const replay = this.checkIdempotency<PcmMemoryForgetResult>(idemKey, 'memory_forget', input);
    if (replay) return replay;

    const current = this.memories.get(input.id);
    if (!current) {
      throw new PcmStoreError('NOT_FOUND', `Memory "${input.id}" not found`);
    }
    if (input.expected_version !== undefined && current.version !== input.expected_version) {
      throw new PcmStoreError(
        'VERSION_CONFLICT',
        `Memory "${input.id}" version mismatch: expected ${input.expected_version}, actual ${current.version}`,
      );
    }

    this.memories.delete(input.id);
    for (const [k, v] of this.idempotencyKeys.entries()) {
      if (v.entityId === input.id) {
        this.idempotencyKeys.delete(k);
      }
    }
    for (let i = this.receipts.length - 1; i >= 0; i--) {
      const r = this.receipts[i]!;
      if (Object.prototype.hasOwnProperty.call(r.state_versions, `memory:${input.id}`)) {
        this.receipts.splice(i, 1);
      }
    }

    const timestamp = this.nextTimestamp();
    this.receiptSeq += 1;
    const receipt: PcmReceiptRecord = {
      id: `rcpt_mock_${this.receiptSeq}`,
      event_type: 'memory.forgotten',
      operation: 'memory_forget',
      timestamp,
      outcome: 'success',
      summary: `Permanently forgot memory ${input.id}`,
      project_id: current.project_id,
      task_id: current.task_id,
      idempotency_key: idemKey ?? null,
      state_versions: {},
    };
    this.receipts.push(receipt);

    const result: PcmWriteResult<PcmMemoryForgetResult> = {
      entity: { forgotten_id: input.id, purged: true },
      receipt,
      idempotent_replay: false,
    };
    this.recordIdempotency(idemKey, 'memory_forget', input, `forgotten:${input.id}`, result);
    return deepCloneJson(result);
  }

  async searchMemories(params: PcmMemorySearchParams): Promise<readonly PcmMemoryRecord[]> {
    assertCleanPayload(params, 'searchMemories');
    const limit = params.limit ?? 100;
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new PcmStoreError('INVALID_INPUT', 'limit must be integer >= 1');
    }
    const queryLower = params.query?.toLowerCase();
    const nowIso = this.lastTimestamp;

    const matches: PcmMemoryRecord[] = [];
    const offset = Math.max(0, params.offset ?? 0);
    let skipped = 0;
    for (const mem of this.memories.values()) {
      if (mem.status !== 'active') continue;
      if (params.project_id !== undefined && mem.project_id !== params.project_id) continue;
      if (params.task_id !== undefined && mem.task_id !== params.task_id) continue;
      if (params.type !== undefined && mem.type !== params.type) continue;
      if (params.scope !== undefined && mem.scope !== params.scope) continue;
      if (params.tag !== undefined && !mem.tags.includes(params.tag)) continue;
      if (!params.include_expired && mem.expires_at !== null && mem.expires_at <= nowIso) continue;
      if (queryLower !== undefined && !mem.content.toLowerCase().includes(queryLower)) continue;
      if (skipped < offset) {
        skipped += 1;
        continue;
      }
      matches.push(deepCloneJson(mem));
      if (matches.length >= limit) break;
    }
    return matches;
  }

  /**
   * Returns a cloned snapshot of all emitted mock receipts for audit assertions.
   */
  getReceipts(): readonly PcmReceiptRecord[] {
    return deepCloneJson(this.receipts);
  }
}
