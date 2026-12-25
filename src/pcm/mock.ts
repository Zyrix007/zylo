import {
  PCM_MEMORY_SCOPES,
  PCM_MEMORY_TYPES,
  PCM_PRIVACY_CLASSIFICATIONS,
  PcmStoreError,
  type PcmDecisionInput,
  type PcmDecisionListParams,
  type PcmDecisionRecord,
  type PcmMemoryInput,
  type PcmMemoryRecord,
  type PcmMemoryScope,
  type PcmMemorySearchParams,
  type PcmReceiptRecord,
  type PcmStore,
  type PcmWriteResult,
} from './types.js';
import { deepCloneJson, assertNoForbiddenKeys, isPlainObject } from '../world/shared.js';

export interface InMemoryPcmStoreOptions {
  readonly now?: () => string;
}

const FORBIDDEN_NAMESPACE_KEYS = new Set(['namespace', 'namespace_id']);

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
 * Deep-clones all stored and returned records to prevent mutation leaks.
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
  private readonly idempotencyDecisions = new Map<string, PcmWriteResult<PcmDecisionRecord>>();
  private readonly idempotencyMemories = new Map<string, PcmWriteResult<PcmMemoryRecord>>();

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
    if (idemKey) {
      const cached = this.idempotencyDecisions.get(idemKey);
      if (cached) {
        return {
          entity: deepCloneJson(cached.entity),
          receipt: deepCloneJson(cached.receipt),
          idempotent_replay: true,
        };
      }
    }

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
      summary: `Appended decision ${id} (chosen=${input.chosen_option})`,
      project_id: record.project_id,
      task_id: record.task_id,
      idempotency_key: input.idempotency_key ?? null,
      state_versions: { [`decision:${id}`]: 1 },
    };

    this.decisions.set(id, record);
    this.receipts.push(receipt);

    const result: PcmWriteResult<PcmDecisionRecord> = {
      entity: record,
      receipt,
      idempotent_replay: false,
    };
    if (input.idempotency_key) {
      this.idempotencyDecisions.set(input.idempotency_key, result);
    }

    return {
      entity: deepCloneJson(record),
      receipt: deepCloneJson(receipt),
      idempotent_replay: false,
    };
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
    for (const decision of this.decisions.values()) {
      if (decision.task_id === params.task_id) {
        matches.push(deepCloneJson(decision));
        if (matches.length >= limit) break;
      }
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
    if (idemKey) {
      const cached = this.idempotencyMemories.get(idemKey);
      if (cached) {
        return {
          entity: deepCloneJson(cached.entity),
          receipt: deepCloneJson(cached.receipt),
          idempotent_replay: true,
        };
      }
    }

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
    if (idemKey) {
      this.idempotencyMemories.set(idemKey, result);
    }

    return {
      entity: deepCloneJson(record),
      receipt: deepCloneJson(receipt),
      idempotent_replay: false,
    };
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
    for (const mem of this.memories.values()) {
      if (params.project_id !== undefined && mem.project_id !== params.project_id) continue;
      if (params.task_id !== undefined && mem.task_id !== params.task_id) continue;
      if (params.type !== undefined && mem.type !== params.type) continue;
      if (params.scope !== undefined && mem.scope !== params.scope) continue;
      if (params.tag !== undefined && !mem.tags.includes(params.tag)) continue;
      if (!params.include_expired && mem.expires_at !== null && mem.expires_at <= nowIso) continue;
      if (queryLower !== undefined && !mem.content.toLowerCase().includes(queryLower)) continue;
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
