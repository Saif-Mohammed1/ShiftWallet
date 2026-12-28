import { useCallback, useRef, useState } from 'react';

export interface ActionLock {
  readonly busy: boolean;
  /**
   * Executes `fn` exclusively. A synchronous `useRef` mutex ensures that a rapid
   * double-tap within the same render frame cannot fire two concurrent financial
   * postings or restore operations (Mandate #2).
   */
  readonly runExclusive: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
}

export function useActionLock(): ActionLock {
  const lockedRef = useRef(false);
  const [busy, setBusy] = useState(false);

  const runExclusive = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (lockedRef.current) {
      return undefined;
    }
    lockedRef.current = true;
    setBusy(true);
    try {
      return await fn();
    } finally {
      lockedRef.current = false;
      setBusy(false);
    }
  }, []);

  return { busy, runExclusive };
}
