/**
 * First-launch onboarding fork (`oq_ui_1`, B1 compliant) — Phase 1.5 closed-eye boot state:
 * - Pure #000000 void framing the horizontal cyan almond seam (ZERO gray SaaS card).
 * - Clinical: terse 1-screen briefing.
 * - Guided Watcher: 3-step diegetic filament intro.
 * - Exact privacy-loyalty line ("Nobody else sees these worlds. Only you, and the ledger.").
 * - Zero modal popups. >=56px touch targets.
 */
import type { EyeOnboardingTrack } from '../adapters/engine-session.js';
import { animateSpringEntrance, triggerHaptic } from '../gestures/springs.js';
import { ONBOARDING_COPY } from './observer-copy-b.js';

export interface OnboardingState {
  readonly track: EyeOnboardingTrack | null;
  readonly guidedStep: number;
  readonly pureHarness: boolean;
}

export function createInitialOnboardingState(pureHarness = true): OnboardingState {
  return { track: null, guidedStep: 1, pureHarness };
}

export function getGuidedStepDescriptor(stepNumber: number) {
  const idx = Math.max(0, Math.min(ONBOARDING_COPY.guided_steps.length - 1, stepNumber - 1));
  return ONBOARDING_COPY.guided_steps[idx]!;
}

export function advanceOnboardingState(state: OnboardingState): { next: OnboardingState; completed: boolean } {
  if (state.track === 'clinical') {
    return { next: state, completed: true };
  }
  if (state.track === 'guided') {
    if (state.guidedStep >= ONBOARDING_COPY.guided_steps.length) {
      return { next: state, completed: true };
    }
    return { next: { ...state, guidedStep: state.guidedStep + 1 }, completed: false };
  }
  return { next: state, completed: false };
}

export interface OnboardingCallbacks {
  readonly onComplete: (result: { readonly track: EyeOnboardingTrack; readonly pureHarness: boolean }) => void;
  readonly onHighlightNode?: (nodeId: string | null) => void;
  readonly onPreviewAperture?: (openAmount: number) => void;
}

