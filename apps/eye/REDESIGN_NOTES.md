# M2 Living-Instrument Redesign Notes (`exp/m2-os-native-redesign`)

Experimental branch fusing **Phase 1.8 (`feat/phase18-design-lab` @ `d2741f2`)'s visual soul** (full-brightness living WebGL2 3-plane filament field, iconic `1+5` floating smoked-glass constellation hub, almond eyelid aperture wake, portal fly-through streak, and staggered museum world plates) with **M2's clean Tauri v2 Android engineering spine** (`native/bridge.ts`, `native/insets.ts`, `gestures/edge-back.ts`, single unified `toast.ts`, modular `views/*`, Packs/Sync/Models/Diagnostics, strict touch-vs-fine-pointer gating, and lean CSS).

All four frozen paths remain unchanged (`0 B` diff vs Phase 1.8 `d2741f2` / `e91f322`): `src/`, `zylo-dev/src/ipc.ts`, root `package.json`, and `apps/eye/src/graphics/`.

## What Changed From `e91f322` (Rejected Flat Chat Pass)

| Area | `e91f322` (Rejected) | Current `exp/m2-os-native-redesign` |
| --- | --- | --- |
| Primary Entry | Empty flat Stage screen with opaque tab bar | **Full-bleed floating `1+5` filament Hub** (`mountVoidNodeLayer`) with live instrument readouts on every plaque (`1 index`, `0 profiles`, `Empty ledger`, `0 snapshots`, `Unprobed`, `Local · 0 packs`) |
| Living WebGL2 Field | Double-dimmed (`0.08–0.28` shader × `0.24` CSS = `1.9%–6.7%` visible) | **Single opacity source** (`.m2-ambient-stage { opacity: 1 }`): `0.92` Hub (Kawase bloom on), `0.46` smoked-glass sheets, `0.44` empty Stage, `0.22` reading Stage |
| Glass & Depth | Mostly opaque `#101318` cards hiding the canvas | Smoked optical frosted glass (`rgba(14,17,23,0.56–0.78)` + `blur(20px) saturate(1.32)` + top specular hairline), corner rangefinder counter-parallax, bone/tungsten almond aperture wake (`0.50 -> 1.0`), directional portal streak, and blackout loading pulse |
| Navigation Chrome | Heavy full-bleed opaque bottom slab on every root tab | **Hidden on Hub** (pure constellation); sleek **floating smoked-glass pill dock** on root sub-tabs (`Stage`, `Worlds`, `Ledger`, `Settings`), morphing to a floating left studio rail at `>=860px` |
| Hub-to-View Plumbing | No Hub route or Back-to-Hub trigger | Node taps fly through WebGL2 knots (`flyThroughToNode`); top-bar Back buttons, Android `onBackPressed`, and left-edge `28px` rubber-banded swipe-back pop cleanly back to Hub (exit only from Hub) |
| Worlds Gallery | Flat 2-column grid | Phase 1.8 **staggered dual-column museum plates** (`300x400` orbital/arch/beam/grid SVG art + warm tungsten pinpoints + styled `.eye-fuzzy-mark`) |
| Empty Stage | Bare text + oversized stacked slabs | Smoked-glass centered instrument plaque with concentric bone/tungsten aperture emblem |
| Entry Bundle | `index.html` imported `dist/index.js` (pulled legacy UI = `190.76 KB gz`) | `index.html` imports **`./dist/ui/shell-v2.js` directly** (`147.43 KB gz`, `-43.3 KB gz` saved on cold fetch) |
| Touch Hygiene & Copy | Static desktop hint text risk; stale switch subtitles | `.eye-capsule-kbd`, `.m2-kbd`, `.m2-hub-cmd-kbd`, and `.m2-hint-kbd` strictly gated behind `@media (hover: hover) and (pointer: fine)`; touch sees icon trigger + `"Drag field · Tap node to open"`; Settings switch subtitles update live on toggle |

## Bugs Found & Fixed During Visual/DOM Verification

