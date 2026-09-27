import { useEffect, useState } from 'react';
import { useDashboardPrefs } from './dashboardPrefs';

export type ReturnMethod = 'xirr' | 'twrr';

/** Each card's own pref-store key. */
export const RETURN_METHOD_PREF_KEYS = {
  ytd: 'rp-dash-ytd-method',
  inception: 'rp-dash-incep-method',
} as const;

/**
 * A stat card's return-methodology pick (money-weighted de-annualised XIRR
 * vs time-weighted TWRR). Persisted per card under its own key (in the
 * dashboard pref store — localStorage in the app) so each card's choice
 * sticks across reloads independently.
 */
export function useReturnMethod(
  storageKey: string,
): [ReturnMethod, (method: ReturnMethod) => void] {
  const prefs = useDashboardPrefs();
  const [method, setMethod] = useState<ReturnMethod>(() =>
    prefs.read(storageKey) === 'twrr' ? 'twrr' : 'xirr',
  );

  useEffect(() => {
    prefs.write(storageKey, method);
  }, [prefs, storageKey, method]);

  return [method, setMethod];
}
