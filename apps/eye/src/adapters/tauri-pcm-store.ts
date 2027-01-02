/**
 * Persistent local PCM store implementing the frozen `zylo-core` `PcmStore` contract
 * over Tauri atomic file storage (`store_get` / `store_put` / `store_list`).
 *
 * Keeps a single JSON ledger file per namespace key so writes remain atomic via Rust's
 * temp + fsync + rename path and never leave half-written receipts or memories on crash.
 */
import {
  PcmStoreError,
  type PcmDecisionInput,
  type PcmDecisionListParams,
  type PcmDecisionRecord,
  type PcmMemoryForgetInput,
  type PcmMemoryForgetResult,
  type PcmMemoryInput,
  type PcmMemoryRecord,
  type PcmMemorySearchParams,
  type PcmMemoryUpdateInput,
  type PcmReceiptRecord,
  type PcmStore,
  type PcmWriteResult,
} from 'zylo-core';
import type { NativeBridge } from '../native/bridge.js';

interface PersistedPcmState {
  version: 1;
  decisionSeq: number;
  memorySeq: number;
  receiptSeq: number;
  decisions: PcmDecisionRecord[];
  memories: PcmMemoryRecord[];
  receipts: PcmReceiptRecord[];
  idempotency: Record<string, {
    operation: string;
    payloadHash: string;
    entityId: string;
    response: PcmWriteResult<unknown>;
  }>;
}

const DEFAULT_STORE_KEY = 'pcm_ledger_v1';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function stableHash(value: unknown): string {
  const canonical = (v: unknown): string => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
    const rec = v as Record<string, unknown>;
    const keys = Object.keys(rec).filter((k) => rec[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(rec[k])}`).join(',')}}`;
  };
  return canonical(value);
}

const FORBIDDEN_MARKERS = ['"authorization":', 'bearer sk-', 'ghp_', 'github_pat_', 'sk-ant-', 'sk-proj-'];

function assertNoLeakage(text: string): void {
  const lower = text.toLowerCase();
  for (const marker of FORBIDDEN_MARKERS) {
    if (lower.includes(marker)) {
      throw new PcmStoreError('LEAK_GUARD_REJECTED', 'Refused to persist potential credential or raw HTTP header.');
    }
  }
}

export class TauriPcmStore implements PcmStore {
  private readonly bridge: NativeBridge;
  private readonly storeKey: string;
  private readonly now: () => string;
  private state: PersistedPcmState | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(bridge: NativeBridge, options?: { readonly storeKey?: string; readonly now?: () => string }) {
    this.bridge = bridge;
    this.storeKey = options?.storeKey ?? DEFAULT_STORE_KEY;
    this.now = options?.now ?? (() => new Date().toISOString());
  }

  private emptyState(): PersistedPcmState {
    return {
      version: 1,
      decisionSeq: 0,
      memorySeq: 0,
      receiptSeq: 0,
      decisions: [],
      memories: [],
      receipts: [],
      idempotency: {},
    };
  }