1. **WebGL2 double-dimming:** Removed `.m2-ambient-stage { opacity: 0.24 }` so `bgCtrl.setPresenceOpacity(...)` is the sole brightness control.
2. **Hidden Hub header click interception (caught by Playwright):** Added `.m2-shell:not([data-surface="hub"]) .m2-hub-header *` and blackout descendant `pointer-events: none !important` so the hidden reticle/command buttons never block sub-surface `Back` taps.
3. **Undefined CSS tokens on L1–L5 ladder & unstyled fuzzy `<mark>`:** Replaced `--eye-font-mono`, `--lab-tungsten-line`, `--lab-tungsten-dim` with defined tokens (`--eye-mono`, `--eye-border-active`, `--eye-cyan-dim`); styled `.eye-fuzzy-mark` in warm tungsten instead of default browser yellow.
4. **Reduced-motion plaque collapse:** Excluded `.eye-void-capsule` from `transform: none !important` inside `@media (prefers-reduced-motion: reduce)` so inline knot coordinates stay positioned while still disabling scale/parallax/streak motion.
5. **Stale Settings toggle subtitles:** Converted `createSwitchRow` subtitles to live callbacks so flipping `Serif reading font`, `Reduced motion`, `Plain text stage`, or `Preview scene fixture` updates the row description immediately.
6. **Direct lean entry import:** Pointed `index.html` at `./dist/ui/shell-v2.js` instead of `./dist/index.js` (leaving `dist/index.js` exports intact for tests).

## Tauri v2 IPC Contract (`src/native/bridge.ts`)

| Command / Event | Purpose | Web Preview Fallback |
| --- | --- | --- |
| `get_system_insets` / `insets_changed` | Edge-to-edge `WindowInsetsCompat` + IME height mapped to `--inset-*` and `data-ime-open` | CSS `env(safe-area-inset-*)` + `visualViewport` resize |
| `on_back_pressed` / `app_exit_allowed` | Route Android predictive back to sub-view pop / palette dismiss / Hub return; allow exit only at Hub | Browser Escape / left-edge swipe |
| `app_lifecycle` | Pause WebGL2 / reduce presence when backgrounded | `visibilitychange` listener |
| `set_keep_screen_on` | Hold screen awake during local LLM generation | Wake Lock API best-effort |
| `haptic_impact` | Native Android micro-haptics | `navigator.vibrate` when supported |
| `vault_has` / `vault_set` / `vault_delete` | Android Keystore storage for BYOM API keys | In-memory presence-only stub (raw keys never persisted) |
| `hardware_probe` | SoC, RAM, storage, thermal, battery telemetry | Browser capability snapshot (`Unavailable` where restricted) |
| `packs_list` / `packs_install` / `packs_remove` | Optional pure-data Packs (`pack_archivist_needle3`, `pack_tts_phonon_en`, `pack_tts_kitten_en`) | Honest `Requires Android shell` plaque |
| `tts_stream_scene` | Stream English scene narration when a TTS pack is installed | Hidden on Stage until installed |
| `sync_status` / `sync_github_device_start` / `sync_disconnect` | Optional GitHub-only private repo sync (no accounts, no hosted DB) | Local-only offline state |

## Status of Phase 1.8 Open QA Items (`oq_p18_qa`)

- **(a) Cyan/teal tint in frozen `apps/eye/src/graphics/`:** **Unchanged (frozen at `0 B`).** Chrome reticle, aperture seam, blackout pinpoint, plaques, and CSS stay strictly within Darkroom Instrument (`#060709`, `#101318`, `#171B22`, `#F2EFE9`, `#E5A94C`), harmonizing against the silver-cyan optical filaments inside the frozen WebGL2 shader.
- **(b) Double toast in Settings:** **Fixed.** Unified `createToastController` (`toastCount: 1` verified in Playwright).
- **(c) `1 entries` pluralization:** **Fixed.** `pluralize()` across all views and Hub readouts (`1 entry`, `1 index`, `1 profile`, `1 snapshot`, `1 canon note`).
- **(d) Uppercase leaks:** **Fixed.** Sentence-case Observer labels across Hub and all views.
- **(e) Playful error wording:** **Fixed.** Plain active Observer copy with `0` exclamation marks.
- **(f) `#060709` standby & offline `Inter .woff2`:** `#060709` theme-color and background active. **Honest gap:** `assets/fonts/` ships only `source-serif-4-latin-400.woff2`; `Inter` falls back cleanly to Android system UI sans offline.

