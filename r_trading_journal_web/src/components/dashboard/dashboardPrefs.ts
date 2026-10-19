import { createContext, useContext } from 'react';

/**
 * Where the dashboard keeps a viewer's small picks (the XIRR/TWRR choice on
 * each card, the chart's range, benchmarks and tag).
 *
 * The app uses this browser's localStorage. The front page's product preview
 * shows the SAME dashboard components with sample data; it gives them a
 * fixed store instead, so the preview always looks the same and never reads
 * or changes the visitor's own picks.
 */
export interface DashboardPrefStore {
  read(key: string): string | null;
  write(key: string, value: string): void;
}

export const browserPrefStore: DashboardPrefStore = {
  read(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  write(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Storage unavailable (private mode) — the pick just won't persist.
    }
  },
};

/** A store that always answers `values` and ignores every write. */
export function fixedPrefStore(
  values: Readonly<Record<string, string>>,
): DashboardPrefStore {
  return {
    read: (key) => values[key] ?? null,
    write: () => {},
  };
}

export const DashboardPrefsContext =
  createContext<DashboardPrefStore>(browserPrefStore);

export function useDashboardPrefs(): DashboardPrefStore {
  return useContext(DashboardPrefsContext);
}
