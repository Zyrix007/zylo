/**
 * Native Inset & Lifecycle Synchronizer (`apps/eye/src/native/insets.ts`)
 *
 * Writes real `WindowInsetsCompat` values (including IME height) onto CSS custom
 * properties so `m2-native.css` composes cleanly on targetSdk 36 edge-to-edge
 * gesture and 3-button Android navigation bars without `visualViewport` jitter.
 */
import type { LifecyclePayload, NativeBridge, SystemInsets } from './bridge.js';

export function applySystemInsets(rootEl: HTMLElement, insets: SystemInsets): void {
  rootEl.style.setProperty('--inset-top', `${Math.max(0, Math.round(insets.top))}px`);
  rootEl.style.setProperty('--inset-bottom', `${Math.max(0, Math.round(insets.bottom))}px`);
  rootEl.style.setProperty('--inset-left', `${Math.max(0, Math.round(insets.left))}px`);
  rootEl.style.setProperty('--inset-right', `${Math.max(0, Math.round(insets.right))}px`);
  rootEl.style.setProperty('--inset-ime', `${Math.max(0, Math.round(insets.imeBottom))}px`);
  rootEl.dataset['navMode'] = insets.navMode;
  rootEl.dataset['imeOpen'] = insets.imeBottom > 24 ? 'true' : 'false';
}

export function bindNativeInsetsAndLifecycle(
  rootEl: HTMLElement,
  bridge: NativeBridge,
  onLifecycle: (payload: LifecyclePayload) => void,
): () => void {
  let disposed = false;
  void bridge.getSystemInsets().then((insets) => {
    if (!disposed) applySystemInsets(rootEl, insets);
  });
  const detachInsets = bridge.onSystemInsets((insets) => {
    if (!disposed) applySystemInsets(rootEl, insets);
  });
  const detachLifecycle = bridge.onLifecycle((payload) => {
    if (!disposed) {
      rootEl.dataset['lifecycle'] = payload.state;
      onLifecycle(payload);
    }
  });
  return () => {
    disposed = true;
    detachInsets();
    detachLifecycle();
  };
}
