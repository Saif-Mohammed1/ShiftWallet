/**
 * Single-flight guard for actions that must never run concurrently
 * (e.g., posting a journal entry, confirming a paycheck, or restoring a backup).
 * Reused directly from Language Notebook (fixes B-001).
 */
export interface SingleFlight {
  readonly inFlight: boolean;
  run<T>(work: () => Promise<T>): Promise<T>;
}

export function createSingleFlight(): SingleFlight {
  let current: Promise<unknown> | null = null;

  return {
    get inFlight(): boolean {
      return current !== null;
    },
    run<T>(work: () => Promise<T>): Promise<T> {
      if (current !== null) {
        return current as Promise<T>;
      }
      const started = work().finally(() => {
        current = null;
      });
      current = started;
      return started;
    },
  };
}
