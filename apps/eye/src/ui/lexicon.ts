/**
 * Lightweight Observer Lexicon copy swap (`apps/eye/src/ui/lexicon.ts`).
 *
 * Default ON (`observerLexicon: true`), toggleable to Plain Labels in Settings.
 * Zero layout churn, zero exclamation marks, zero praise/cheerleading copy.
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
});

export function lexiconLabel(plain: string, observerEnabled: boolean): string {
  if (!observerEnabled) return plain;
  return OBSERVER_DICT[plain] ?? plain;
}

export const OBSERVER_LEXICON_PAIRS: ReadonlyArray<readonly [string, string]> = Object.freeze(
  Object.entries(OBSERVER_DICT),
);
