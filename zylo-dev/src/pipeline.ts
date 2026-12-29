/**
 * Single-lane-safe read-time background pipelining (ac_4, zero `node:` imports).
 *
 * Phone GPU/NPU runs only one heavy local inference cleanly at a time:
 * - Live turns hold strict priority and preempt any active background local job.
 * - Background local jobs skip cleanly if a live turn is active or queued.
 * - Non-local background tasks (vector prefetch, ripple checks, off-screen state
 *   updates, optional cloud micro-helpers when not air-gapped) execute while the
 *   user reads without blocking the live turn lane.
 */

export type PipelineJobKind =
  | 'offscreen_character_update'
  | 'vector_prefetch'
  | 'ripple_check'
  | 'cloud_micro_helper';

export interface PipelineJobContext {
  readonly worldId: string;
  readonly promptText: string;
  readonly lastResponseText: string;
  readonly airGapActive: boolean;
  readonly signal: AbortSignal;
}

export interface PipelineJobDefinition {
  readonly id: string;
  readonly kind: PipelineJobKind;
  readonly usesLocalInference: boolean;
  readonly requiresCloud?: boolean;
  run(ctx: PipelineJobContext): Promise<unknown>;
}

export interface PipelineJobReceipt {
  readonly id: string;
  readonly kind: PipelineJobKind;
  readonly status: 'completed' | 'skipped_busy' | 'skipped_air_gap' | 'preempted' | 'failed';
  readonly duration_ms: number;
  readonly error: string | null;
}

export interface PipelineRunSummary {
  readonly enabled: boolean;
  readonly receipts: readonly PipelineJobReceipt[];
  readonly observer_messages: readonly string[];
}

export interface SingleLaneStats {
  readonly activeOwner: 'none' | 'live' | 'background';
  readonly liveWaiting: number;
  readonly maxConcurrentLocal: number;
  readonly preemptionsIssued: number;
  readonly backgroundSkippedBusy: number;
  readonly liveRuns: number;
  readonly backgroundRuns: number;
}

/**
 * Strict single-lane mutex protecting local GPU/NPU inference.
 * Guarantees `maxConcurrentLocal <= 1` and ensures live turns always preempt
 * or block background local inference.
 */
export class SingleLaneInferenceMutex {
  private activeOwner: 'none' | 'live' | 'background' = 'none';
  private activeBackgroundController: AbortController | null = null;
  private activeReleaseWaiters: Array<() => void> = [];
  private liveQueue: Array<() => void> = [];
  private currentConcurrent = 0;
  private maxConcurrent = 0;
  private preemptionsIssued = 0;
  private backgroundSkippedBusy = 0;
  private liveRuns = 0;
  private backgroundRuns = 0;

  getStats(): SingleLaneStats {
    return {
      activeOwner: this.activeOwner,
      liveWaiting: this.liveQueue.length,
      maxConcurrentLocal: this.maxConcurrent,
      preemptionsIssued: this.preemptionsIssued,
      backgroundSkippedBusy: this.backgroundSkippedBusy,
      liveRuns: this.liveRuns,
      backgroundRuns: this.backgroundRuns,
    };
  }

  private waitForIdle(): Promise<void> {
    if (this.activeOwner === 'none') return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.activeReleaseWaiters.push(resolve);
    });
  }

  private releaseLane(): void {
    this.currentConcurrent = Math.max(0, this.currentConcurrent - 1);
    this.activeOwner = 'none';
    this.activeBackgroundController = null;

    if (this.liveQueue.length > 0) {
      const next = this.liveQueue.shift()!;
      next();
      return;
    }
    const waiters = this.activeReleaseWaiters;
    this.activeReleaseWaiters = [];
    for (const w of waiters) w();
  }

  async runLive<T>(fn: () => Promise<T>): Promise<T> {
    // If a background local job owns the lane, preempt it immediately and wait.
    if (this.activeOwner === 'background' && this.activeBackgroundController) {
      this.preemptionsIssued += 1;
      this.activeBackgroundController.abort();
      await this.waitForIdle();
    } else if (this.activeOwner === 'live') {
      await new Promise<void>((resolve) => {
        this.liveQueue.push(resolve);
      });
    }

    this.activeOwner = 'live';
    this.currentConcurrent += 1;
    if (this.currentConcurrent > this.maxConcurrent) {
      this.maxConcurrent = this.currentConcurrent;
    }
    this.liveRuns += 1;
    try {
      return await fn();
    } finally {
      this.releaseLane();
    }
  }

  async runBackground<T>(
    fn: (signal: AbortSignal) => Promise<T>,
  ): Promise<{ status: 'completed'; value: T } | { status: 'skipped_busy' } | { status: 'preempted' }> {
    // Never start background local inference if live work is running or queued.
    if (this.activeOwner !== 'none' || this.liveQueue.length > 0) {
      this.backgroundSkippedBusy += 1;
      return { status: 'skipped_busy' };
    }

    const controller = new AbortController();
    this.activeOwner = 'background';
    this.activeBackgroundController = controller;
    this.currentConcurrent += 1;
    if (this.currentConcurrent > this.maxConcurrent) {
      this.maxConcurrent = this.currentConcurrent;
    }
    this.backgroundRuns += 1;

    try {
      const value = await fn(controller.signal);
      if (controller.signal.aborted) {
        return { status: 'preempted' };
      }
      return { status: 'completed', value };
    } catch (err) {
      if (controller.signal.aborted) {
        return { status: 'preempted' };
      }
      throw err;
    } finally {
      this.releaseLane();
    }
  }
}