  private async ensureLoaded(): Promise<PersistedPcmState> {
    if (this.state) return this.state;
    const raw = await this.bridge.storeGet(this.storeKey);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<PersistedPcmState>;
        this.state = {
          version: 1,
          decisionSeq: Number.isFinite(parsed.decisionSeq) ? Number(parsed.decisionSeq) : 0,
          memorySeq: Number.isFinite(parsed.memorySeq) ? Number(parsed.memorySeq) : 0,
          receiptSeq: Number.isFinite(parsed.receiptSeq) ? Number(parsed.receiptSeq) : 0,
          decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
          memories: Array.isArray(parsed.memories) ? parsed.memories : [],
          receipts: Array.isArray(parsed.receipts) ? parsed.receipts : [],
          idempotency: parsed.idempotency && typeof parsed.idempotency === 'object' ? parsed.idempotency : {},
        };
        return this.state;
      } catch {
        // Corrupt JSON falls back cleanly to empty ledger without crashing.
      }
    }
    this.state = this.emptyState();
    return this.state;
  }

  private async persist(): Promise<void> {
    const snap = JSON.stringify(this.state);
    this.writeChain = this.writeChain.then(async () => {
      await this.bridge.storePut(this.storeKey, snap);
    });
    await this.writeChain;
  }

  private nextReceipt(
    st: PersistedPcmState,
    eventType: string,
    operation: string,
    summary: string,
    projectId: string | null,
    taskId: string | null,
    idempotencyKey: string | null,
  ): PcmReceiptRecord {
    st.receiptSeq += 1;
    const receipt: PcmReceiptRecord = {
      id: `rcpt_local_${st.receiptSeq}`,
      event_type: eventType,
      operation,
      timestamp: this.now(),
      outcome: 'success',
      summary,
      project_id: projectId,
      task_id: taskId,
      idempotency_key: idempotencyKey,
      state_versions: {},
    };
    st.receipts.push(receipt);
    return receipt;
  }

  private checkIdempotency<T>(
    st: PersistedPcmState,
    key: string | undefined,
    operation: string,
    payload: unknown,
  ): PcmWriteResult<T> | null {
    if (!key) return null;
    const existing = st.idempotency[key];
    if (!existing) return null;
    const hash = stableHash(payload);
    if (existing.operation !== operation || existing.payloadHash !== hash) {
      throw new PcmStoreError('DUPLICATE_IDEMPOTENCY_KEY', `Idempotency key "${key}" reused with different payload.`);
    }
    return { ...(clone(existing.response) as PcmWriteResult<T>), idempotent_replay: true };
  }

  async appendDecision(input: PcmDecisionInput): Promise<PcmWriteResult<PcmDecisionRecord>> {
    const st = await this.ensureLoaded();
    const replay = this.checkIdempotency<PcmDecisionRecord>(st, input.idempotency_key, 'appendDecision', input);
    if (replay) return replay;

    assertNoLeakage(input.objective);
    st.decisionSeq += 1;
    const record: PcmDecisionRecord = {
      id: input.id ?? `dec_local_${st.decisionSeq}`,
      task_id: input.task_id,
      project_id: input.project_id ?? null,
      state_version_observed: input.state_version_observed,
      objective: input.objective,
      options: clone(input.options),
      chosen_option: input.chosen_option,
      selection_basis: input.selection_basis ?? null,
      assessment_confidence: input.assessment_confidence ?? null,
      evidence_refs: input.evidence_refs ? [...input.evidence_refs] : [],
      created_at: this.now(),
    };
    st.decisions.push(record);
    const receipt = this.nextReceipt(
      st,
      'decision_appended',
      'appendDecision',
      input.change_summary ?? `Decision logged: ${input.chosen_option}`,
      record.project_id,
      record.task_id,
      input.idempotency_key ?? null,
    );
    const result: PcmWriteResult<PcmDecisionRecord> = {
      entity: clone(record),
      receipt: clone(receipt),
      idempotent_replay: false,
    };
    if (input.idempotency_key) {
      st.idempotency[input.idempotency_key] = {
        operation: 'appendDecision',
        payloadHash: stableHash(input),
        entityId: record.id,
        response: clone(result),
      };
    }
    await this.persist();
    return result;
  }

  async listDecisions(params: PcmDecisionListParams): Promise<readonly PcmDecisionRecord[]> {
    const st = await this.ensureLoaded();
    const offset = Math.max(0, params.offset ?? 0);
    const limit = Math.max(1, params.limit ?? 100);
    return clone(
      st.decisions
        .filter((d) => d.task_id === params.task_id)
        .slice(offset, offset + limit),
    );
  }

  async createMemory(input: PcmMemoryInput): Promise<PcmWriteResult<PcmMemoryRecord>> {
    const st = await this.ensureLoaded();
    const replay = this.checkIdempotency<PcmMemoryRecord>(st, input.idempotency_key, 'createMemory', input);
    if (replay) return replay;

    assertNoLeakage(input.content);
    st.memorySeq += 1;
    const now = this.now();
    const record: PcmMemoryRecord = {
      id: input.id ?? `mem_local_${st.memorySeq}`,
      content: input.content,
      type: input.type,
      scope: input.scope ?? 'project',
      project_id: input.project_id ?? null,
      task_id: input.task_id ?? null,
      tags: input.tags ? [...input.tags] : [],
      source_type: input.source_type ?? null,
      source_ref: input.source_ref ?? null,
      confidence: input.confidence ?? null,
      privacy_classification: input.privacy_classification ?? 'internal',
      expires_at: input.expires_at ?? null,
      status: 'active',
      version: 1,
      created_at: now,
      updated_at: now,
    };
    st.memories.push(record);
    const receipt = this.nextReceipt(
      st,
      'memory_created',
      'createMemory',
      input.change_summary ?? `Stored ${record.type} record`,
      record.project_id,
      record.task_id,
      input.idempotency_key ?? null,
    );
    const result: PcmWriteResult<PcmMemoryRecord> = {
      entity: clone(record),
      receipt: clone(receipt),
      idempotent_replay: false,
    };
    if (input.idempotency_key) {
      st.idempotency[input.idempotency_key] = {
        operation: 'createMemory',
        payloadHash: stableHash(input),
        entityId: record.id,
        response: clone(result),
      };
    }
    await this.persist();
    return result;
  }

  async updateMemory(input: PcmMemoryUpdateInput): Promise<PcmWriteResult<PcmMemoryRecord>> {
    const st = await this.ensureLoaded();
    const replay = this.checkIdempotency<PcmMemoryRecord>(st, input.idempotency_key, 'updateMemory', input);
    if (replay) return replay;

    const idx = st.memories.findIndex((m) => m.id === input.id);
    if (idx < 0) {
      throw new PcmStoreError('NOT_FOUND', `Memory "${input.id}" not found.`);
    }
    const current = st.memories[idx]!;
    if (current.version !== input.expected_version) {
      throw new PcmStoreError('VERSION_CONFLICT', `Expected v${input.expected_version}, found v${current.version}.`);
    }
    if (input.content !== undefined) assertNoLeakage(input.content);
    const updated: PcmMemoryRecord = {
      ...current,
      content: input.content ?? current.content,
      type: input.type ?? current.type,
      tags: input.tags ? [...input.tags] : current.tags,
      confidence: input.confidence ?? current.confidence,
      privacy_classification: input.privacy_classification ?? current.privacy_classification,
      expires_at: input.expires_at === undefined ? current.expires_at : input.expires_at,
      source_type: input.source_type === undefined ? current.source_type : input.source_type,
      source_ref: input.source_ref === undefined ? current.source_ref : input.source_ref,
      status: input.status ?? current.status,
      version: current.version + 1,
      updated_at: this.now(),
    };
    st.memories[idx] = updated;
    const receipt = this.nextReceipt(
      st,
      'memory_updated',
      'updateMemory',
      input.change_summary ?? `Updated memory ${updated.id} to v${updated.version}`,
      updated.project_id,
      updated.task_id,
      input.idempotency_key ?? null,
    );
    const result: PcmWriteResult<PcmMemoryRecord> = {
      entity: clone(updated),
      receipt: clone(receipt),
      idempotent_replay: false,
    };
    if (input.idempotency_key) {
      st.idempotency[input.idempotency_key] = {
        operation: 'updateMemory',
        payloadHash: stableHash(input),
        entityId: updated.id,
        response: clone(result),
      };
    }
    await this.persist();
    return result;
  }

  async forgetMemory(input: PcmMemoryForgetInput): Promise<PcmWriteResult<PcmMemoryForgetResult>> {
    const st = await this.ensureLoaded();
    if (!input.confirm_permanent_delete || input.confirmation_phrase !== 'PERMANENTLY_FORGET') {
      throw new PcmStoreError('INVALID_INPUT', 'Permanent deletion confirmation required.');
    }
    const idx = st.memories.findIndex((m) => m.id === input.id);
    if (idx < 0) {
      throw new PcmStoreError('NOT_FOUND', `Memory "${input.id}" not found.`);
    }
    const current = st.memories[idx]!;
    if (input.expected_version !== undefined && current.version !== input.expected_version) {
      throw new PcmStoreError('VERSION_CONFLICT', `Expected v${input.expected_version}, found v${current.version}.`);
    }
    st.memories.splice(idx, 1);
    for (const [k, entry] of Object.entries(st.idempotency)) {
      if (entry.entityId === input.id) {
        delete st.idempotency[k];
      }
    }
    const receipt = this.nextReceipt(
      st,
      'memory_forgotten',
      'forgetMemory',
      input.change_summary ?? `Purged memory ${input.id}`,
      current.project_id,
      current.task_id,
      input.idempotency_key ?? null,
    );
    await this.persist();
    return {
      entity: { forgotten_id: input.id, purged: true },
      receipt: clone(receipt),
      idempotent_replay: false,
    };
  }

  async searchMemories(params: PcmMemorySearchParams): Promise<readonly PcmMemoryRecord[]> {
    const st = await this.ensureLoaded();
    const q = (params.query ?? '').trim().toLowerCase();
    const nowIso = this.now();
    const filtered = st.memories.filter((m) => {
      if (params.type && m.type !== params.type) return false;
      if (params.scope && m.scope !== params.scope) return false;
      if (params.project_id && m.project_id !== params.project_id) return false;
      if (params.task_id && m.task_id !== params.task_id) return false;
      if (params.tag && !m.tags.includes(params.tag)) return false;
      if (!params.include_expired && m.expires_at && m.expires_at <= nowIso) return false;
      if (q) {
        const hay = `${m.content} ${m.tags.join(' ')} ${m.source_ref ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const offset = Math.max(0, params.offset ?? 0);
    const limit = Math.max(1, params.limit ?? 100);
    return clone(filtered.slice(offset, offset + limit));
  }
}
