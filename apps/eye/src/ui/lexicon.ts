/**
 * Calm Observer Lexicon copy swap (`apps/eye/src/ui/lexicon.ts`).
 *
 * Default ON (`observerLexicon: true`), toggleable to Plain Everyday Labels in
 * onboarding and Settings. Zero layout churn, zero exclamation marks, zero
 * praise/cheerleading copy.
 */

const OBSERVER_DICT: Readonly<Record<string, string>> = Object.freeze({
  Play: 'Proceed',
  Stage: 'Chamber',
  Worlds: 'Indexes',
  Ledger: 'Chronicle',
  Cast: 'Dossier',
  Settings: 'Calibrate',
  'Models and seals': 'Engines and seals',
  'Save snapshot': 'Seal checkpoint',
  'Load preview scene': 'Mount sample scene',
  'Clear preview scene': 'Clear sample scene',
  'Empty ledger ready': 'Empty chronicle ready',
  'Dry-run': 'Simulate',
  Rollback: 'Revert',
  Continue: 'Advance',
  Reroll: 'Recast',
  Branch: 'Fork',
  Packs: 'Modules',
  Sync: 'Archive',
  Diagnostics: 'Telemetry',
  'Pin to note': 'Pin to chronicle',
  'Quote in reply': 'Cite in line',
  'Branch from turn': 'Fork from turn',
  'Terminal Mode': 'Pure Harness',
  'Workshop Bridge': 'Folder Link',
  Gallery: 'Plates',
  State: 'State',
  Timeline: 'Timeline',
  Checkpoints: 'Checkpoints',
  Branches: 'Forks',
  'Close episode': 'Close cycle',
  'Save & Exit': 'Seal & Exit',
  'Stage backdrop': 'Chamber backdrop',
  'Import world': 'Ingest index',
  'Live Wiki JIT': 'Live Wiki feed',
  'Choose': 'Select',
  'Clear': 'Clear',
  'Probe endpoint': 'Verify endpoint',
  'Save as profile': 'Store profile',
  'Back': 'Return',
  'Open commands': 'Index commands',
  'No model probed': 'No engine linked',
  'Empty world': 'Empty chronicle',
  'Local workspace': 'Local chamber',
  'Open Workspace': 'Enter Chamber',
  'Getting started': 'Calibration sequence',
  'Connect model': 'Link engine',
  'Load world or preview': 'Mount index or sample',
  'Save checkpoint': 'Seal checkpoint',
  'Episode shelf': 'Cycle shelf',
  'Resume': 'Resume',
  'Revisit': 'Inspect',
  'Fork': 'Fork',
  'On-device model': 'Resident engine',
  'Cloud API': 'Remote gateway',
  'Home Wi-Fi': 'Local network',
  'This Phone': 'This device',
});

export function lexiconLabel(plain: string, observerEnabled: boolean): string {
  if (!observerEnabled) return plain;
  return OBSERVER_DICT[plain] ?? plain;
}

export const OBSERVER_LEXICON_PAIRS: ReadonlyArray<readonly [string, string]> = Object.freeze(
  Object.entries(OBSERVER_DICT),
);

export interface VoiceErrorView {
  readonly title: string;
  readonly summary: string;
  readonly technical: string;
}

/**
 * Translates raw transport/runtime error codes into calm, readable messages.
 * Raw codes stay tucked inside expandable Technical Details.
 */
export function mapErrorForVoice(
  code: string | null | undefined,
  rawMessage: string,
  observerEnabled: boolean,
): VoiceErrorView {
  const norm = (code ?? '').trim().toUpperCase();
  const raw = rawMessage.trim() || 'Unknown runtime error.';
  let title = observerEnabled ? 'Signal interrupted' : 'Connection issue';
  let summary = observerEnabled
    ? 'The engine did not complete this request. Inspect technical details or switch endpoints.'
    : 'The model could not complete this request. Check your connection or try another model.';

  if (norm === 'ECONNREFUSED' || /ECONNREFUSED|connection refused/i.test(raw)) {
    title = observerEnabled ? 'Endpoint unreachable' : 'Could not reach server';
    summary = observerEnabled
      ? 'No listener responded at that address. Confirm the local runtime is running and retry.'
      : 'Nothing answered at that address. Make sure the local server is running and try again.';
  } else if (norm === 'CORS_BLOCKED' || /CORS|cross-origin/i.test(raw)) {
    title = observerEnabled ? 'Browser origin denied' : 'Blocked by browser policy';
    summary = observerEnabled
      ? 'Browser security blocked this request. The Android app routes requests natively without CORS limits.'
      : 'The browser blocked this address. Use the Android app or enable CORS on your server.';
  } else if (norm === 'RATE_LIMIT_429' || norm === 'HTTP_429' || /\b429\b/.test(raw)) {
    title = observerEnabled ? 'Rate limit reached' : 'Too many requests';
    summary = observerEnabled
      ? 'The gateway paused requests temporarily. Wait a moment before retrying.'
      : 'The provider asked us to slow down. Wait a moment and try again.';
  } else if (norm === 'TIMEOUT' || /timed out|timeout/i.test(raw)) {
    title = observerEnabled ? 'Response timed out' : 'Request timed out';
    summary = observerEnabled
      ? 'No bytes arrived within the wait window. Local prefill or remote load may still be busy.'
      : 'The model took too long to answer. Try again or pick a smaller model.';
  } else if (norm === 'ABORTED' || /aborted|canceled/i.test(raw)) {
    title = observerEnabled ? 'Cycle halted' : 'Stopped';
    summary = observerEnabled ? 'Generation stopped on request.' : 'Generation was stopped.';
  } else if (norm === 'INVALID_URL') {
    title = observerEnabled ? 'Address malformed' : 'Invalid web address';
    summary = observerEnabled
      ? 'Enter a full http:// or https:// base URL.'
      : 'Enter a full URL starting with http:// or https://.';
  } else if (/\b401\b|\b403\b/.test(raw) || norm === 'HTTP_ERROR') {
    if (/\b401\b/.test(raw)) {
      title = observerEnabled ? 'Credential rejected' : 'API key rejected';
      summary = observerEnabled
        ? 'The endpoint declined the stored key. Update it in Models and retry.'
        : 'That API key was not accepted. Re-enter your key and try again.';
    } else if (/\b403\b/.test(raw)) {
      title = observerEnabled ? 'Access refused' : 'Access denied';
      summary = observerEnabled
        ? 'The endpoint denied access to this route or model.'
        : 'Your account or key does not have access to this model.';
    } else if (/\b404\b/.test(raw)) {
      title = observerEnabled ? 'Route or model absent' : 'Model or URL not found';
      summary = observerEnabled
        ? 'Check the base URL (usually ending in /v1) and verify the exact Model ID.'
        : 'Check that the URL ends in /v1 and that the Model ID is spelled accurately.';
    }
  }

  return {
    title,
    summary,
    technical: norm ? `${norm}: ${raw}` : raw,
  };
}

export function formatVectorBackendLabel(backend: string | null | undefined): string {
  const b = (backend ?? 'memory').toLowerCase();
  if (b === 'indexeddb') return 'IndexedDB (persistent)';
  if (b === 'opfs') return 'OPFS (persistent)';
  return 'Memory (session only)';
}