export interface ReadTimePipelineOptions {
  readonly enabled: boolean;
  readonly mutex?: SingleLaneInferenceMutex;
  readonly jobs?: readonly PipelineJobDefinition[];
}

/**
 * Opt-in read-time background pipeline scheduler triggered after turn delivery
 * while the player reads. Default disabled (`enabled: false`).
 */
export class ReadTimePipelineScheduler {
  readonly enabled: boolean;
  readonly mutex: SingleLaneInferenceMutex;
  private readonly jobs: PipelineJobDefinition[];
  private inflight: Promise<PipelineRunSummary> | null = null;

  constructor(options: ReadTimePipelineOptions) {
    this.enabled = Boolean(options.enabled);
    this.mutex = options.mutex ?? new SingleLaneInferenceMutex();
    this.jobs = options.jobs ? [...options.jobs] : [];
  }

  registerJob(job: PipelineJobDefinition): void {
    this.jobs.push(job);
  }

  scheduleAfterTurn(context: Omit<PipelineJobContext, 'signal'>): Promise<PipelineRunSummary> {
    if (!this.enabled || this.jobs.length === 0) {
      return Promise.resolve({ enabled: this.enabled, receipts: [], observer_messages: [] });
    }

    const runPromise = (async (): Promise<PipelineRunSummary> => {
      const receipts: PipelineJobReceipt[] = [];
      const observerMessages: string[] = [];

      for (const job of this.jobs) {
        const started = Date.now();
        if (job.requiresCloud && context.airGapActive) {
          receipts.push({
            id: job.id,
            kind: job.kind,
            status: 'skipped_air_gap',
            duration_ms: 0,
            error: null,
          });
          observerMessages.push(`Background task "${job.id}" skipped (air-gap active).`);
          continue;
        }

        if (job.usesLocalInference) {
          try {
            const outcome = await this.mutex.runBackground((signal) =>
              job.run({ ...context, signal }),
            );
            const dur = Date.now() - started;
            if (outcome.status === 'skipped_busy') {
              receipts.push({ id: job.id, kind: job.kind, status: 'skipped_busy', duration_ms: dur, error: null });
              observerMessages.push(`Background task "${job.id}" deferred (local lane busy).`);
            } else if (outcome.status === 'preempted') {
              receipts.push({ id: job.id, kind: job.kind, status: 'preempted', duration_ms: dur, error: null });
              observerMessages.push(`Background task "${job.id}" preempted by live turn.`);
            } else {
              receipts.push({ id: job.id, kind: job.kind, status: 'completed', duration_ms: dur, error: null });
              observerMessages.push(`Background task "${job.id}" completed.`);
            }
          } catch (err) {
            receipts.push({
              id: job.id,
              kind: job.kind,
              status: 'failed',
              duration_ms: Date.now() - started,
              error: err instanceof Error ? err.message : String(err),
            });
            observerMessages.push(`Background task "${job.id}" failed cleanly.`);
          }
          continue;
        }

        // Non-local jobs (vector prefetch, ripple checks, off-screen overlay prep, cloud micro-helpers)
        const controller = new AbortController();
        try {
          await job.run({ ...context, signal: controller.signal });
          receipts.push({
            id: job.id,
            kind: job.kind,
            status: 'completed',
            duration_ms: Date.now() - started,
            error: null,
          });
          observerMessages.push(`Background task "${job.id}" completed.`);
        } catch (err) {
          receipts.push({
            id: job.id,
            kind: job.kind,
            status: 'failed',
            duration_ms: Date.now() - started,
            error: err instanceof Error ? err.message : String(err),
          });
          observerMessages.push(`Background task "${job.id}" failed cleanly.`);
        }
      }

      return {
        enabled: true,
        receipts,
        observer_messages: observerMessages,
      };
    })();

    this.inflight = runPromise;
    return runPromise;
  }

  async flush(): Promise<PipelineRunSummary | null> {
    if (!this.inflight) return null;
    const res = await this.inflight;
    this.inflight = null;
    return res;
  }
}
