/**
 * First-launch onboarding fork (`oq_ui_1`, B1 compliant):
 * - Clinical: terse 1-screen briefing.
 * - Guided Watcher: 3-step diegetic filament intro.
 * - Exact privacy-loyalty line ("Nobody else sees these worlds. Only you, and the ledger.").
 * - Zero modal popups. >=56px touch targets.
 */
import type { EyeOnboardingTrack } from '../adapters/engine-session.js';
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
}

export function mountOnboardingView(
  host: HTMLElement,
  initialPureHarness: boolean,
  callbacks: OnboardingCallbacks,
): () => void {
  let state = createInitialOnboardingState(initialPureHarness);

  const panel = document.createElement('section');
  panel.className = 'eye-panel eye-onboarding';
  panel.setAttribute('aria-label', 'First-launch onboarding');
  panel.dataset['surface'] = 'onboarding';

  const makeBtn = (label: string, onClick: () => void, active = false): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'eye-btn';
    b.textContent = label;
    b.dataset['active'] = active ? 'true' : 'false';
    b.addEventListener('click', onClick);
    return b;
  };

  const render = (): void => {
    panel.innerHTML = '';

    const privacy = document.createElement('p');
    privacy.className = 'eye-privacy-line';
    privacy.textContent = ONBOARDING_COPY.privacy_loyalty;

    const modeRow = document.createElement('div');
    modeRow.className = 'eye-row';
    modeRow.appendChild(
      makeBtn(
        ONBOARDING_COPY.mode_pure_harness,
        () => {
          state = { ...state, pureHarness: true };
          render();
        },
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
        !state.pureHarness,
      ),
    );

    if (state.track === null) {
      const prompt = document.createElement('h2');
      prompt.className = 'eye-panel-title';
      prompt.textContent = ONBOARDING_COPY.fork_prompt;

      const row = document.createElement('div');
      row.className = 'eye-row';
      row.appendChild(
        makeBtn(ONBOARDING_COPY.clinical_label, () => {
          state = { ...state, track: 'clinical' };
          callbacks.onHighlightNode?.(null);
          render();
        }),
      );
      row.appendChild(
        makeBtn(ONBOARDING_COPY.guided_label, () => {
          state = { ...state, track: 'guided', guidedStep: 1 };
          callbacks.onHighlightNode?.(getGuidedStepDescriptor(1).node_id);
          render();
        }),
      );

      panel.append(prompt, privacy, modeRow, row);
      return;
    }

    if (state.track === 'clinical') {
      const title = document.createElement('h2');
      title.className = 'eye-panel-title';
      title.textContent = ONBOARDING_COPY.clinical_screen.title;
      const p1 = document.createElement('p');
      p1.className = 'eye-copy';
      p1.textContent = ONBOARDING_COPY.clinical_screen.line_1;
      const p2 = document.createElement('p');
      p2.className = 'eye-copy';
      p2.textContent = ONBOARDING_COPY.clinical_screen.line_2;
      const actions = document.createElement('div');
      actions.className = 'eye-row';
      actions.appendChild(
        makeBtn(
          ONBOARDING_COPY.clinical_screen.cta_enter,
          () => callbacks.onComplete({ track: 'clinical', pureHarness: state.pureHarness }),
          true,
        ),
      );
      actions.appendChild(
        makeBtn('Back', () => {
          state = { ...state, track: null };
          render();
        }),
      );
      panel.append(title, p1, p2, privacy, modeRow, actions);
      return;
    }

    const step = getGuidedStepDescriptor(state.guidedStep);
    callbacks.onHighlightNode?.(step.node_id);
    const meta = document.createElement('span');
    meta.className = 'eye-node-chip';
    meta.textContent = `STEP ${step.step} / ${ONBOARDING_COPY.guided_steps.length}`;
    const title = document.createElement('h2');
    title.className = 'eye-panel-title';
    title.textContent = step.title;
    const body = document.createElement('p');
    body.className = 'eye-copy';
    body.textContent = step.body;

    const actions = document.createElement('div');
    actions.className = 'eye-row';
    const isLast = step.step >= ONBOARDING_COPY.guided_steps.length;
    actions.appendChild(
      makeBtn(
        isLast ? ONBOARDING_COPY.guided_finish : ONBOARDING_COPY.guided_next,
        () => {
          const res = advanceOnboardingState(state);
          if (res.completed) {
            callbacks.onComplete({ track: 'guided', pureHarness: state.pureHarness });
          } else {
            state = res.next;
            render();
          }
        },
        true,
      ),
    );
    actions.appendChild(
      makeBtn('Back', () => {
        if (state.guidedStep <= 1) {
          state = { ...state, track: null };
          callbacks.onHighlightNode?.(null);
        } else {
          state = { ...state, guidedStep: state.guidedStep - 1 };
        }
        render();
      }),
    );
    panel.append(meta, title, body, privacy, actions);
  };

  render();
  host.appendChild(panel);
  return () => {
    panel.remove();
  };
}
