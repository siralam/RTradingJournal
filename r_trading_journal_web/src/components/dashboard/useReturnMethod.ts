import { useEffect, useState } from 'react';

export type ReturnMethod = 'xirr' | 'twrr';

/**
 * A stat card's return-methodology pick (money-weighted de-annualised XIRR
 * vs time-weighted TWRR). Persisted per card under its own localStorage key
 * so each card's choice sticks across reloads independently.
 */
export function useReturnMethod(
  storageKey: string,
): [ReturnMethod, (method: ReturnMethod) => void] {
  const [method, setMethod] = useState<ReturnMethod>(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      return stored === 'twrr' ? 'twrr' : 'xirr';
    } catch {
      return 'xirr';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, method);
    } catch {
      // Storage unavailable (private mode) — the pick just won't persist.
    }
  }, [storageKey, method]);

  return [method, setMethod];
}
