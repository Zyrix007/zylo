/**
 * Lane A browser store adapters (`InMemoryPcmStore`, pure-TS `VectorStore`,
 * Zero-Token `ReplayStore`, and engine-driven Blind Mode status).
 *
 * Imports strictly via importmap bare specifiers `'zylo-core'` and `'zylo-bridge'`.
 * Zero `node:` imports. Zero invented blind-mode gate semantics (A3).
 */
import {
  InMemoryPcmStore,
  evaluateBlindReveals,
  isBlindModeActive,
  validateEvent,
  type BaseMap,
  type BlindRevealEvaluationResult,
  type BlindRevealTriggerInput,
  type PcmStore,
  type ZyloEvent,
  type ZyloRulesetManifest,
} from 'zylo-core';
import {
  buildBaseMapVectorDocs,
  openIndexedDbVectorStore,
  openMemoryVectorStore,
  openOpfsVectorStore,
  type VectorStore,
} from 'zylo-bridge';

/**
 * Authoritative PCM spec reference for Layer 2 (1-6 sequential warning gates)
 * and Layer 3 (condition-bound auto-unlocks). Zero invented gate semantics in UI.
 */
export const BLIND_MODE_SPEC_REF = 'mem_decision-blind-mode@v3' as const;

export interface EyeBlindStatus {
  readonly spec_ref: typeof BLIND_MODE_SPEC_REF;
  readonly active: boolean;
  readonly reveals: BlindRevealEvaluationResult;
}

/**
 * Delegates directly to frozen `zylo-core` (`isBlindModeActive` + `evaluateBlindReveals`).
 */
export function getEyeBlindStatus(
  manifest: ZyloRulesetManifest | null | undefined,
  options?: {
    readonly playerOptIn?: boolean;
    readonly revealInput?: BlindRevealTriggerInput;
    readonly alreadyUnlockedIds?: readonly string[];
  },
): EyeBlindStatus {
  const active = isBlindModeActive(
    manifest,
    options?.playerOptIn !== undefined ? { playerOptIn: options.playerOptIn } : undefined,
  );
  const reveals = evaluateBlindReveals(
    manifest,
    options?.revealInput ?? {},
    options?.alreadyUnlockedIds ?? [],
  );
  return {
    spec_ref: BLIND_MODE_SPEC_REF,
    active,
    reveals,
  };
}

export interface ReplayLoadResult {
  readonly accepted: number;
  readonly rejected: number;
  readonly errors: readonly string[];
}

/**
 * Zero-Token Replay store: validates every event through `zylo-core`'s `validateEvent`,
 * replays sequentially with zero LLM calls and zero token spend.
 */
export class ReplayStore {
  private readonly events: ZyloEvent[] = [];
  private cursor = 0;

  load(rawEvents: readonly unknown[]): ReplayLoadResult {
    this.events.length = 0;
    this.cursor = 0;
    let rejected = 0;
    const errors: string[] = [];

    for (let i = 0; i < rawEvents.length; i++) {
      const res = validateEvent(rawEvents[i]);
      if (res.ok) {
        this.events.push(res.value);
      } else {
        rejected += 1;
        const first = res.issues[0];
        errors.push(`event[${i}] ${first ? `${first.code}: ${first.message}` : 'invalid'}`);
      }
    }

    return {
      accepted: this.events.length,
      rejected,
      errors,
    };
  }

  append(rawEvent: unknown): boolean {
    const res = validateEvent(rawEvent);
    if (!res.ok) return false;
    this.events.push(res.value);
    return true;
  }

  next(): { readonly event: ZyloEvent | null; readonly index: number; readonly total: number; readonly tokens_used: 0 } {
    if (this.cursor >= this.events.length) {
      return {
        event: null,
        index: this.cursor,
        total: this.events.length,
        tokens_used: 0,
      };
    }
    const event = this.events[this.cursor] ?? null;
    const index = this.cursor;
    this.cursor += 1;
    return {
      event,
      index,
      total: this.events.length,
      tokens_used: 0,
    };
  }

  reset(): void {
    this.cursor = 0;
  }

  all(): readonly ZyloEvent[] {
    return [...this.events];
  }

  get progress(): { readonly cursor: number; readonly total: number; readonly tokens_used: 0 } {
    return {
      cursor: this.cursor,
      total: this.events.length,
      tokens_used: 0,
    };
  }
}

export interface EyeStoreBundle {
  readonly pcm: PcmStore;
  readonly vector: VectorStore;
  readonly replay: ReplayStore;
  readonly vector_backend: VectorStore['backend'];
  indexBaseMap(baseMap: BaseMap): Promise<number>;
  close(): Promise<void>;
}

/**
 * Selects the strongest pure-TS browser vector backend available:
 * IndexedDB -> OPFS -> in-memory. Zero Node APIs.
 */
export async function openBestBrowserVectorStore(options?: {
  readonly preferred?: 'indexeddb' | 'opfs' | 'memory';
  readonly dbName?: string;
  readonly fileName?: string;
  readonly dim?: number;
}): Promise<VectorStore> {
  const pref = options?.preferred;
  const dim = options?.dim;

  if (pref === 'memory') {
    return openMemoryVectorStore(dim !== undefined ? { dim } : undefined);
  }

  if (pref === 'indexeddb' || pref === undefined) {
    try {
      return await openIndexedDbVectorStore({
        ...(options?.dbName !== undefined ? { dbName: options.dbName } : {}),
        ...(dim !== undefined ? { dim } : {}),
      });
    } catch {
      if (pref === 'indexeddb') {
        throw new Error('IndexedDB vector store unavailable.');
      }
    }
  }

  if (pref === 'opfs' || pref === undefined) {
    const nav = (globalThis as { navigator?: { storage?: { getDirectory?: () => Promise<unknown> } } }).navigator;
    if (nav?.storage && typeof nav.storage.getDirectory === 'function') {
      try {
        const dir = await nav.storage.getDirectory();
        return await openOpfsVectorStore({
          directory: dir as Parameters<typeof openOpfsVectorStore>[0]['directory'],
          ...(options?.fileName !== undefined ? { fileName: options.fileName } : {}),
          ...(dim !== undefined ? { dim } : {}),
        });
      } catch {
        if (pref === 'opfs') {
          throw new Error('OPFS vector store unavailable.');
        }
      }
    } else if (pref === 'opfs') {
      throw new Error('OPFS vector store unavailable.');
    }
  }

  return openMemoryVectorStore(dim !== undefined ? { dim } : undefined);
}

export async function createEyeStoreBundle(options?: {
  readonly pcm?: PcmStore;
  readonly vector?: VectorStore;
  readonly preferredVectorBackend?: 'indexeddb' | 'opfs' | 'memory';
  readonly dbName?: string;
}): Promise<EyeStoreBundle> {
  const pcm = options?.pcm ?? new InMemoryPcmStore();
  const vector =
    options?.vector ??
    (await openBestBrowserVectorStore({
      ...(options?.preferredVectorBackend !== undefined ? { preferred: options.preferredVectorBackend } : {}),
      ...(options?.dbName !== undefined ? { dbName: options.dbName } : {}),
    }));
  const replay = new ReplayStore();

  return {
    pcm,
    vector,
    replay,
    vector_backend: vector.backend,
    async indexBaseMap(baseMap: BaseMap): Promise<number> {
      const docs = buildBaseMapVectorDocs(baseMap);
      if (docs.length === 0) return 0;
      return vector.upsertMany(docs);
    },
    async close(): Promise<void> {
      await vector.close();
    },
  };
}
