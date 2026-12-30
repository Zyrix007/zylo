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
  fork_prompt: 'Select launch track.',
  clinical_label: 'Clinical',
  guided_label: 'Guided Watcher',
  clinical_screen: Object.freeze({
    title: 'Zylo Harness',
    line_1: 'Local-first state engine. Zero bundled stories. Zero bundled models.',
    line_2: 'Attach a ledger, bind a model endpoint, or step through zero-token replay.',
    line_3: 'Nobody else sees these worlds. Only you, and the ledger.',
    cta_enter: 'Enter Hub',
  }),
  guided_steps: Object.freeze([
    Object.freeze({
      step: 1,
      node_id: 'hub',
      title: 'The Ledger',
      body: 'Base state remains immutable. Active shifts write to the overlay ledger.',
    }),
    Object.freeze({
      step: 2,
      node_id: 'bridge',
      title: 'The Endpoint',
      body: 'Models connect over loopback or gateway. Connection is verified by probe before claim.',
    }),
    Object.freeze({
      step: 3,
      node_id: 'replay',
      title: 'Zero-Token Replay',
      body: 'Inspect stored events and dry-run payloads locally without spending tokens.',
    }),
  ]),
  guided_next: 'Next Step',
  guided_finish: 'Enter Hub',
  mode_pure_harness: 'Pure Harness',
  mode_workshop_bridge: 'Workshop Bridge',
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
  offline_banner: 'Offline state. Local replay, ledger inspection, and dry-run remain available.',
  refusal_banner: 'Model declined this request. Wire dimmed. Revise prompt or switch endpoint.',
});

export const LIFECYCLE_COPY = Object.freeze({
  hub_bar_save: 'Save',
  hub_bar_rollback: 'Rollback',
  hub_bar_model: 'Model',
  hub_bar_close_episode: 'Close Episode',
  hub_bar_pure_harness: 'Pure Harness',
  play_heading: 'Calm Reading Surface',
  play_composer_label: 'Input',
  play_send: 'Dispatch',
  play_cancel: 'Abort',
  play_dry_run: 'Dry Run (0 Tokens)',
  play_replay_step: 'Step Replay',
  play_replay_reset: 'Reset Replay',
  play_no_fake_pct: 'Waiting on stream bytes. No synthetic progress.',
  dual_projection_label: 'Dual-Projection',
  character_heading: 'Character Registry',
  world_state_heading: 'Off-Screen World State',
  cold_storage_heading: 'Cold Storage Recall',
  cold_storage_recall_button: 'Pin to Hot Desk',
  suggestion_box_heading: 'Suggestion Box',
  suggestion_box_hidden_note: 'Hidden by default. Toggle to edit persistent style rules and soft pacing.',
  habit7_heading: 'Soft Pacing (Habit 7)',
  aftermath_heading: 'Aftermath v2 Promotion',
  aftermath_button: 'Promote to Base Map v2',
  whatif_heading: 'What-If Timeline Fork',
  whatif_button: 'Fork Timeline',
  hardware_heading: 'Hardware Estimate',
  hardware_honesty: 'WebView browser estimate only. Full SoC, thermal, and driver probe runs in Tauri M2.',
  save_exit_line_1: 'State flushed to ledger.',
  save_exit_line_2: 'Zylo remains until resumed.',
  rare_easter_egg: 'I solved the forgetting. You handle the living.',
});

export const WORKSHOP_BRIDGE_QUIP_POOL: readonly string[] = Object.freeze([
  'Workshop bridge attached. Shared ledger guarded by lock.',
  'External terminal connected. Base Map remains immutable.',
  'Bridge telemetry active. Zero canon logic in UI.',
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
