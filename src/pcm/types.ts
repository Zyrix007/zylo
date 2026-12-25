/**
 * Decoupled ZyroG2i PCM v4 Store Contract (HTTP/MCP boundary only).
 * Zero dependencies on PCM internal `src/` or SQLite storage.
 */

export const PCM_MEMORY_TYPES = [
  'confirmed_fact',
  'assumption',
  'model_claim',
  'preference',
  'working_note',
] as const;
export type PcmMemoryType = (typeof PCM_MEMORY_TYPES)[number];

export const PCM_MEMORY_SCOPES = ['user', 'project', 'task'] as const;
export type PcmMemoryScope = (typeof PCM_MEMORY_SCOPES)[number];

export const PCM_PRIVACY_CLASSIFICATIONS = [
  'public',
  'internal',
  'confidential',
  'restricted',
] as const;
export type PcmPrivacyClassification = (typeof PCM_PRIVACY_CLASSIFICATIONS)[number];

export interface PcmReceiptRecord {
  readonly id: string;
  readonly event_type: string;
  readonly operation: string;
  readonly timestamp: string;
  readonly outcome: 'success' | 'failure' | 'conflict';
  readonly summary: string;
  readonly project_id: string | null;
  readonly task_id: string | null;
  readonly idempotency_key: string | null;
  readonly state_versions: Readonly<Record<string, number>>;
}

export interface PcmDecisionOption {
  readonly option_id: string;
  readonly description: string;
  readonly selection_probability?: number;
  readonly suitability_score?: number;
  readonly route_status?: string;
  readonly evidence_refs?: readonly string[];
}

export interface PcmDecisionInput {
  readonly id?: string;
  readonly task_id: string;
  readonly project_id?: string;
  readonly state_version_observed: number;
  readonly objective: string;
  readonly options: readonly PcmDecisionOption[];
  readonly chosen_option: string;
  readonly selection_basis?: string;
  readonly assessment_confidence?: number;
  readonly evidence_refs?: readonly string[];
  readonly idempotency_key?: string;
  readonly correlation_id?: string;
  readonly change_summary?: string;
}

export interface PcmDecisionRecord {
  readonly id: string;
  readonly task_id: string;
  readonly project_id: string | null;
  readonly state_version_observed: number;
  readonly objective: string;
  readonly options: readonly PcmDecisionOption[];
  readonly chosen_option: string;
  readonly selection_basis: string | null;
  readonly assessment_confidence: number | null;
  readonly evidence_refs: readonly string[];
  readonly created_at: string;
}

export interface PcmMemoryInput {
  readonly id?: string;
  readonly content: string;
  readonly type: PcmMemoryType;
  readonly scope?: PcmMemoryScope;
  readonly project_id?: string;
  readonly task_id?: string;
  readonly tags?: readonly string[];
  readonly source_type?: string;
  readonly source_ref?: string;
  readonly confidence?: number;
  readonly privacy_classification?: PcmPrivacyClassification;
  readonly expires_at?: string;
  readonly idempotency_key?: string;
  readonly correlation_id?: string;
  readonly change_summary?: string;
}

export interface PcmMemoryRecord {
  readonly id: string;
  readonly content: string;
  readonly type: PcmMemoryType;
  readonly scope: PcmMemoryScope;
  readonly project_id: string | null;
  readonly task_id: string | null;
  readonly tags: readonly string[];
  readonly source_type: string | null;
  readonly source_ref: string | null;
  readonly confidence: number | null;
  readonly privacy_classification: PcmPrivacyClassification;
  readonly expires_at: string | null;
  readonly status: 'active' | 'archived';
  readonly version: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface PcmWriteResult<T> {
  readonly entity: T;
  readonly receipt: PcmReceiptRecord;
  readonly idempotent_replay: boolean;
}

export interface PcmMemorySearchParams {
  readonly query?: string;
  readonly type?: PcmMemoryType;
  readonly scope?: PcmMemoryScope;
  readonly project_id?: string;
  readonly task_id?: string;
  readonly tag?: string;
  readonly include_expired?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

export interface PcmDecisionListParams {
  readonly task_id: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface PcmMemoryUpdateInput {
  readonly id: string;
  readonly expected_version: number;
  readonly content?: string;
  readonly type?: PcmMemoryType;
  readonly tags?: readonly string[];
  readonly confidence?: number;
  readonly privacy_classification?: PcmPrivacyClassification;
  readonly expires_at?: string | null;
  readonly source_type?: string | null;
  readonly source_ref?: string | null;
  readonly status?: 'active' | 'archived';
  readonly idempotency_key?: string;
  readonly correlation_id?: string;
  readonly change_summary?: string;
}

export interface PcmMemoryForgetInput {
  readonly id: string;
  readonly expected_version?: number;
  readonly confirm_permanent_delete: true;
  readonly confirmation_phrase: 'PERMANENTLY_FORGET';
  readonly idempotency_key?: string;
  readonly correlation_id?: string;
  readonly change_summary?: string;
}

export interface PcmMemoryForgetResult {
  readonly forgotten_id: string;
  readonly purged: true;
}

export class PcmStoreError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(code: string, message: string, status?: number) {
    super(`PCM store error [${code}]: ${message}`);
    this.name = 'PcmStoreError';
    this.code = code;
    if (status !== undefined) {
      this.status = status;
    }
  }
}

export interface PcmStore {
  appendDecision(input: PcmDecisionInput): Promise<PcmWriteResult<PcmDecisionRecord>>;
  listDecisions(params: PcmDecisionListParams): Promise<readonly PcmDecisionRecord[]>;
  createMemory(input: PcmMemoryInput): Promise<PcmWriteResult<PcmMemoryRecord>>;
  updateMemory(input: PcmMemoryUpdateInput): Promise<PcmWriteResult<PcmMemoryRecord>>;
  forgetMemory(input: PcmMemoryForgetInput): Promise<PcmWriteResult<PcmMemoryForgetResult>>;
  searchMemories(params: PcmMemorySearchParams): Promise<readonly PcmMemoryRecord[]>;
}
