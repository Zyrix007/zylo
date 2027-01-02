/**
 * Lane B Observer persona copy dictionary (B1/B4 compliant).
 *
 * Strict constraints:
 * - Follows resolved oq_ui_1..oq_ui_4 wording contracts.
 * - Zero exclamation marks.
 * - Zero praise or cheerleading words.
 * - Zero narrative, canon, or story semantics.
 * - Detached, competent, concise telemetry voice.
 */

export const ONBOARDING_COPY = Object.freeze({
  privacy_loyalty: 'Nobody else sees these worlds. Only you, and the ledger.',
  fork_prompt: 'Choose how Zylo introduces itself and which workspace opens first.',
  clinical_label: 'Clinical',
  guided_label: 'Guided Watcher',
  clinical_hint: 'Single brief overview. Immediate entry.',
  guided_hint: 'Three quiet steps walking through storage, models, and replay.',
  clinical_screen: Object.freeze({
    title: 'Zylo',
    line_1: 'Local-first interactive ledger. Zero bundled stories, zero accounts, zero tracking.',
    line_2: 'Pick an on-device model file, connect an API key, or inspect the zero-token preview scene.',
    line_3: 'Nobody else sees these worlds. Only you, and the ledger.',
    cta_enter: 'Open Workspace',
  }),
  guided_steps: Object.freeze([
    Object.freeze({
      step: 1,
      node_id: 'hub',
      title: 'The Ledger',
      body: 'Base state remains immutable. Every choice and shift appends cleanly to your local overlay.',
    }),
    Object.freeze({
      step: 2,
      node_id: 'bridge',
      title: 'The Engine',
      body: 'Run a .litertlm or .task file directly on this device, connect home Wi-Fi, or enter a cloud API.',
    }),
    Object.freeze({
      step: 3,
      node_id: 'replay',
      title: 'Zero-Token Replay',
      body: 'Inspect stored events, checkpoints, and dry-run payloads locally without spending tokens.',
    }),
  ]),
  guided_next: 'Next',
  guided_finish: 'Open Workspace',
  mode_story_app: 'Story App',
  mode_pure_harness: 'Pure Harness',
  mode_workshop_bridge: 'Workshop Bridge',
  tone_observer: 'Calm Observer Labels',
  tone_plain: 'Plain Everyday Labels',
  tone_note: 'Switch naming style anytime in Settings.',
});

export const BYOM_PROBE_COPY = Object.freeze({
  heading: 'Model Endpoint Probe',
  url_label: 'Loopback or Gateway URL',
  key_label: 'API Key (Optional, Memory Only)',
  key_note: 'Keys remain in memory only and are redacted from logs and errors.',
  probe_button: 'Probe Endpoint',
  state_unprobed: 'Unprobed. Connection not claimed.',
  state_probing: 'Probing endpoint.',
  state_hired: 'Endpoint verified. Model available.',
  state_rejected: 'Endpoint rejected.',
  litert_note: 'LiteRT-LM serve route detected. Explicit top_k > 1, temperature, seed, and max_completion_tokens enforced.',
  econnrefused_guidance: 'Loopback endpoint unreachable. Start OlliteRT on 127.0.0.1:8000 or adjust the endpoint URL, then retry.',
  cors_guidance: 'Browser origin denied. Enable loopback CORS on the runtime or route through the dev-only proxy.',
});

export const LADDER_BLIND_COPY = Object.freeze({
  ladder_heading: 'Difficulty Ladder',
  ladder_note: 'Engine presets control adherence, crystallization, ripple radius, and boundary switches.',
  blind_heading: 'Spoiler-Free Mode',
  blind_active: 'Spoiler-free view active. Hidden entries remain sealed.',
  blind_inactive: 'Spoiler-free mode inactive.',
  gates_heading: 'Sequential Warning Seals',
  gates_empty: 'No sequential warning seals configured by this manifest.',
  gates_unlocked: 'All sequential seals acknowledged via engine receipts.',
  gate_ack_button: 'Acknowledge Seal',
  reveals_heading: 'Progressive Reveals',
  reveals_none_unlocked: 'No reveals unlocked yet.',
});

export const A11Y_COPY = Object.freeze({
  plain_text_toggle: 'Plain Text',
  font_scale_label: 'Text Scale',
  motion_kill_label: 'Reduced Motion',
  offline_banner: 'Offline. Local replay, ledger inspection, and dry-run remain available.',
  refusal_banner: 'Model declined this request. Revise prompt or switch endpoint.',
});

export const LIFECYCLE_COPY = Object.freeze({
  hub_bar_save: 'Save',
  hub_bar_rollback: 'Rollback',
  hub_bar_model: 'Model',
  hub_bar_close_episode: 'Close',
  hub_bar_pure_harness: 'Harness',
  play_heading: 'Reading Room',
  play_composer_label: 'Input',
  play_send: 'Send',
  play_cancel: 'Stop',
  play_dry_run: 'Dry Run (0 Tokens)',
  play_replay_step: 'Step Replay',
  play_replay_reset: 'Reset Replay',
  play_no_fake_pct: 'Waiting on stream bytes.',
  dual_projection_label: 'Dual-Projection',
  character_heading: 'Characters',
  world_state_heading: 'Off-Screen State',
  cold_storage_heading: 'Cold Storage',
  cold_storage_recall_button: 'Pin to Hot Desk',
  suggestion_box_heading: 'Suggestion Box',
  suggestion_box_hidden_note: 'Hidden by default. Toggle to edit style rules and pacing.',
  habit7_heading: 'Soft Pacing (Habit 7)',
  aftermath_heading: 'Aftermath v2 Promotion',
  aftermath_button: 'Promote to Base Map v2',
  whatif_heading: 'What-If Timeline Fork',
  whatif_button: 'Fork Timeline',
  hardware_heading: 'Hardware Estimate',
  hardware_honesty: 'WebView browser estimate only. Full SoC, thermal, and driver probe runs in Tauri M2.',
  save_exit_line_1: 'Session saved locally.',
  save_exit_line_2: 'Ready when you return.',
  rare_easter_egg: 'I solved the forgetting. You handle the living.',
});

export const WORKSHOP_BRIDGE_QUIP_POOL: readonly string[] = Object.freeze([
  'Bridge attached. Ledger locked.',
  'Terminal linked. Base Map fixed.',
  'Bridge active. Zero UI canon.',
]);

export function collectAllLaneBObserverStrings(): string[] {
  const lines: string[] = [
    ONBOARDING_COPY.privacy_loyalty,
    ONBOARDING_COPY.fork_prompt,
    ONBOARDING_COPY.clinical_label,
    ONBOARDING_COPY.guided_label,
    ONBOARDING_COPY.clinical_screen.title,
    ONBOARDING_COPY.clinical_screen.line_1,
    ONBOARDING_COPY.clinical_screen.line_2,
    ONBOARDING_COPY.clinical_screen.line_3,
    ONBOARDING_COPY.clinical_screen.cta_enter,
    ONBOARDING_COPY.guided_next,
    ONBOARDING_COPY.guided_finish,
    ONBOARDING_COPY.mode_pure_harness,
    ONBOARDING_COPY.mode_workshop_bridge,
    ...ONBOARDING_COPY.guided_steps.flatMap((s) => [s.title, s.body]),
    ...Object.values(BYOM_PROBE_COPY),
    ...Object.values(LADDER_BLIND_COPY),
    ...Object.values(A11Y_COPY),
    ...Object.values(LIFECYCLE_COPY),
    ...WORKSHOP_BRIDGE_QUIP_POOL,
  ];
  return lines;
}