## Verification Ledger

- **TypeScript:** `npx tsc -p apps/eye/tsconfig.json` and `npx tsc -p apps/eye/tsconfig.test.json` — **0 errors**
- **Tests:** `49/49` passing (`8/8` suites, including expanded `m2-native.test.ts` regression guards)
- **A4 Bundle-Graph Audit:** `0 violations` (`zylo-core:src:40`, `zylo-core:dist:40`, `bridge:src:15`, `bridge:dist:15`, `eye:src:46`, `eye:dist:46`)
- **Frozen Diffs vs `d2741f2`:** `src/` `0 B`, `zylo-dev/src/ipc.ts` `0 B`, root `package.json` `0 B`, `apps/eye/src/graphics/` `0 B`
- **Byte Ledger (level-9 gzip, `.d.ts`/`.map`/`scripts/`/`tests/` excluded):**
  - Active served (`index.html` + `design-tokens.css` + `m2-native.css` + `assets/` + ES-traced JS from `./dist/ui/shell-v2.js`): **40 files | `524,096 B` (`511.81 KB`) raw | `150,972 B` (`147.43 KB`) gz** (`52.57 KB gz` headroom under `200 KB gz`)
  - Active JS only (`shell-v2.js` traced): **36 files | `445,713 B` (`435.27 KB`) raw | `118,790 B` (`116.01 KB`) gz**
  - Active CSS only (`design-tokens.css` + `m2-native.css`): **2 files | `56,663 B` (`55.33 KB`) raw | `11,260 B` (`11.00 KB`) gz** (`m2-native.css`: `2,148` lines vs legacy `eye.css`: `3,571` lines)
- **Playwright Visual & DOM Audit** (SwiftShader CPU WebGL — **not** a substitute for real phone GPU fps):
  - Mobile `390×844@2x` (`has_touch=True`): Hub, Empty Stage, Preview Stage, Worlds, Ledger, Settings (+ live toggle toast), Packs, Sync, Models and seals
  - Desktop `1440×900` (fine pointer): Hub constellation (`7` keycaps visible), Stage with floating left rail, Command Palette (`6` keycaps visible)
  - `0` console errors, `0` page errors, `0` horizontal overflow, `0` targets below `56px`, `0` keycaps visible on mobile Hub, `1` toast max, `0` exclamation marks
  - Note: Under slow SwiftShader software WebGL on `1440×900`, the aperture wake spring was still partway open at `2.4s`; on 60/120 Hz hardware GPUs it parts smoothly edge-to-edge in ~550 ms.

## Side-by-Side Phone Checklist (`http://127.0.0.1:4173/apps/eye/`)

1. **Cold launch & Hub field:** Confirm the full-brightness living WebGL2 filaments shine through all 6 floating smoked-glass plaques with live counts, warm bone/tungsten reticle, zero stray keycaps (`1–6`/`K`), and `"Drag field · Tap node to open"` at bottom.
2. **Drag parallax & portal fly-through:** Drag across the Hub field to feel the 3D camera + counter-shifting corner rangefinder ticks; tap `Play` to fly into Stage with a directional streak and wire burst.
3. **Smoked-glass sub-surfaces:** Check that filaments breathe gently behind Stage, Worlds (staggered museum plates), Ledger, Settings, Models (`L1–L5` tungsten ladder), Packs, and Sync — never flat dead black.
4. **Navigation & edge swipe:** Tap top-left `Back` or drag from the left `28px` edge to pop `Packs`/`Sync`/`Models` → `Settings` → `Hub`. Confirm the floating pill dock hides cleanly on Hub, drill-downs, and IME open.
5. **Single toast & live Settings copy:** Toggle `Serif reading font` in Settings (one frosted toast, subtitle switches immediately to `Source Serif 4 active in Stage`), then toggle `Reduced motion` and confirm plaques remain positioned on their knots.
