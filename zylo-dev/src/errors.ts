/**
 * Runtime-agnostic error type shared by Node CLI adapters and browser/WebView
 * Bridge callers (zero `node:` imports).
 */
export class ZyloDevError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`zylo-dev error [${code}]: ${message}`);
    this.name = 'ZyloDevError';
    this.code = code;
  }
}
