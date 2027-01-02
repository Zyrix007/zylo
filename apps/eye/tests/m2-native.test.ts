import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_PACK_CATALOG,
  createNativeBridge,
  rubberband,
  shouldDismissSwipe,
  type TauriInvokeLike,
} from '../dist/index.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const EYE_ROOT = path.resolve(TEST_DIR, '..');

describe('M2 OS-Native Redesign — Tauri v2 bridge, edge-back physics, and CSS discipline', () => {
  it('degrades honestly in web preview mode with empty-app Packs, local-only Sync, and no raw vault leaks', async () => {
    const bridge = createNativeBridge({ tauri: null });
    assert.equal(bridge.isNative, false);
    assert.equal(bridge.hasInstalledTtsPack(), false);

    assert.equal(await bridge.vaultHas('byom_api_key'), false);
    assert.equal(await bridge.vaultSet('byom_api_key', 'sk-secret-value'), true);
    assert.equal(await bridge.vaultHas('byom_api_key'), true);
    await bridge.vaultDelete('byom_api_key');
    assert.equal(await bridge.vaultHas('byom_api_key'), false);

    const packs = await bridge.packsList();
    assert.equal(packs.length, DEFAULT_PACK_CATALOG.length);
    for (const p of packs) {
      assert.equal(p.installed, false);
      assert.equal(p.spdxLicense, 'Apache-2.0');
    }
    const installRes = await bridge.packsInstall('pack_tts_phonon_en');
    assert.equal(installRes.ok, false);

    const sync = await bridge.syncStatus();
    assert.equal(sync.backend, 'local_only');
    assert.equal(sync.connected, false);
  });

  it('forwards native Tauri v2 commands and invokes app_exit_allowed only when back is unconsumed', async () => {
    const calls: Array<{ cmd: string; args?: Record<string, unknown> | undefined }> = [];
    const handlers = new Map<string, (ev: { payload: unknown }) => void>();

    const mockTauri: TauriInvokeLike = {
      async invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
        calls.push({ cmd, args });
        if (cmd === 'get_system_insets') {
          return { top: 32, bottom: 24, left: 0, right: 0, imeBottom: 280, navMode: 'gesture' } as T;
        }
        if (cmd === 'vault_has') return true as T;
        if (cmd === 'packs_list') {
          return [{ ...DEFAULT_PACK_CATALOG[1]!, installed: true, diskBytes: 64 * 1024 * 1024 }] as T;
        }
        return undefined as T;
      },
      async listen(event, handler) {
        handlers.set(event, handler);
        return () => { handlers.delete(event); };
      },
    };

    const bridge = createNativeBridge({ tauri: mockTauri });
    assert.equal(bridge.isNative, true);

    const insets = await bridge.getSystemInsets();
    assert.equal(insets.imeBottom, 280);
    assert.equal(insets.navMode, 'gesture');

    bridge.haptic('success');
    assert.ok(calls.some((c) => c.cmd === 'haptic_impact' && c.args?.['kind'] === 'success'));

    await bridge.packsList();
    assert.equal(bridge.hasInstalledTtsPack(), true);

    let consumed = true;
    const unlisten = bridge.onBackPressed(() => consumed);
    handlers.get('zylo://back-pressed')?.({ payload: {} });
    await Promise.resolve();
    assert.equal(calls.some((c) => c.cmd === 'app_exit_allowed'), false);

    consumed = false;
    handlers.get('zylo://back-pressed')?.({ payload: {} });
    await Promise.resolve();
    assert.equal(calls.some((c) => c.cmd === 'app_exit_allowed'), true);
    unlisten();
  });

  it('enforces rubber-band damping and velocity-aware swipe-back dismissal', () => {
    const rSmall = rubberband(20, 400);
    const rLarge = rubberband(400, 400);
    assert.ok(rSmall > 0 && rSmall < 20);
    assert.ok(rLarge > rSmall && rLarge < 220);

    assert.equal(shouldDismissSwipe(10, 0.5, 390), false, 'Below minimum distance must not dismiss');
    assert.equal(shouldDismissSwipe(60, 0.14, 390), true, 'Quick flick past 48px must dismiss');
    assert.equal(shouldDismissSwipe(150, 0.02, 390), true, 'Drag past 34% width must dismiss');
    assert.equal(shouldDismissSwipe(60, 0.02, 390), false, 'Slow short drag must cancel');
  });

  it('enforces clean motion discipline, fine-pointer hover gates, and zero stray cyan in m2-native.css', () => {
    const css = fs.readFileSync(path.join(EYE_ROOT, 'styles', 'm2-native.css'), 'utf8');
    const html = fs.readFileSync(path.join(EYE_ROOT, 'index.html'), 'utf8');

    assert.ok(!css.includes('transition: all'), 'Must never use transition: all');
    assert.ok(css.includes('@media (hover: hover) and (pointer: fine)'), 'Hover/keycaps must be gated to fine pointer');
    assert.ok(css.includes('prefers-reduced-motion: reduce'));
    assert.ok(css.includes('[data-reduced-motion="true"]'));
    assert.ok(css.includes('--inset-ime'));
    assert.ok(!/#00e5ff|0,\s*229,\s*255/i.test(css));
    assert.ok(!/--eye-font-mono|--lab-tungsten-line|--lab-tungsten-dim/.test(css), 'No undefined CSS tokens allowed');
    assert.ok(/\.m2-ambient-stage\s*\{[^}]*opacity:\s*1\s*;/.test(css), 'Must not double-dim WebGL2 field via CSS opacity');
    assert.ok(css.includes('.m2-hub-header *'), 'Hidden Hub header descendants must disable pointer-events');
    assert.ok(css.includes('data-surface="hub"'), 'Must define Hub floating constellation visibility rules');
    assert.ok(html.includes('#060709'));
    assert.ok(html.includes('mountM2NativeApp'));
    assert.ok(html.includes('./dist/ui/shell-v2.js'), 'index.html must load shell-v2.js directly for lean active bundle');
    assert.ok(html.includes('m2-native.css'));

    const shellTs = fs.readFileSync(path.join(EYE_ROOT, 'src', 'ui', 'shell-v2.ts'), 'utf8');
    const modelsTs = fs.readFileSync(path.join(EYE_ROOT, 'src', 'ui', 'views', 'models.ts'), 'utf8');
    assert.ok(shellTs.includes('createHubPulseOverlay'), 'shell-v2.ts must mount hub-pulse overlay');
    assert.ok(css.includes('.m2-wire-pulse.is-gold') && css.includes('.m2-wire-pulse.is-cyan'), 'CSS must define simultaneous gold + cyan pulses');
    assert.ok(css.includes('.m2-wake-iris'), 'CSS must define cold-boot optical iris overlay');
    assert.ok(!css.includes('mix-blend-mode: screen'), 'Ambient stage must not use offscreen mix-blend-mode: screen');
    assert.ok(!css.includes('feTurbulence'), 'Grain veil must not run CPU feTurbulence SVG filter');
    assert.ok(/\.m2-toast\s*\{[^}]*top:\s*calc\(var\(--inset-top\)\s*\+\s*70px\)/.test(css), 'Toast must anchor below topbar');
    assert.ok(modelsTs.includes('formatSpecLabel') && modelsTs.includes('formatEndpointStatus'), 'models.ts must format raw internal IDs and enums');
    assert.ok(!modelsTs.includes('`Compatibility seals · ${ctx.session.getBlindSpecRef()}`'), 'models.ts must not render raw mem_decision-* ref');

    const worldsTs = fs.readFileSync(path.join(EYE_ROOT, 'src', 'ui', 'views', 'worlds.ts'), 'utf8');
    assert.ok(worldsTs.includes('New World Slot') && worldsTs.includes('m2-world-vines'), 'worlds.ts must restore New World Slot and connecting branch thread');
    assert.ok(worldsTs.includes("'Gallery'") && worldsTs.includes("'State'") && worldsTs.includes("'Timeline'"), 'worlds.ts must restore Gallery/State/Timeline strip');
    assert.ok(css.includes('.m2-world-vines') && css.includes('.m2-world-card.is-right'), 'CSS must style staggered 2.5D museum plates and branch vines');
  });

  it('wires Phase B motion-tilt, SSE replay/abort, HTTP probe, and store IPC hooks cleanly', async () => {
    const calls: Array<{ cmd: string; args?: Record<string, unknown> | undefined }> = [];
    const listeners = new Map<string, (ev: { payload: unknown }) => void>();
    const mockTauri: TauriInvokeLike = {
      async invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
        calls.push({ cmd, args });
        if (cmd === 'sse_open') return 'stream_abc' as T;
        if (cmd === 'sse_abort') return true as T;
        if (cmd === 'sse_replay') {
          return [{ streamId: 'stream_abc', seq: 2, kind: 'data', data: '{"ok":true}' }] as T;
        }
        if (cmd === 'store_get') return '{"v":1}' as T;
        if (cmd === 'store_list') return ['worlds/a.json'] as T;
        if (cmd === 'snapshot_restore') return 'checkpoint-data' as T;
        return undefined as T;
      },
      async listen(event, handler) {
        listeners.set(event, handler);
        return () => { listeners.delete(event); };
      },
    };

    const bridge = createNativeBridge({ tauri: mockTauri });
    const tilts: Array<{ gx: number; gy: number; sensor: string }> = [];
    const detachTilt = bridge.onMotionTilt((p) => tilts.push(p));
    listeners.get('zylo://motion-tilt')?.({
      payload: { gx: 1.8, gy: -0.4, sensor: 'game_rotation_vector', timestampMs: 100 },
    });
    assert.equal(tilts.length, 1);
    assert.equal(tilts[0]?.gx, 1, 'Tilt gx must clamp to [-1, 1]');
    assert.equal(tilts[0]?.gy, -0.4);
    detachTilt();

    await bridge.setMotionTiltEnabled(false);
    assert.ok(calls.some((c) => c.cmd === 'set_motion_tilt_enabled' && c.args?.['enabled'] === false));

    const sid = await bridge.sseOpen({ url: 'http://127.0.0.1:8000/v1/chat/completions', runtime: 'litert_lm' });
    assert.equal(sid, 'stream_abc');
    const replayed = await bridge.sseReplay('stream_abc', 1);
    assert.equal(replayed.length, 1);
    assert.equal(await bridge.sseAbort('stream_abc'), true);

    assert.equal(await bridge.storePut('worlds/a.json', '{"v":1}'), true);
    assert.equal(await bridge.storeGet('worlds/a.json'), '{"v":1}');
    assert.deepEqual(await bridge.storeList(), ['worlds/a.json']);
    assert.equal(await bridge.snapshotSave('chk_1', 'checkpoint-data'), true);
    assert.equal(await bridge.snapshotRestore('chk_1'), 'checkpoint-data');
  });
});
