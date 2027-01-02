/**
 * Shared types for the M2 OS-native modular views (`apps/eye/src/ui/views/types.ts`).
 */
import type { EyeSession } from '../../adapters/engine-session.js';
import type { NativeBridge } from '../../native/bridge.js';
import type { ShowToastOptions } from '../toast.js';

export type M2TabId = 'stage' | 'worlds' | 'ledger' | 'settings';
export type M2RouteId =
  | 'hub'
  | M2TabId
  | 'models'
  | 'packs'
  | 'sync'
  | 'diagnostics'
  | 'cast'
  | 'terminal'
  | 'workshop';

export interface M2Prefs {
  playSerif: boolean;
  inkLuminance: number;
  reducedMotion: boolean;
  keepScreenOn: boolean;
  guidedVoice: boolean;
  rendererPref: 'auto' | 'webgl2' | 'canvas2d' | 'plain_text';
  textScale: 1 | 1.15 | 1.3;
  audioCues: boolean;
  observerLexicon: boolean;
  onboardingDone: boolean;
  onboardingTrack: 'clinical' | 'guided';
}

export interface M2StageTurn {
  readonly id: string;
  readonly meta: string;
  readonly speaker?: string;
  readonly body: string;
  readonly kind: 'narration' | 'input' | 'system';
  readonly accent?: boolean;
}

export interface M2ViewContext {
  readonly session: EyeSession;
  readonly bridge: NativeBridge;
  readonly prefs: M2Prefs;
  readonly turns: M2StageTurn[];
  readonly streaming: boolean;
  readonly workbenchActive: boolean;
  readonly setPrefs: (patch: Partial<M2Prefs>) => void;
  readonly pushRoute: (route: M2RouteId) => void;
  readonly selectTab: (tab: M2TabId) => void;
  readonly goHome: () => void;
  readonly popRoute: () => void;
  readonly openPalette: () => void;
  readonly openOnboarding?: () => void;
  readonly openExitRitual?: () => void;
  readonly recenterMotion?: () => void;
  readonly label: (plain: string) => string;
  readonly toast: (msg: string, opts?: ShowToastOptions) => void;
  readonly toggleWorkbench: () => void;
  readonly updateBackdrop: () => void;
  readonly fireWireBurst: (originId?: string) => void;
  readonly dispatchPrompt: (text: string) => void;
  readonly abortStream: () => void;
  readonly runDryRun: (text: string) => Promise<void>;
  readonly appendSystemTurn: (meta: string, body: string) => void;
  readonly refreshHeader: () => void;
  readonly openPreviewTts?: () => void;
  readonly getActiveModelLabel?: () => string;
  readonly getRendererStatus: () => {
    mode: string;
    detail: string;
    fpsNote: string;
  };
  readonly getSyncSummary: () => string;
  readonly getInstalledPackCount: () => number;
}

export interface M2MountedView {
  readonly element: HTMLElement;
  dispose?: () => void;
  updateStream?: (phase: string, text: string, statusText: string) => void;
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
