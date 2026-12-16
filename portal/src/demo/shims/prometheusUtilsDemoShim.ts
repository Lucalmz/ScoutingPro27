export function safeJsonParse<T>(raw: string | null | undefined, fallback?: T): T | null {
  if (!raw || typeof raw !== 'string') return fallback ?? null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback ?? null;
  }
}

export function createLogger(_scope: string) {
  return {
    debug: (..._args: unknown[]) => {},
    info: (..._args: unknown[]) => {},
    warn: (...args: unknown[]) => console.warn(...args),
    error: (...args: unknown[]) => console.error(...args),
  };
}

export function setDiagnosticsAppName(_name: string): void {
  // No-op in Demo mode
}

export function setDiagnosticsEnabled(_enabled: boolean): void {
  // No-op in Demo mode
}
