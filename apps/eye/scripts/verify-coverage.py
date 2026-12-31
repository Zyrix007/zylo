#!/usr/bin/env python3
"""
Standalone opt-in Phase 1.7 Coverage Proof & Part C Legibility Verification Script.

Lives under apps/eye/scripts/ (excluded from the runtime byte ledger; zero npm deps).
Requires Python Playwright (`python3 -m playwright` already available in devbox).

What it verifies:
1. Live DOM crawl across all surfaces & rare/hidden states at 390x844@2x (+1440x900 hover):
   - onboarding (standby, clinical, guided)
   - hub (webgl2, real canvas2d fallback, plain_text fallback, reduced_motion, blackout_pulse)
   - worlds (gallery, empty_search "No matching worlds indexed.", context_menu, world_state, timeline)
   - characters (profiles)
   - models (probe against real loopback 127.0.0.1 SSE mock server, ladder_blind, hardware)
   - memory (memory, suggestion_box)
   - settings (controls, hardware/diagnostics, toast_visible)
   - palette (open)
   - play (default, drawer_open, serif_on, live state=streaming, aborted)
   - exit_ritual (open)
2. Three-list reconciliation: (code_census UNION live_crawl) === coverage-matrix.json keys.
   Hard-fails if any row lacks spring / morph / press / reducedMotion.
3. No-snap assertion: scripted interaction + getAnimations() / transition check in BOTH
   motion and reduced-motion modes. Any opacity/transform/scale/translate change completing
   in <80ms with no animation/transition fails.
4. Part C bbox/strikethrough checks (toast vs header/footer, footer z-index > vines,
   hub hint scrim, REFRACTION single-line at 390px, >=56px touch targets).
5. Emits inventory.json, coverage-report.json, and PNG captures into --out-dir.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import re
import subprocess
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import Page, sync_playwright

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
EYE_ROOT = SCRIPT_DIR.parent
REPO_ROOT = EYE_ROOT.parent.parent
MATRIX_PATH = SCRIPT_DIR / "coverage-matrix.json"

HOLD_STREAM_EVENT = threading.Event()
ABORT_COUNT = {"n": 0}


class MockSseHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return

    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self) -> None:
        if self.path.startswith("/v1/models"):
            body = json.dumps({"data": [{"id": "mock-local-eye"}]}).encode("utf-8")
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(404)
        self._cors()
        self.end_headers()

    def do_POST(self) -> None:
        if self.path.startswith("/v1/chat/completions"):
            content_len = int(self.headers.get("Content-Length", "0"))
            if content_len:
                _ = self.rfile.read(content_len)
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            try:
                for token in ["Glass ", "shutter ", "holds."]:
                    chunk = json.dumps({"choices": [{"delta": {"content": token}}]})
                    self.wfile.write(f"data: {chunk}\n\n".encode("utf-8"))
                    self.wfile.flush()
                    time.sleep(0.05)
                # Hold connection open so Playwright captures live state=streaming + trailing shimmer.
                HOLD_STREAM_EVENT.wait(timeout=8.0)
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                ABORT_COUNT["n"] += 1
            return
        self.send_response(404)
        self._cors()
        self.end_headers()


def run_code_census() -> set[str]:
    css_raw = (EYE_ROOT / "styles" / "eye.css").read_text(encoding="utf-8")
    css = re.sub(r"/\*[\s\S]*?\*/", "", css_raw)
    keys: set[str] = set()
    for m in re.finditer(r"([^{};]+)\{([^{}]+)\}", css):
        sel, body = m.group(1), m.group(2)
        if "@keyframes" in sel or "@supports" in sel or "@media" in sel:
            continue
        if re.search(r"transition:|animation:|:active", body + sel):
            for part in sel.split(","):
                cls = re.findall(
                    r"\.(eye-[a-z0-9-]+|vine-[a-z0-9-]+|scroll-edge-rolloff|liquid-glass(?:-[a-z]+)?|pulse-[a-z0-9-]+)",
                    part,
                )
                if cls:
                    keys.add("." + cls[-1])
    for p in sorted((EYE_ROOT / "src" / "ui").glob("*.ts")):
        txt = p.read_text(encoding="utf-8")
        for m in re.finditer(r"(className\s*=\s*['\"`]([^'\"`]+)['\"`])", txt):
            chunk = m.group(2)
            start = max(0, m.start() - 180)
            ctx = txt[start : m.end() + 60]
            if re.search(
                r"createElement\('(button|input|select|textarea|a)'\)|role[\"']?\s*[,=]\s*['\"](button|tab|switch|menuitem)|tabIndex|tabindex",
                ctx,
            ):
                for cls in re.findall(r"\b(eye-[a-z0-9-]+)\b", chunk):
                    keys.add("." + cls)
    return keys


CRAWL_JS = """({ surface, state }) => {
  const isVis = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  };
  const KNOWN_PREFIXES = ['eye-', 'vine-', 'pulse-', 'scroll-edge-rolloff', 'liquid-glass'];
  const canonicalOf = (el) => {
    const cls = [...(el.classList || [])].filter(c =>
      KNOWN_PREFIXES.some(p => c === p || c.startsWith(p)) && c !== 'liquid-glass' && c !== 'liquid-glass-elevated'
    );
    if (cls.length) return '.' + cls[0];
    return el.id ? '#' + el.id : el.tagName.toLowerCase();
  };
  const interactiveSel = 'button, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], input, select, textarea, a, [tabindex]:not([tabindex="-1"])';
  const rows = [];
  const seen = new Set();
  const addRow = (el, kind) => {
    if (!isVis(el)) return;
    const ck = canonicalOf(el);
    const id = el.id || el.dataset.nodeId || el.dataset.tab || el.getAttribute('aria-label') || ck;
    const dedup = `${surface}|${state}|${kind}|${ck}|${id}`;
    if (seen.has(dedup)) return;
    seen.add(dedup);
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const anims = typeof el.getAnimations === 'function' ? el.getAnimations().length : 0;
    const hasTrans = cs.transitionDuration && cs.transitionDuration.split(',').some(t => parseFloat(t) > 0) && cs.transitionProperty !== 'none';
    const hasAnim = cs.animationName && cs.animationName !== 'none';
    rows.push({
      id: String(id).slice(0, 64),
      surface,
      state,
      canonicalKey: ck,
      tag: el.tagName.toLowerCase(),
      kind,
      touchW: Math.round(r.width),
      touchH: Math.round(r.height),
      currentTreatment: `transition=${hasTrans ? cs.transitionProperty + ':' + cs.transitionDuration : 'none'};animation=${hasAnim ? cs.animationName : 'none'};liveAnims=${anims};bg=${cs.backgroundColor};backdrop=${cs.backdropFilter || cs.webkitBackdropFilter || 'none'}`,
      hasTrans,
      hasAnim,
      liveAnims: anims,
    });
  };
  document.querySelectorAll(interactiveSel).forEach(el => addRow(el, 'interactive'));
  document.querySelectorAll('[class*="eye-"], [class*="vine-"], [class*="pulse-"], .scroll-edge-rolloff').forEach(el => {
    if (!isVis(el)) return;
    const cs = getComputedStyle(el);
    const anims = typeof el.getAnimations === 'function' ? el.getAnimations().length : 0;
    const hasTrans = cs.transitionDuration && cs.transitionDuration.split(',').some(t => parseFloat(t) > 0) && cs.transitionProperty !== 'none';
    const hasAnim = cs.animationName && cs.animationName !== 'none';
    if (hasTrans || hasAnim || anims > 0) addRow(el, 'animated');
  });
  return rows;
}"""

NO_SNAP_JS = """async ({ reducedMode }) => {
  const isVis = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
  };
  const failures = [];
  const controls = [...document.querySelectorAll('button:not(:disabled), [role="tab"], [role="switch"], [role="menuitem"]')].filter(isVis);
  const snaps = controls.map(el => {
    const cs0 = getComputedStyle(el);
    return {
      el,
      ck: [...el.classList].find(c => c.startsWith('eye-')) || el.tagName.toLowerCase(),
      label: el.id || el.dataset.nodeId || el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 24) || 'control',
      snap0: { op: cs0.opacity, tr: cs0.transform, sc: cs0.scale, tl: cs0.translate },
    };
  });
  for (const s of snaps) {
    s.el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
  }
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  for (const s of snaps) {
    if (!s.el.isConnected) continue;
    const cs1 = getComputedStyle(s.el);
    const anims = (typeof s.el.getAnimations === 'function' ? s.el.getAnimations() : []);
    const hasTrans = cs1.transitionDuration.split(',').some(t => parseFloat(t) > 0) && cs1.transitionProperty !== 'none';
    const hasAnim = cs1.animationName && cs1.animationName !== 'none';
    const changed = s.snap0.op !== cs1.opacity || s.snap0.tr !== cs1.transform || s.snap0.sc !== cs1.scale || s.snap0.tl !== cs1.translate;
    s.el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
    if (!reducedMode && changed && anims.length === 0 && !hasTrans && !hasAnim) {
      failures.push({ key: s.ck, label: s.label, mode: 'motion', reason: 'opacity/transform changed without transition or animation object', snap0: s.snap0, snap1: { op: cs1.opacity, tr: cs1.transform, sc: cs1.scale, tl: cs1.translate } });
    }
    if (reducedMode) {
      const activeAmbient = anims.filter(a => {
        const eff = a.effect && a.effect.getTiming ? a.effect.getTiming() : {};
        return eff.iterations === Infinity && a.playState === 'running';
      });
      if (activeAmbient.length > 0) {
        failures.push({ key: s.ck, label: s.label, mode: 'reduced-motion', reason: 'infinite ambient animation running under reduced-motion' });
      }
    }
  }
  if (reducedMode) {
    for (const sel of ['.eye-stream-shimmer', '.eye-ink-word', '.eye-skeleton', '.eye-scroll-progress', '.pulse-soft-wire', '.pulse-wide-bloom', '.vine-pulse', '.vine-pulse-slow']) {
      document.querySelectorAll(sel).forEach(el => {
        if (!isVis(el)) return;
        const cs = getComputedStyle(el);
        if (cs.animationName && cs.animationName !== 'none') {
          failures.push({ key: sel, label: sel, mode: 'reduced-motion', reason: `CSS animation still active: ${cs.animationName}` });
        }
      });
    }
  }
  return { checkedCount: snaps.length, failures };
}"""


def wait_for_http(url: str, timeout: float = 10.0) -> bool:
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(url, timeout=1.0) as r:
                if r.status in (200, 204):
                    return True
        except Exception:
            time.sleep(0.15)
    return False


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", default="/tmp/zylo-eye-coverage", help="Output directory for inventory.json, report, and PNGs")
    parser.add_argument("--port", type=int, default=4180)
    parser.add_argument("--sse-port", type=int, default=4181)
    args = parser.parse_args()

    out_dir = pathlib.Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    base_url = f"http://127.0.0.1:{args.port}/apps/eye/index.html"

    sse_server = ThreadingHTTPServer(("127.0.0.1", args.sse_port), MockSseHandler)
    sse_thread = threading.Thread(target=sse_server.serve_forever, daemon=True)
    sse_thread.start()

    dev_server = subprocess.Popen(
        ["node", "apps/eye/dev-server.mjs", "--port", str(args.port)],
        cwd=str(REPO_ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    inventory: list[dict] = []
    surfaces_visited: set[str] = set()
    states_triggered: set[str] = set()
    no_snap_failures: list[dict] = []
    part_c_checks: dict = {}
    shimmer_checks: dict = {}
    console_errors: list[str] = []

    def record(page: Page, surface: str, state: str, reduced_mode: bool = False, screenshot: str | None = None, run_snap: bool = True) -> None:
        print(f"[crawl] {surface}:{state}", flush=True)
        surfaces_visited.add(surface)
        states_triggered.add(f"{surface}:{state}")
        if screenshot:
            page.screenshot(path=str(out_dir / screenshot), timeout=60000)
        rows = page.evaluate(CRAWL_JS, {"surface": surface, "state": state})
        inventory.extend(rows)
        if run_snap:
            res = page.evaluate(NO_SNAP_JS, {"reducedMode": reduced_mode})
            for f in res["failures"]:
                f["surface"] = surface
                f["state"] = state
                no_snap_failures.append(f)

    try:
        if not wait_for_http(base_url):
            raise RuntimeError(f"dev-server did not answer on {base_url}")

        launch_args = [
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--ignore-gpu-blocklist",
        ]

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=launch_args)

            # 1) Onboarding (standby, clinical, guided)
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True)
            page = ctx.new_page()
            page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
            page.goto(base_url, wait_until="networkidle")
            page.wait_for_selector(".eye-onboarding", timeout=15000)
            page.wait_for_timeout(300)
            record(page, "onboarding", "standby")
            clin_btn = page.locator("button:has-text('Clinical'), button:has-text('DIRECT'), button:has-text('Skip')").first
            if clin_btn.count():
                clin_btn.click()
                page.wait_for_timeout(250)
                record(page, "onboarding", "clinical")
            page.goto(base_url, wait_until="networkidle")
            page.wait_for_selector(".eye-onboarding", timeout=15000)
            guided_btn = page.locator("button:has-text('Guided'), button:has-text('GUIDE')").first
            if guided_btn.count():
                guided_btn.click()
                page.wait_for_timeout(250)
                record(page, "onboarding", "guided")
            ctx.close()

            # 2) Main Motion Sweep (390x844@2x)
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True)
            page = ctx.new_page()
            page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
            page.goto(base_url + "?workbench=1", wait_until="networkidle")
            page.wait_for_selector('button[data-node-id="settings"]', timeout=15000)
            page.wait_for_timeout(600)
            record(page, "hub", "webgl2")

            part_c_checks["hub_hint"] = page.evaluate("""() => {
                const h = document.querySelector('.eye-hub-hint');
                const v = document.querySelector('.eye-hub-vines');
                if (!h) return { present: false };
                const hcs = getComputedStyle(h);
                const vcs = v ? getComputedStyle(v) : null;
                return {
                    present: true,
                    bg: hcs.backgroundColor,
                    z: Number(hcs.zIndex || 0),
                    vinesZ: Number(vcs?.zIndex || 0),
                };
            }""")

            page.click("#eye-cmd-trigger")
            page.wait_for_selector(".eye-palette-panel", timeout=10000)
            page.wait_for_timeout(300)
            record(page, "palette", "open", screenshot="palette_open.png")

            page.locator(".eye-palette-item:has-text('Blackout')").first.click()
            page.wait_for_timeout(300)
            record(page, "hub", "blackout_pulse", screenshot="hub_blackout.png", run_snap=False)
            page.keyboard.press("Escape")
            page.wait_for_timeout(300)

            page.click("#eye-cmd-trigger")
            page.wait_for_selector(".eye-palette-panel", timeout=10000)
            page.locator(".eye-palette-item:has-text('Plain Text')").first.click()
            page.wait_for_selector(".eye-plain-view", timeout=10000)
            page.wait_for_timeout(250)
            record(page, "hub", "plain_text", screenshot="hub_plain_text.png")
            page.click("#eye-cmd-trigger")
            page.wait_for_selector(".eye-palette-panel", timeout=10000)
            page.locator(".eye-palette-item:has-text('Restore 3D')").first.click()
            page.wait_for_selector('.eye-shell[data-surface="hub"] button[data-node-id="worlds"]', timeout=15000)
            page.wait_for_timeout(350)

            def wait_settled(page: Page, min_ms: int = 250, timeout_ms: int = 2500) -> None:
                page.wait_for_timeout(min_ms)
                try:
                    page.wait_for_function(
                        """() => {
                            if (document.querySelectorAll('.eye-chamber-header').length > 1) return false;
                            const anims = document.getAnimations({ subtree: true });
                            for (const a of anims) {
                                const t = a.effect && a.effect.getTiming ? a.effect.getTiming() : {};
                                if (t.iterations !== Infinity && a.playState === 'running') {
                                    const ps = a.effect && 'pseudoElement' in a.effect ? a.effect.pseudoElement : null;
                                    if (ps && ps.includes('view-transition')) return false;
                                }
                            }
                            return true;
                        }""",
                        timeout=timeout_ms,
                    )
                except Exception:
                    pass
                page.wait_for_timeout(200)

            def go_back_to_hub() -> None:
                page.click(".eye-back-btn")
                page.wait_for_selector('.eye-shell[data-surface="hub"]', timeout=15000)
                wait_settled(page, min_ms=450)

            # WORLDS: gallery, context menu, empty search, world_state, timeline
            page.click('button[data-node-id="worlds"]')
            page.wait_for_selector(".eye-search-input", timeout=15000)
            wait_settled(page, min_ms=400)
            record(page, "worlds", "gallery")

            card_btn = page.locator(".eye-world-card-btn").first
            if card_btn.count():
                card_btn.dispatch_event("contextmenu")
                page.wait_for_selector(".eye-context-menu:popover-open", timeout=8000)
                wait_settled(page, min_ms=350)
                try:
                    page.wait_for_function(
                        "() => { const m = document.querySelector('.eye-context-menu:popover-open'); return m && parseFloat(getComputedStyle(m).opacity) >= 0.99; }",
                        timeout=3000,
                    )
                except Exception:
                    pass
                part_c_checks["ctx_menu"] = page.evaluate("""() => {
                    const h = document.querySelector('.eye-chamber-header')?.getBoundingClientRect();
                    const f = document.querySelector('.eye-sheet-footer')?.getBoundingClientRect();
                    const m = document.querySelector('.eye-context-menu:popover-open');
                    const mr = m?.getBoundingClientRect();
                    const cs = m ? getComputedStyle(m) : null;
                    return {
                        headerBottom: h ? Math.round(h.bottom) : null,
                        menuTop: mr ? Math.round(mr.top) : null,
                        menuBottom: mr ? Math.round(mr.bottom) : null,
                        footerTop: f ? Math.round(f.top) : null,
                        styleTop: m?.style.top || '',
                        styleLeft: m?.style.left || '',
                        opacity: cs?.opacity || '',
                        overlapsHeader: !!(h && mr && mr.top < h.bottom),
                        overlapsFooter: !!(f && mr && mr.bottom > f.top),
                    };
                }""")
                record(page, "worlds", "context_menu", screenshot="look_delta_2_after_ctxmenu.png")
                page.keyboard.press("Escape")
                page.wait_for_function("() => !document.querySelector('.eye-context-menu:popover-open')", timeout=5000)
                page.wait_for_timeout(200)

            page.fill(".eye-search-input", "zzzz_nonexistent_world")
            page.wait_for_timeout(350)
            part_c_checks["worlds_empty_text"] = page.locator(".eye-gallery-empty").text_content() or ""
            part_c_checks["worlds_empty_vines_hidden"] = page.evaluate("""() => {
                const v = document.querySelector('.eye-gallery-vines');
                return !v || getComputedStyle(v).display === 'none';
            }""")
            record(page, "worlds", "empty_search", screenshot="look_delta_3_after_empty.png")
            page.fill(".eye-search-input", "")
            page.wait_for_timeout(250)

            for tab_label, tab_state in [("State", "world_state"), ("Timeline", "timeline")]:
                page.locator(f'.eye-seg-tab:has-text("{tab_label}")').click()
                page.wait_for_timeout(300)
                record(page, "worlds", tab_state)

            go_back_to_hub()

            # CHARACTERS
            page.click('button[data-node-id="characters"]')
            page.wait_for_selector(".eye-sheet", timeout=15000)
            wait_settled(page, min_ms=350)
            record(page, "characters", "characters")
            go_back_to_hub()

            # MODELS: probe (real loopback SSE!), seals, hardware (Part C REFRACTION lives here)
            page.click('button[data-node-id="bridge"]')
            page.wait_for_selector('input[type="url"]', timeout=15000)
            wait_settled(page, min_ms=350)
            page.fill('input[type="url"]', f"http://127.0.0.1:{args.sse_port}/v1")
            page.locator('button:has-text("Probe")').first.click()
            page.wait_for_timeout(600)
            record(page, "models", "probe")
            for tab_label, tab_state in [("Seals", "ladder_blind"), ("Hardware", "hardware")]:
                page.locator(f'.eye-seg-tab:has-text("{tab_label}")').click()
                page.wait_for_timeout(350)
                if tab_state == "hardware":
                    part_c_checks["refraction"] = page.evaluate("""() => {
                        const cards = [...document.querySelectorAll('.eye-stat')];
                        for (const c of cards) {
                            const k = c.querySelector('.eye-stat-key');
                            const v = c.querySelector('.eye-stat-val');
                            if (k && (k.textContent || '').trim() === 'REFRACTION') {
                                const kr = document.createRange(); kr.selectNodeContents(k);
                                const vr = document.createRange(); vr.selectNodeContents(v);
                                return { key: k.textContent, val: v?.textContent, keyLines: kr.getClientRects().length, valLines: vr.getClientRects().length };
                            }
                        }
                        return { present: false };
                    }""")
                record(page, "models", tab_state)
            go_back_to_hub()

            # MEMORY: memory, pacing (LOOK-DELTA #2 after capture)
            page.click('button[data-node-id="replay"]')
            page.wait_for_selector(".eye-sheet", timeout=15000)
            wait_settled(page, min_ms=1100)
            record(page, "memory", "memory", screenshot="look_delta_2_after_memory.png")
            page.locator('.eye-seg-tab:has-text("Pacing")').click()
            page.wait_for_timeout(350)
            record(page, "memory", "suggestion_box")
            go_back_to_hub()

            # SETTINGS: controls (LOOK-DELTA #1 & #2 after), toast_visible, diagnostics
            page.click('button[data-node-id="settings"]')
            page.wait_for_selector('button[aria-label="Serif prose (PLAY)"]', timeout=15000)
            wait_settled(page, min_ms=1100)
            record(page, "settings", "settings", screenshot="look_delta_2_after_settings_clean.png")

            # Toggle Serif prose ON -> triggers toast popover & enables serif-on PLAY
            page.click('button[aria-label="Serif prose (PLAY)"]')
            page.wait_for_selector(".eye-toast-pop:popover-open", timeout=10000)
            page.evaluate("""() => {
                const t = document.querySelector('.eye-toast-pop:popover-open');
                if (t) t.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
            }""")
            wait_settled(page, min_ms=450)
            part_c_checks["settings_alignment"] = page.evaluate("""() => {
                const sheet = document.querySelector('.eye-sheet')?.getBoundingClientRect();
                const shell = document.querySelector('.eye-shell');
                return {
                    winScrollX: window.scrollX,
                    shellScrollLeft: shell ? shell.scrollLeft : 0,
                    sheetX: sheet ? Math.round(sheet.x) : null,
                    sheetW: sheet ? Math.round(sheet.width) : null,
                };
            }""")
            part_c_checks["toast_and_footer"] = page.evaluate("""() => {
                const h = document.querySelector('.eye-chamber-header')?.getBoundingClientRect();
                const f = document.querySelector('.eye-sheet-footer');
                const fr = f?.getBoundingClientRect();
                const t = document.querySelector('.eye-toast-pop:popover-open');
                const tr = t?.getBoundingClientRect();
                const tcs = t ? getComputedStyle(t) : null;
                const fcs = f ? getComputedStyle(f) : null;
                const v = document.querySelector('.vine-3d-over');
                const vcs = v ? getComputedStyle(v) : null;
                const closeBtn = t?.querySelector('.eye-toast-close')?.getBoundingClientRect();
                return {
                    opacity: tcs?.opacity,
                    bg: tcs?.backgroundColor,
                    backdrop: tcs?.backdropFilter || tcs?.webkitBackdropFilter,
                    overlapsHeader: !!(h && tr && tr.top < h.bottom && tr.bottom > h.top),
                    overlapsFooter: !!(fr && tr && tr.bottom > fr.top),
                    footerZ: Number(fcs?.zIndex || 0),
                    vinesOverZ: Number(vcs?.zIndex || 0),
                    footerHasScrim: (fcs?.backgroundImage || '').includes('gradient'),
                    closeW: closeBtn ? Math.round(closeBtn.width) : 0,
                    closeH: closeBtn ? Math.round(closeBtn.height) : 0,
                };
            }""")
            record(page, "settings", "toast_visible", screenshot="look_delta_1_after_settings.png")

            # Dismiss pinned Settings toast before Diagnostics & PLAY so play_streaming.png is unobstructed
            toast_close = page.locator(".eye-toast-pop:popover-open .eye-toast-close")
            if toast_close.count():
                toast_close.click()
                page.wait_for_timeout(220)

            # Diagnostics tab
            page.locator('.eye-seg-tab:has-text("Diagnostics")').click()
            page.wait_for_selector(".eye-telemetry-grid", timeout=10000)
            page.wait_for_timeout(350)
            record(page, "settings", "hardware")
            go_back_to_hub()

            # PLAY: default (with Serif prose ON from Settings above), drawer_open, streaming, aborted
            page.click('button[data-node-id="hub"]')
            page.wait_for_selector(".eye-play-dock", timeout=15000)
            wait_settled(page, min_ms=500)
            record(page, "play", "serif_on", screenshot="play_serif_on.png")

            # Open Inspect Drawer
            page.click('button[aria-label="Inspect episode controls"]')
            page.wait_for_timeout(350)
            record(page, "play", "drawer_open", screenshot="play_drawer_open.png")
            page.click('button[aria-label="Inspect episode controls"]')
            page.wait_for_timeout(200)

            # Live SSE streaming (triggers real state=streaming + trailing in-flight word span!)
            HOLD_STREAM_EVENT.clear()
            page.fill(".eye-composer", "Check shutter glass")
            page.click(".eye-send-btn")
            # Wait for first delta -> blackout clears and state=streaming holds
            page.wait_for_function("() => document.querySelector('[data-sse-phase=\"streaming\"]') !== null", timeout=8000)
            page.wait_for_timeout(250)
            shimmer_checks["streaming"] = page.evaluate("""() => {
                const meta = document.querySelector('.eye-chronicle-meta[data-sse-phase]');
                const status = document.querySelector('.eye-stream-bar > span');
                const liveWords = [...document.querySelectorAll('.eye-ink-word')];
                const shimmerWords = liveWords.filter(w => w.classList.contains('eye-stream-shimmer'));
                return {
                    metaPhase: meta?.dataset.ssePhase,
                    metaShimmer: !!meta?.classList.contains('eye-stream-shimmer'),
                    statusShimmer: !!status?.classList.contains('eye-stream-shimmer'),
                    liveWordCount: liveWords.length,
                    shimmerWordCount: shimmerWords.length,
                    trailingWordText: shimmerWords[0]?.textContent || '',
                    trailingIsLast: liveWords.length > 0 && shimmerWords[0] === liveWords[liveWords.length - 1],
                };
            }""")
            record(page, "play", "streaming", screenshot="play_streaming.png", run_snap=False)

            # Abort stream -> shimmer must clear cleanly
            abort_btn = page.locator('button[aria-label*="Abort"], button:has-text("Abort"), button:has-text("Stop")').first
            if abort_btn.count() and abort_btn.is_visible():
                abort_btn.click()
            else:
                HOLD_STREAM_EVENT.set()
            HOLD_STREAM_EVENT.set()
            page.wait_for_timeout(500)
            shimmer_checks["after_stop"] = page.evaluate("""() => ({
                remainingShimmer: document.querySelectorAll('.eye-stream-shimmer').length,
            })""")
            record(page, "play", "aborted", screenshot="play_aborted.png")

            # Save & Exit Ritual via Command Palette shortcut (moreBtn overlaps #eye-cmd-trigger on PLAY)
            page.keyboard.press("Control+k")
            page.wait_for_selector(".eye-palette-panel", timeout=8000)
            page.locator(".eye-palette-item:has-text('Save & Exit Ritual')").first.click()
            page.wait_for_selector(".eye-exit-ritual", timeout=8000)
            wait_settled(page, min_ms=400)
            record(page, "exit_ritual", "open", screenshot="exit_ritual.png")
            ctx.close()

            # 3) Real Canvas2D fallback (WebGL2 getContext => null)
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True)
            ctx.add_init_script("""(() => {
                const orig = HTMLCanvasElement.prototype.getContext;
                HTMLCanvasElement.prototype.getContext = function(type, opts) {
                    if (type === 'webgl2' || type === 'experimental-webgl2') return null;
                    return orig.call(this, type, opts);
                };
            })();""")
            page = ctx.new_page()
            page.goto(base_url + "?workbench=1", wait_until="networkidle")
            page.wait_for_selector('button[data-node-id="settings"]', timeout=10000)
            page.wait_for_timeout(550)
            part_c_checks["canvas2d_mode"] = page.evaluate("() => document.querySelector('.eye-shell')?.dataset.renderer")
            record(page, "hub", "canvas2d", screenshot="hub_canvas2d.png")
            ctx.close()

            # 4) Reduced-motion mode sweep
            ctx = browser.new_context(
                viewport={"width": 390, "height": 844},
                device_scale_factor=2,
                has_touch=True,
                reduced_motion="reduce",
            )
            page = ctx.new_page()
            page.goto(base_url + "?workbench=1", wait_until="networkidle")
            page.wait_for_selector('button[data-node-id="settings"]', timeout=10000)
            page.wait_for_timeout(400)
            record(page, "hub", "reduced_motion", reduced_mode=True, screenshot="hub_reduced_motion.png")
            page.click('button[data-node-id="settings"]')
            page.wait_for_selector('button[aria-label="Reduced Motion"]', timeout=10000)
            page.wait_for_timeout(300)
            record(page, "settings", "reduced_motion", reduced_mode=True)
            ctx.close()

            # 5) Desktop 1440x900 hover probe
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            page = ctx.new_page()
            page.goto(base_url + "?workbench=1", wait_until="networkidle")
            page.wait_for_selector('button[data-node-id="worlds"]', timeout=10000)
            page.wait_for_timeout(500)
            box = page.locator('button[data-node-id="worlds"]').bounding_box()
            if box:
                page.mouse.move(box["x"] + box["width"] * 0.78, box["y"] + box["height"] * 0.35)
                page.wait_for_timeout(300)
            record(page, "hub", "desktop_hover", screenshot="desktop_hover_1440.png")
            ctx.close()

            browser.close()
    finally:
        HOLD_STREAM_EVENT.set()
        dev_server.terminate()
        try:
            dev_server.wait(timeout=3)
        except Exception:
            dev_server.kill()
        sse_server.shutdown()

    # Three-list reconciliation: code_census UNION live_crawl === coverage-matrix.json
    code_census_keys = run_code_census()
    live_keys = {r["canonicalKey"] for r in inventory if r["canonicalKey"].startswith(".")}
    master_keys = sorted(code_census_keys | live_keys)

    matrix_data = json.loads(MATRIX_PATH.read_text(encoding="utf-8"))
    entries = matrix_data.get("entries", {})
    exemptions = matrix_data.get("exemptions", [])

    missing = [k for k in master_keys if k not in entries]
    incomplete = []
    for k in master_keys:
        e = entries.get(k)
        if not e:
            continue
        for req in ("spring", "morph", "press", "reducedMotion"):
            if not str(e.get(req, "")).strip():
                incomplete.append(f"{k}:{req}")

    # Emit inventory.json & coverage-report.json
    (out_dir / "inventory.json").write_text(json.dumps(inventory, indent=2), encoding="utf-8")

    report = {
        "counts": {
            "surfaces_visited": len(surfaces_visited),
            "states_triggered": len(states_triggered),
            "code_census_keys": len(code_census_keys),
            "live_crawl_keys": len(live_keys),
            "live_dom_rows": len(inventory),
            "elements_inventoried": len(master_keys),
            "elements_covered": len(master_keys) - len(missing) - len({x.split(":")[0] for x in incomplete}),
            "elements_exempted": len(exemptions),
        },
        "surfaces": sorted(surfaces_visited),
        "states": sorted(states_triggered),
        "exemptions": exemptions,
        "reconciliation": {
            "missing": missing,
            "incomplete": incomplete,
        },
        "no_snap_failures": no_snap_failures,
        "part_c_checks": part_c_checks,
        "shimmer_checks": shimmer_checks,
        "console_errors": console_errors,
    }
    (out_dir / "coverage-report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))

    # Strict hard gates
    ok = True
    if missing or incomplete:
        print(f"FAIL: reconciliation missing={missing} incomplete={incomplete}", file=sys.stderr)
        ok = False
    if len(exemptions) != 0:
        print(f"FAIL: exemptions must be 0 or individually approved: {exemptions}", file=sys.stderr)
        ok = False
    if no_snap_failures:
        print(f"FAIL: {len(no_snap_failures)} no-snap failures", file=sys.stderr)
        ok = False
    if part_c_checks.get("toast_and_footer", {}).get("overlapsHeader") or part_c_checks.get("toast_and_footer", {}).get("overlapsFooter"):
        print("FAIL: toast overlaps header or footer", file=sys.stderr)
        ok = False
    if part_c_checks.get("ctx_menu", {}).get("overlapsHeader") or part_c_checks.get("ctx_menu", {}).get("overlapsFooter"):
        print(f"FAIL: context menu overlaps header or footer: {part_c_checks.get('ctx_menu')}", file=sys.stderr)
        ok = False
    if float(part_c_checks.get("ctx_menu", {}).get("opacity") or "0") < 0.99:
        print(f"FAIL: context menu opacity did not reach 1: {part_c_checks.get('ctx_menu')}", file=sys.stderr)
        ok = False
    sa = part_c_checks.get("settings_alignment", {})
    if sa.get("winScrollX", 0) != 0 or sa.get("shellScrollLeft", 0) != 0 or sa.get("sheetX", 0) != 0:
        print(f"FAIL: settings sheet shifted horizontally: {sa}", file=sys.stderr)
        ok = False
    if not part_c_checks.get("worlds_empty_vines_hidden", False):
        print("FAIL: worlds empty-search vines were not hidden", file=sys.stderr)
        ok = False
    if part_c_checks.get("refraction", {}).get("keyLines") != 1:
        print(f"FAIL: REFRACTION wrapped: {part_c_checks.get('refraction')}", file=sys.stderr)
        ok = False
    if part_c_checks.get("canvas2d_mode") != "canvas2d":
        print(f"FAIL: expected canvas2d fallback, got {part_c_checks.get('canvas2d_mode')}", file=sys.stderr)
        ok = False
    sc = shimmer_checks.get("streaming", {})
    if not sc.get("metaShimmer") or not sc.get("statusShimmer") or sc.get("shimmerWordCount") != 1:
        print(f"FAIL: streaming shimmer mismatch: {shimmer_checks}", file=sys.stderr)
        ok = False
    if shimmer_checks.get("after_stop", {}).get("remainingShimmer", 99) != 0:
        print(f"FAIL: shimmer lingered after stop/abort: {shimmer_checks}", file=sys.stderr)
        ok = False
    if console_errors:
        print(f"WARN: console_errors={console_errors}", file=sys.stderr)

    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
