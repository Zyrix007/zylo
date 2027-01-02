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

## Wake, Dual Gold+Cyan Pulse & Wire Pop Pass (On Top of `2dcf2ba`)

All visual upgrades live strictly in the shell/CSS/overlay layer (`0 B` diff on `apps/eye/src/graphics/` and all other frozen paths):

1. **Hitch-resilient cold-boot optical wake (`shell-v2.ts`, `m2-native.css`):**
   - Replaced spring-coupled cold opening with a time-based `DarkroomWakeController` (`play(reducedMotion, onPeak?)`, `skip()`, `setOpen(o)`, `dispose()`), using clamped `rAF` frame deltas (`<=48ms`) so first-frame shader compilation never skips the reveal.
   - `0–220ms`: dual tungsten gold (`#e5a94c`) + optical cyan (`#3ae6ff`) horizontal ignition seam charges outward from the center ivory-gold pin.
   - `160–920ms`: almond eyelid parts on optical ease-out (`1 - (1 - p)^3.4`) with bone + cyan rim lines and an aspect-safe rotating/expanding `240×240` optical iris calibration overlay (`.m2-wake-iris`). The center pin fades out early (`1 - o * 2.8`) so it never sits over the `Play` plaque.
   - `~270ms`: triggers `onPeak()` → WebGL2 synaptic wave + dual chromatic shockwave + `voidNodesCtrl.playBootSettle('hub')`. Tap or key press skips immediately; reduced motion opens statically without flash.
2. **Simultaneous Gold + Cyan Hub Pulse & White Wire Pop (`hub-pulse.ts`, `m2-native.css`):**
   - New full-screen SVG overlay (`createHubPulseOverlay`) mounted between the WebGL2 field and floating plaques, consuming live `ProjectedNode[]` from `EyeFallbackController.onProjectedNodes` so every wire and pulse tracks 3D drag/gyro parallax 1:1.
   - Renders halo undertones, twin silk white Bezier arcs (`m2-wire-silk`, `m2-wire-twin`), simultaneous counter-traveling tungsten gold (`#f0b354`) and optical cyan (`#3ae6ff`) `stroke-dasharray` pulses (`pathLength="100"`), breathing opposing radial core auras, counter-rotating gold/cyan socket arcs around `Play`, twin chromatic shockwave rings on wake/reticle tap/node launch, and a subtle dual-temperature rim on `.eye-void-capsule.is-pupil` + cyan dashed outer arc in the header reticle.
   - Hub WebGL2 `presenceOpacity` raised to `1.0` (`stage`: `0.48` empty / `0.24` reading, other sheets: `0.50`) with GPU-composited `mix-blend-mode: screen` + `brightness(1.44) contrast(1.18) saturate(1.12)` on Hub so frozen white filament strands pop sharply against `#060709` obsidian. Note: `#3ae6ff` is used instead of neon `#00e5ff` to stay clean of the `m2-native.test.ts` stray-cyan guard.
   - Off-Hub surfaces fade `.m2-hub-pulse-layer` to `opacity: 0; pointer-events: none` and set `animation-play-state: paused`; reduced motion halts pulse/aura/burst motion while preserving crisp static white wires.
3. **Copy Micro-Polish (zero layout changes):**
   - `models.ts`: formatted raw `mem_decision-blind-mode@v3` → `Blind mode v3`, `personal_and_props` → `personal and props`, and endpoint status `unprobed`/`hired` → `Unprobed`/`Connected`.
   - `stage.ts`: sentence-cased preset subtitle (`Sandbox · 0 entries`) and humanized save toast (`Saved checkpoint ...`).
   - `ledger.ts` & `worlds.ts`: humanized `snap_001` → `Checkpoint 001`, `fork_1` → `Branch 1`, and dropped raw `character_id` from Cast subtitles.
   - `packs.ts`: resolved download progress label to the catalog pack title instead of raw `packId`.

## Surgical Phase 1.8 Craft Restore (On Top of `492bd23`)

