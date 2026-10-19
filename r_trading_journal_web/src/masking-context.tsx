import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactNode } from 'react';

/**
 * Privacy masking — a UI-layer toggle that hides actual money amounts
 * (and position/transaction quantities) behind `****`. Display-only:
 * every value is still fetched, parsed, and computed normally; only the
 * final formatted string is replaced at render time, so calculations,
 * sorting, and charts are unaffected.
 *
 * Percentages, R multiples, and live market prices (public data) stay
 * visible — they don't reveal the portfolio's absolute size.
 *
 * Every money/quantity formatter call must wrap its output in `mask(...)` or
 * in the identity marker `keepVisible(...)` (`src/utils/masking.ts`) — the
 * `rtj/require-masking-annotation` ESLint rule enforces this.
 */

const STORAGE_KEY = 'rtj.maskAmounts';

export const MASKED_AMOUNT = '****';

/**
 * Replace a formatted amount with `****`. `--` (value unavailable) and `''`
 * (nothing rendered) pass through unchanged — masking hides a real value,
 * it must never suggest one exists where there is a data gap.
 */
export function maskFormattedAmount(formatted: string): string {
  return formatted === '--' || formatted === '' ? formatted : MASKED_AMOUNT;
}

export interface MaskingContextValue {
  masked: boolean;
  toggleMasked: () => void;
  /**
   * Identity when masking is off; `maskFormattedAmount` when on. Wrap the
   * OUTPUT of a formatter: `mask(formatCurrency(value, currency))`.
   */
  mask: (formatted: string) => string;
}

const MaskingContext = createContext<MaskingContextValue | null>(null);

export function MaskingProvider({ children }: { children: ReactNode }) {
  const [masked, setMasked] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, String(masked));
    } catch {
      // Storage unavailable (private mode) — the toggle still works for the session.
    }
  }, [masked]);

  const toggleMasked = useCallback(() => setMasked((m) => !m), []);

  const value = useMemo<MaskingContextValue>(
    () => ({
      masked,
      toggleMasked,
      mask: masked ? maskFormattedAmount : (formatted: string) => formatted,
    }),
    [masked, toggleMasked],
  );

  return (
    <MaskingContext.Provider value={value}>{children}</MaskingContext.Provider>
  );
}

const ALWAYS_VISIBLE: MaskingContextValue = {
  masked: false,
  toggleMasked: () => {},
  mask: (formatted) => formatted,
};

/**
 * Amounts always visible, whatever this device's hide-amounts setting is.
 * Only for SAMPLE data (the front page's product preview): hiding made-up
 * numbers protects nothing and would only blank out the preview.
 */
export function AlwaysVisibleAmounts({ children }: { children: ReactNode }) {
  return (
    <MaskingContext.Provider value={ALWAYS_VISIBLE}>
      {children}
    </MaskingContext.Provider>
  );
}

export function useMasking(): MaskingContextValue {
  const ctx = useContext(MaskingContext);
  if (!ctx) {
    throw new Error('useMasking must be used within MaskingProvider');
  }
  return ctx;
}
