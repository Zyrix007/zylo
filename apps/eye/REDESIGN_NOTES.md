# M2 OS-Native Redesign Notes (`exp/m2-os-native-redesign` vs Phase 1.8 `d2741f2`)

Experimental branch built assuming native Android integration through Tauri v2 (`targetSdk 36`, edge-to-edge insets, IME docking, predictive back, foreground/background lifecycle, Android Keystore, optional pure-data Packs, and optional GitHub-only private repo sync).

The frozen spine stays unchanged (`0 B` diff): `src/` (`c573d9e`), `zylo-dev/src/ipc.ts` (`e511fbf`), root `package.json`, and `apps/eye/src/graphics/`.

## Side-by-Side: Phase 1.8 vs M2 OS-Native

| Area | Phase 1.8 (`feat/phase18-design-lab` @ `d2741f2`) | M2 OS-Native (`exp/m2-os-native-redesign`) |
| --- | --- | --- |
| Primary Entry | Modal hub shell over 3D field; sheets open over it | **Stage-first shell** (`src/ui/shell-v2.ts`) with a persistent 4-tab rail: `Stage`, `Worlds`, `Ledger`, `Settings` |
| Responsive Layout | Single centered column | Bottom thumb rail below `860px`; adaptive left studio rail at `>=860px` |
| Navigation & Back | `<- Back` button + browser history intercepts | Push/pop route stack, Android back routing via `bridge.onBackPressed`, and left-edge (`28px`) rubber-banded swipe-back (`src/gestures/edge-back.ts`) |
| Toast Architecture | Two competing rails (`showObserverToast` + `showUndoToast`) | Single unified top-layer `popover="manual"` toast queue (`src/ui/toast.ts`) with Stage composer clearance (`bottom` lifted above composer + utility bar on both mobile and desktop) and reduced-motion centering |
| CSS Surface | `styles/eye.css` (`3,571` lines) | `styles/m2-native.css` (`1,515` lines, `8.21 KB gz` combined with `design-tokens.css`), `transform`/`opacity` transitions only, zero `transition: all` |
| Keyboard Affordances | Keycaps (`1–6`, `K`) shown on touch | `.m2-kbd` and hover styles strictly gated behind `@media (hover: hover) and (pointer: fine)` |
| View Modularity | Monolithic `lifecycle.ts` (`1,412` lines) | 8 focused views under `src/ui/views/`: `stage.ts`, `worlds.ts`, `ledger.ts`, `settings.ts`, `models.ts`, `packs.ts`, `sync.ts`, `diagnostics.ts` |
| Empty-App Extensions | No Packs/Sync/Keystore/TTS UI | `Settings -> Packs` (Apache-2.0 pure-data DLC plaques, zero bundled weights), `Settings -> Sync` (local-only default + optional GitHub OAuth Device Flow), Keystore presence-only stub on web, conditional TTS rail hidden when no voice pack is installed |
| Difficulty Ladder | Horizontal row of long pills | 5-segment instrument bar (`L1`–`L5`, `role="radiogroup"`) with live `crystallization.policy` readout below |
| Disabled Primary CTA | Heavy faded solid slab | Calm hairline ghost outline (`.m2-btn-primary:disabled`) |

Legacy `styles/eye.css` and previous UI modules remain on disk solely so Phase 1.5–1.8 unit tests continue to pass untouched; `index.html` loads only `design-tokens.css`, `m2-native.css`, and `dist/ui/shell-v2.js`.

## Tauri v2 IPC Contract (`src/native/bridge.ts`)

| Command / Event | Purpose | Web Preview Fallback |
| --- | --- | --- |
| `get_system_insets` / `insets_changed` | Edge-to-edge `WindowInsetsCompat` + IME height mapped to `--inset-*` and `data-ime-open` | CSS `env(safe-area-inset-*)` + `visualViewport` resize |
| `on_back_pressed` / `app_exit_allowed` | Route Android predictive back to sub-view pop / palette dismiss; allow exit only at root | Browser Escape / left-edge swipe |
| `app_lifecycle` | Pause WebGL2 / reduce presence when backgrounded | `visibilitychange` listener |
| `set_keep_screen_on` | Hold screen awake during local LLM generation | Wake Lock API best-effort |
| `haptic_impact` | Native Android micro-haptics | `navigator.vibrate` when supported |
| `vault_has` / `vault_set` / `vault_delete` | Android Keystore storage for BYOM API keys | In-memory presence-only stub (raw keys never persisted) |
| `hardware_probe` | SoC, RAM, storage, thermal, battery telemetry | Browser capability snapshot (`Unavailable` where restricted) |
| `packs_list` / `packs_install` / `packs_remove` | Optional pure-data Packs (`pack_archivist_needle3`, `pack_tts_phonon_en`, `pack_tts_kitten_en`) | Honest `Requires Android shell` plaque |
| `tts_stream_scene` | Stream English scene narration when a TTS pack is installed | Hidden on Stage until installed |
| `sync_status` / `sync_github_device_start` / `sync_disconnect` | Optional GitHub-only private repo sync (no accounts, no hosted DB) | Local-only offline state |

