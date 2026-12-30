/**
 * Observer persona copy dictionary (Lane A).
 *
 * Strict Zylo Taste Filter rules:
 * - Zero exclamation marks.
 * - Zero praise or cheerleading words.
 * - Zero narrative, canon, or story semantics.
 * - Detached, competent, concise telemetry voice.
 */

export const OBSERVER_CORE_LINES = Object.freeze({
  status_watching: 'Zylo is watching.',
  privacy_ledger: 'Only you, and the ledger.',
  pure_harness_ready: 'Pure harness active. Bring a ledger and a model.',
  workshop_bridge_ready: 'Workshop bridge attached. Read-only canon enforced.',
  stream_idle: 'Idle. Awaiting input.',
  stream_connecting: 'Connecting to endpoint.',
  stream_prefill: 'Prefill in progress. Local baseline 11-18s. No synthetic progress.',
  stream_thinking: 'Endpoint silent. Reasoning pause tolerated.',
  stream_streaming: 'Receiving stream.',
  stream_complete: 'Stream complete.',
  stream_aborted: 'Request aborted by caller.',
  save_exit_line_1: 'State flushed to ledger.',
  save_exit_line_2: 'Zylo remains until resumed.',
  rare_easter_egg: 'The wire remembers what the window forgets.',
});

export interface DualVoiceError {
  readonly code: string;
  readonly status_line: string;
  readonly detail_line: string;
}

export const OBSERVER_ERROR_TABLE: Readonly<Record<string, DualVoiceError>> = Object.freeze({
  ECONNREFUSED: Object.freeze({
    code: 'ECONNREFUSED',
    status_line: 'Loopback endpoint unreachable.',
    detail_line: 'Verify local inference server is running on 127.0.0.1 and retry.',
  }),
  CORS_BLOCKED: Object.freeze({
    code: 'CORS_BLOCKED',
    status_line: 'Browser origin denied by endpoint.',
    detail_line: 'Enable loopback CORS on the runtime or route through the dev-only proxy.',
  }),
  TIMEOUT: Object.freeze({
    code: 'TIMEOUT',
    status_line: 'Endpoint exceeded timeout window.',
    detail_line: 'Check local load or raise timeout for long reasoning turns.',
  }),
  RATE_LIMIT_429: Object.freeze({
    code: 'RATE_LIMIT_429',
    status_line: 'Endpoint returned HTTP 429.',
    detail_line: 'Bounded backoff active. Retry after rate limit clears.',
  }),
  HTTP_ERROR: Object.freeze({
    code: 'HTTP_ERROR',
    status_line: 'Endpoint returned an error response.',
    detail_line: 'Inspect status code and endpoint logs. Secrets redacted.',
  }),
  ABORTED: Object.freeze({
    code: 'ABORTED',
    status_line: 'Stream canceled.',
    detail_line: 'Active connection closed via AbortController.',
  }),
  GRAPHICS_LOST: Object.freeze({
    code: 'GRAPHICS_LOST',
    status_line: 'Graphics context unavailable.',
    detail_line: 'Stepped down to fallback renderer automatically.',
  }),
  NON_LOOPBACK_DENIED: Object.freeze({
    code: 'NON_LOOPBACK_DENIED',
    status_line: 'Non-loopback renderer target rejected.',
    detail_line: 'External renderer emitters are restricted to 127.0.0.1, localhost, or [::1].',
  }),
  INVALID_EVENT: Object.freeze({
    code: 'INVALID_EVENT',
    status_line: 'Event rejected by core schema.',
    detail_line: 'Stream event failed validateEvent check and was not emitted.',
  }),
});

export const OBSERVER_QUIPS = Object.freeze({
  pure_harness: Object.freeze([
    'Zero stories bundled. Zero models bundled.',
    'Ledger empty. Ready for import.',
    'The eye renders topology, not prose.',
  ]),
  workshop_bridge: Object.freeze([
    'External bridge bound. Base Map remains read-only.',
    'IPC channel open on loopback.',
    'Replay runs at zero token cost.',
  ]),
});

export const FORBIDDEN_PRAISE_PATTERNS: readonly RegExp[] = Object.freeze([
  /\bawesome\b/i,
  /\bamazing\b/i,
  /\bgreat job\b/i,
  /\bwell done\b/i,
  /\bcongratulations\b/i,
  /\bcongrats\b/i,
  /\bfantastic\b/i,
  /\bbrilliant\b/i,
  /\bwonderful\b/i,
  /\bepic\b/i,
  /\bwelcome back\b/i,
  /\bhappy to help\b/i,
  /\blet's go\b/i,
  /\byay\b/i,
  /\bhooray\b/i,
  /\bexciting\b/i,
  /\bsuperb\b/i,
]);

export interface ObserverAuditIssue {
  readonly kind: 'exclamation' | 'praise';
  readonly match: string;
}

export function auditObserverText(text: string): ObserverAuditIssue[] {
  const issues: ObserverAuditIssue[] = [];
  if (text.includes('!')) {
    issues.push({ kind: 'exclamation', match: '!' });
  }
  for (const re of FORBIDDEN_PRAISE_PATTERNS) {
    const m = re.exec(text);
    if (m) {
      issues.push({ kind: 'praise', match: m[0] });
    }
  }
  return issues;
}

export function getObserverError(code: string): DualVoiceError {
  return (
    OBSERVER_ERROR_TABLE[code] ?? {
      code: 'UNKNOWN',
      status_line: 'Unhandled runtime condition.',
      detail_line: 'Inspect diagnostic telemetry. Secrets redacted.',
    }
  );
}

export function collectAllObserverStrings(): string[] {
  const lines: string[] = [
    ...Object.values(OBSERVER_CORE_LINES),
    ...OBSERVER_QUIPS.pure_harness,
    ...OBSERVER_QUIPS.workshop_bridge,
  ];
  for (const err of Object.values(OBSERVER_ERROR_TABLE)) {
    lines.push(err.status_line, err.detail_line);
  }
  return lines;
}
