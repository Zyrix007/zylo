import type {
  FsAdapter,
  PcmDecisionInput,
  PcmDecisionListParams,
  PcmDecisionRecord,
  PcmMemoryForgetInput,
  PcmMemoryForgetResult,
  PcmMemoryInput,
  PcmMemoryRecord,
  PcmMemorySearchParams,
  PcmMemoryUpdateInput,
  PcmStore,
  PcmWriteResult,
} from 'zylo-core';

export const PCM_STORE_METHODS = [
  'appendDecision',
  'listDecisions',
  'createMemory',
  'updateMemory',
  'forgetMemory',
  'searchMemories',
] as const;

export const FS_ADAPTER_METHODS = [
  'readFileUtf8',
  'writeFileAtomicUtf8',
  'appendFileUtf8',
  'createFileExclusiveUtf8',
  'deleteFile',
  'listFiles',
  'ensureDir',
] as const;

export interface AsyncCompatibilityReport {
  readonly ok: boolean;
  readonly target: 'PcmStore' | 'FsAdapter';
  readonly methods_checked: readonly string[];
  readonly sync_violations: readonly string[];
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/**
 * Verifies at runtime that every method on a `PcmStore` returns a Promise
 * (qwen_rev_1b: Tauri IPC is strictly async).
 */
export async function auditAsyncPcmStore(store: PcmStore): Promise<AsyncCompatibilityReport> {
  const syncViolations: string[] = [];
  const sampleDecision: PcmDecisionInput = {
    task_id: 'task_async_audit',
    state_version_observed: 1,
    objective: 'async_ipc_probe',
    options: [{ option_id: 'opt_a', description: 'Async probe option' }],
    chosen_option: 'opt_a',
  };
  const sampleList: PcmDecisionListParams = { task_id: 'task_async_audit', limit: 1 };
  const sampleMem: PcmMemoryInput = { content: 'async ipc probe', type: 'working_note', task_id: 'task_async_audit' };
  const sampleSearch: PcmMemorySearchParams = { query: 'async', limit: 1 };

  const decRes = store.appendDecision(sampleDecision);
  if (!isPromiseLike(decRes)) syncViolations.push('appendDecision');
  await decRes;

  const listRes = store.listDecisions(sampleList);
  if (!isPromiseLike(listRes)) syncViolations.push('listDecisions');
  await listRes;

  const createRes = store.createMemory(sampleMem);
  if (!isPromiseLike(createRes)) syncViolations.push('createMemory');
  const created = await createRes;

  const updateInput: PcmMemoryUpdateInput = {
    id: created.entity.id,
    expected_version: created.entity.version,
    content: 'async ipc probe updated',
  };
  const updRes = store.updateMemory(updateInput);
  if (!isPromiseLike(updRes)) syncViolations.push('updateMemory');
  const updated = await updRes;

  const searchRes = store.searchMemories(sampleSearch);
  if (!isPromiseLike(searchRes)) syncViolations.push('searchMemories');
  await searchRes;

  const forgetInput: PcmMemoryForgetInput = {
    id: updated.entity.id,
    expected_version: updated.entity.version,
    confirm_permanent_delete: true,
    confirmation_phrase: 'PERMANENTLY_FORGET',
  };
  const forgetRes = store.forgetMemory(forgetInput);
  if (!isPromiseLike(forgetRes)) syncViolations.push('forgetMemory');
  await forgetRes;

  return {
    ok: syncViolations.length === 0,
    target: 'PcmStore',
    methods_checked: [...PCM_STORE_METHODS],
    sync_violations: syncViolations,
  };
}

/**
 * Verifies at runtime that every method on an `FsAdapter` returns a Promise
 * (ensures Rust `TauriPcmStore` IPC backing works cleanly without sync shims).
 */
export async function auditAsyncFsAdapter(adapter: FsAdapter): Promise<AsyncCompatibilityReport> {
  const syncViolations: string[] = [];
  const pEnsure = adapter.ensureDir('audit_probe');
  if (!isPromiseLike(pEnsure)) syncViolations.push('ensureDir');
  await pEnsure;

  const pWrite = adapter.writeFileAtomicUtf8('audit_probe/a.txt', 'hello');
  if (!isPromiseLike(pWrite)) syncViolations.push('writeFileAtomicUtf8');
  await pWrite;

  const pAppend = adapter.appendFileUtf8('audit_probe/a.txt', '\nworld');
  if (!isPromiseLike(pAppend)) syncViolations.push('appendFileUtf8');
  await pAppend;

  const pRead = adapter.readFileUtf8('audit_probe/a.txt');
  if (!isPromiseLike(pRead)) syncViolations.push('readFileUtf8');
  await pRead;

  const pList = adapter.listFiles('audit_probe');
  if (!isPromiseLike(pList)) syncViolations.push('listFiles');
  await pList;

  const pExcl = adapter.createFileExclusiveUtf8('audit_probe/lock.tmp', '1');
  if (!isPromiseLike(pExcl)) syncViolations.push('createFileExclusiveUtf8');
  await pExcl;

  const pDel1 = adapter.deleteFile('audit_probe/lock.tmp');
  if (!isPromiseLike(pDel1)) syncViolations.push('deleteFile');
  await pDel1;
  await adapter.deleteFile('audit_probe/a.txt');

  return {
    ok: syncViolations.length === 0,
    target: 'FsAdapter',
    methods_checked: [...FS_ADAPTER_METHODS],
    sync_violations: syncViolations,
  };
}

export interface AsyncIpcInvokeLike {
  <T = unknown>(command: string, args: Readonly<Record<string, unknown>>): Promise<T>;
}

/**
 * Runtime-agnostic Tauri IPC `PcmStore` adapter wrapper (zero `node:` imports).
 * Moves JSON payloads across `invoke()` only; zero story semantics live in Rust.
 */
export function createAsyncIpcPcmStoreAdapter(invoke: AsyncIpcInvokeLike): PcmStore {
  return {
    appendDecision: (input: PcmDecisionInput) =>
      invoke<PcmWriteResult<PcmDecisionRecord>>('zylo_pcm_append_decision', { input }),
    listDecisions: (params: PcmDecisionListParams) =>
      invoke<readonly PcmDecisionRecord[]>('zylo_pcm_list_decisions', { params }),
    createMemory: (input: PcmMemoryInput) =>
      invoke<PcmWriteResult<PcmMemoryRecord>>('zylo_pcm_create_memory', { input }),
    updateMemory: (input: PcmMemoryUpdateInput) =>
      invoke<PcmWriteResult<PcmMemoryRecord>>('zylo_pcm_update_memory', { input }),
    forgetMemory: (input: PcmMemoryForgetInput) =>
      invoke<PcmWriteResult<PcmMemoryForgetResult>>('zylo_pcm_forget_memory', { input }),
    searchMemories: (params: PcmMemorySearchParams) =>
      invoke<readonly PcmMemoryRecord[]>('zylo_pcm_search_memories', { params }),
  };
}