## Status of Phase 1.8 Open QA Items (`oq_p18_qa`)

- **(a) Cyan/teal tint in frozen `apps/eye/src/graphics/`:** **Unchanged (documented).** `apps/eye/src/graphics/` is frozen at `0 B` diff, so its internal shader tint remains untouched. All chrome in `m2-native.css` stays strictly within the Darkroom Instrument palette (`#060709`, `#101318`, `#171B22`, `#F2EFE9`, `#E5A94C`).
- **(b) Double toast in Settings:** **Fixed.** Unified into `createToastController` (`toastCount: 1` verified in Playwright).
- **(c) `1 entries` pluralization:** **Fixed.** Uses `pluralize()` (`1 entry`, `1 canon note`, `1 point`, `1 profile`).
- **(d) Uppercase leaks (`EMPTY`, `LEDGER`, `PLAYER`, `PURE HARNESS`):** **Fixed.** Sentence-case Observer labels across all 8 views.
- **(e) Playful error wording:** **Fixed.** Plain active Observer copy with `0` exclamation marks verified across all 13 captured states.
- **(f) `#060709` standby & offline `Inter .woff2`:** `#060709` theme-color and background applied in `index.html`. **Honest gap:** `assets/fonts/` still ships only `source-serif-4-latin-400.woff2` (`20,088 B`); `Inter` is not self-hosted yet and falls back cleanly to the Android system UI sans offline.

## Verification Ledger

- **TypeScript:** `npx tsc -p apps/eye/tsconfig.json` and `npx tsc -p apps/eye/tsconfig.test.json` — **0 errors**
- **Tests:** `49/49` passing (`8/8` suites, including `m2-native.test.ts`)
- **A4 Bundle-Graph Audit:** `0 violations` (`zylo-core:src` 40, `zylo-core:dist` 40, `bridge:src` 15, `bridge:dist` 15, `eye:src` 46, `eye:dist` 46)
- **Frozen Diffs:** `src/` `0 B` (`c573d9e`), `zylo-dev/src/ipc.ts` `0 B` (`e511fbf`), `package.json` `0 B`, `apps/eye/src/graphics/` `0 B`
- **Byte Ledger (`.d.ts` / `.map` / `scripts/` / `tests/` excluded):**
  - Active M2 served (`index.html` + `design-tokens.css` + `m2-native.css` + `assets/` + ES-traced JS from `shell-v2.js`): **37 files | `444,266 B` (`433.85 KB`) raw | `131,863 B` (`128.77 KB`) gz** (`<= 200 KB gz` budget; `71.23 KB gz` headroom)
  - Active M2 JS only: 33 files | `382,820 B` (`373.85 KB`) raw | `102,543 B` (`100.14 KB`) gz
  - Active M2 CSS only: 2 files | `39,730 B` (`38.80 KB`) raw | `8,406 B` (`8.21 KB`) gz
  - All `apps/eye/` runtime excluding legacy `eye.css`: 50 files | `667,161 B` (`651.52 KB`) raw | `187,075 B` (`182.69 KB`) gz
  - All `apps/eye/` runtime including legacy `eye.css`: 51 files | `753,312 B` (`735.66 KB`) raw | `201,454 B` (`196.73 KB`) gz
  - Compatible with the `<= 25 MB` `arm64-v8a` Tauri v2 Empty App APK target (zero bundled models/voices/canon).
- **Playwright Visual & DOM Audit** (SwiftShader CPU WebGL — **not** a substitute for real phone GPU fps):
  - `13` states captured across `390×844@2x` (touch/coarse pointer) and `1440×900` (fine pointer)
  - `0` console errors, `0` page errors, `0` horizontal overflow, `0` exclamation marks
  - `0` targets below `56px` across every captured screen
  - `0` `.m2-kbd` keycaps visible on mobile; `4` visible inside the desktop command palette
  - `1` toast max, clearing Stage composer + utility strip cleanly on mobile and desktop

## Side-by-Side Phone Checklist (`http://127.0.0.1:4173`)

Run `node apps/eye/dev-server.mjs` and compare against Phase 1.8 on your phone:

1. **Cold start & Stage:** Check `#060709` void readability, `Empty ledger ready`, and tap `Load preview scene` (toast should float cleanly above the composer with zero overlap).
2. **Reading & Composer:** Scroll `Meridian Relay`, toggle `Serif reading font` in Settings, and verify zero stray keycap badges (`1–6`, `K`) on touch.
3. **Edge-swipe back:** From `Settings -> Packs`, `Sync`, `Models and seals`, or `Diagnostics`, drag from the left `28px` edge to pop back.
4. **Difficulty Ladder & Packs:** Check the `L1–L5` 5-segment selector in `Models and seals` and the ghost hairline `Requires Android shell` buttons in `Packs`.
5. **Single toast & reduced motion:** Toggle switches in `Settings` (one toast only), then enable `Reduced motion` and confirm toasts stay centered with instant opacity feedback.