export function mountOnboardingView(
  host: HTMLElement,
  initialPureHarness: boolean,
  callbacks: OnboardingCallbacks,
): () => void {
  let state = createInitialOnboardingState(initialPureHarness);

  const panel = document.createElement('section');
  panel.className = 'eye-onboarding';
  panel.setAttribute('aria-label', 'First-launch onboarding');
  panel.dataset['surface'] = 'onboarding';

  const makeBtn = (
    label: string,
    onClick: () => void,
    variant: 'default' | 'primary' | 'ghost' = 'default',
    active = false,
  ): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className =
      variant === 'primary'
        ? 'eye-btn eye-btn-primary'
        : variant === 'ghost'
          ? 'eye-btn eye-btn-ghost'
          : 'eye-btn';
    b.textContent = label;
    b.dataset['active'] = active ? 'true' : 'false';
    b.addEventListener('click', () => {
      triggerHaptic('tap');
      onClick();
    });
    return b;
  };

  const render = (): void => {
    panel.innerHTML = '';

    const topCluster = document.createElement('div');
    topCluster.className = 'eye-boot-top';

    const bottomCluster = document.createElement('div');
    bottomCluster.className = 'eye-boot-bottom';

    const privacy = document.createElement('p');
    privacy.className = 'eye-privacy-line';
    privacy.textContent = ONBOARDING_COPY.privacy_loyalty;

    const modeRow = document.createElement('div');
    modeRow.className = 'eye-mode-toggle';
    modeRow.appendChild(
      makeBtn(
        ONBOARDING_COPY.mode_pure_harness,
        () => {
          state = { ...state, pureHarness: true };
          render();
        },
        'default',
        state.pureHarness,
      ),
    );
    modeRow.appendChild(
      makeBtn(
        ONBOARDING_COPY.mode_workshop_bridge,
        () => {
          state = { ...state, pureHarness: false };
          render();
        },
        'default',
        !state.pureHarness,
      ),
    );

    if (state.track === null) {
      callbacks.onPreviewAperture?.(0);

      const eyebrow = document.createElement('span');
      eyebrow.className = 'eye-boot-eyebrow';
      eyebrow.textContent = 'SYSTEM // STANDBY';

      const title = document.createElement('h1');
      title.className = 'eye-boot-title';
      title.textContent = 'THE EYE';

      const prompt = document.createElement('p');
      prompt.className = 'eye-boot-copy';
      prompt.textContent = ONBOARDING_COPY.fork_prompt;

      topCluster.append(eyebrow, title, prompt);

      const row = document.createElement('div');
      row.className = 'eye-row';
      row.appendChild(
        makeBtn(
          ONBOARDING_COPY.clinical_label,
          () => {
            state = { ...state, track: 'clinical' };
            callbacks.onHighlightNode?.(null);
            callbacks.onPreviewAperture?.(0.14);
            render();
          },
          'primary',
        ),
      );
      row.appendChild(
        makeBtn(ONBOARDING_COPY.guided_label, () => {
          state = { ...state, track: 'guided', guidedStep: 1 };
          callbacks.onHighlightNode?.(getGuidedStepDescriptor(1).node_id);
          callbacks.onPreviewAperture?.(0.32);
          render();
        }),
      );

      bottomCluster.append(row, modeRow, privacy);
      panel.append(topCluster, bottomCluster);
      return;
    }

    if (state.track === 'clinical') {
      const eyebrow = document.createElement('span');
      eyebrow.className = 'eye-boot-eyebrow';
      eyebrow.textContent = 'BRIEFING // CLINICAL';

      const title = document.createElement('h1');
      title.className = 'eye-boot-title';
      title.textContent = ONBOARDING_COPY.clinical_screen.title;

      const p1 = document.createElement('p');
      p1.className = 'eye-boot-copy';
      p1.textContent = ONBOARDING_COPY.clinical_screen.line_1;

      const p2 = document.createElement('p');
      p2.className = 'eye-boot-copy';
      p2.textContent = ONBOARDING_COPY.clinical_screen.line_2;

      topCluster.append(eyebrow, title, p1, p2);

      const actions = document.createElement('div');
      actions.className = 'eye-row';
      actions.appendChild(
        makeBtn(
          ONBOARDING_COPY.clinical_screen.cta_enter,
          () => {
            triggerHaptic('portal');
            callbacks.onComplete({ track: 'clinical', pureHarness: state.pureHarness });
          },
          'primary',
        ),
      );
      actions.appendChild(
        makeBtn(
          'Back',
          () => {
            state = { ...state, track: null };
            callbacks.onPreviewAperture?.(0);
            render();
          },
          'ghost',
        ),
      );

      bottomCluster.append(actions, modeRow, privacy);
      panel.append(topCluster, bottomCluster);
      return;
    }

    const step = getGuidedStepDescriptor(state.guidedStep);
    callbacks.onHighlightNode?.(step.node_id);
    callbacks.onPreviewAperture?.(0.28 + step.step * 0.14);

    const eyebrow = document.createElement('span');
    eyebrow.className = 'eye-boot-eyebrow';
    eyebrow.textContent = `STEP 0${step.step} / 0${ONBOARDING_COPY.guided_steps.length}`;

    const title = document.createElement('h1');
    title.className = 'eye-boot-title';
    title.textContent = step.title;

    const body = document.createElement('p');
    body.className = 'eye-boot-copy';
    body.textContent = step.body;

    topCluster.append(eyebrow, title, body);

    const actions = document.createElement('div');
    actions.className = 'eye-row';
    const isLast = step.step >= ONBOARDING_COPY.guided_steps.length;
    actions.appendChild(
      makeBtn(
        isLast ? ONBOARDING_COPY.guided_finish : ONBOARDING_COPY.guided_next,
        () => {
          const res = advanceOnboardingState(state);
          if (res.completed) {
            triggerHaptic('portal');
            callbacks.onComplete({ track: 'guided', pureHarness: state.pureHarness });
          } else {
            state = res.next;
            render();
          }
        },
        'primary',
      ),
    );
    actions.appendChild(
      makeBtn(
        'Back',
        () => {
          if (state.guidedStep <= 1) {
            state = { ...state, track: null };
            callbacks.onHighlightNode?.(null);
            callbacks.onPreviewAperture?.(0);
          } else {
            state = { ...state, guidedStep: state.guidedStep - 1 };
          }
          render();
        },
        'ghost',
      ),
    );

    bottomCluster.append(actions, privacy);
    panel.append(topCluster, bottomCluster);
  };

  render();
  host.appendChild(panel);
  const anim = animateSpringEntrance(panel, { fromY: 8, fromScale: 0.995, durationMs: 420 });

  return () => {
    anim.cancel();
    panel.remove();
  };
}