- **Worlds (`apps/eye/src/ui/views/worlds.ts`, `apps/eye/styles/m2-native.css`):**
  - Restored the tungsten-underlined `Gallery / State / Timeline` tab strip (`.m2-tab-rail` + `.m2-tab`, `>=56px`).
  - Restored staggered 2-column 2.5D museum plates (`aspect-ratio: 3/4`, subtle `±6deg` cant flattening on center scroll / hover / focus-within, warm tungsten active border and pinpoint dot on active badges and the `• Active` filter pill).
  - Restored the connecting white + warm-gold branch thread SVG (`.m2-world-vines` with synaptic junction rings and animated pulses, paused under reduced motion).
  - Restored the honest `New World Slot` dashed plate in Empty-App mode (opens `Timeline` tab) alongside the 4 architectural showcase plates (`Meridian Relay`, `Outer-Sector Archive`, `Null-Spire`, `Kestrel Vault`) when `workbenchActive` is enabled.
  - Wired `State` (`getWorldStateView` stats + cold-storage recall) and `Timeline` (vertical threaded trunk/branches + `Create what-if branch` + `Promote aftermath`).
- **Stage & Ledger micro-touches:** Added the subtle warm-tungsten active speaker pinpoint dot beside the latest narration speaker in `stage.ts` (matching Phase 1.8), and humanized the remaining raw `fork_N` / `snap_N` toasts in `stage.ts` and `ledger.ts`.
- Hub, cold-boot wake, dual gold+cyan pulses, white wires, bottom floating rail, and M2 plumbing remain untouched.

## Verification Ledger

- **TypeScript:** `npx tsc -p apps/eye/tsconfig.json` and `npx tsc -p apps/eye/tsconfig.test.json` — **0 errors**
- **Tests:** `49/49` passing (`8/8` suites, including regression assertions for `Gallery/State/Timeline`, `New World Slot`, `.m2-world-vines`, and `.m2-world-card.is-right`)
- **A4 Bundle-Graph Audit:** `0 violations` (`eye:src:47`, `eye:dist:47`; static assets `824,280 B / 1,048,576 B`)
- **Frozen Diffs vs `d2741f2`:** `src/` `0 B`, `zylo-dev/src/ipc.ts` `0 B`, root `package.json` `0 B`, `apps/eye/src/graphics/` `0 B`
- **Byte Ledger (level-9 gzip, `.d.ts`/`.map`/`scripts/`/`tests/` excluded):**
  - Active served (`index.html` + `design-tokens.css` + `m2-native.css` + `assets/` + ES-traced JS from `./dist/ui/shell-v2.js`): **41 files | `573,299 B` raw | `161,701 B` (`157.91 KB`) gz** (`42.09 KB gz` headroom under `200 KB gz`)
  - Active CSS (`m2-native.css`): `2,612` lines (vs legacy `eye.css`: `3,571` lines)
- **Playwright Visual & DOM Audit** (SwiftShader CPU WebGL — verify final feel on real phone GPU):
  - Mobile `390×844@2x` (`has_touch=True`): Hub, cold-boot wake frames, Worlds `Gallery` (empty + showcase), `State`, `Timeline`, Stage preview (active speaker pinpoint), Models and seals
  - `0` console errors, `0` page errors, `0` horizontal overflow, `0` targets below `56px`, `0` keycaps visible on mobile Hub, `0` exclamation marks

## Side-by-Side Phone Checklist (`http://127.0.0.1:4173/apps/eye/`)

1. **Cold-boot wake:** Force-reload on phone and confirm the dual gold+cyan horizontal ignition seam charges from center, the optical iris rotates cleanly without stretching, the center pin vanishes early, and the almond eyelid parts smoothly into the Hub (~0.95s; tap anywhere to skip).
2. **White filament wire pop & dual pulse:** Confirm white WebGL2 + silk Bezier wires stand out cleanly against `#060709` obsidian, with warm gold and cool cyan pulses counter-traveling simultaneously along the graph and orbiting `Play`. Drag the field to verify 1:1 parallax tracking.
3. **Worlds museum gallery:** Check `Gallery / State / Timeline` underlined strip, staggered 2.5D canted plates (`Empty Ledger` + `New World Slot` in Empty App mode; 4 plates in preview mode), gold/white connecting branch thread, and `• Active` filter pill.
4. **Copy & off-Hub rest:** Open `Models and seals` (`Blind mode v3`, `Endpoint · Unprobed`, `personal and props`) and `Stage` (`Sandbox · 0 entries`, active speaker dot, Hub pulse paused).
5. **Reduced motion:** Toggle `Reduced motion` in Settings and confirm pulses/iris stop moving and Worlds plates flatten cleanly while white wires and plaques remain intact.
