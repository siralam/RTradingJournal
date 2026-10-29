// The names of the export files. The backend writes them in the download
// header, and the web shows them before the export starts and uses them for
// the files inside a ZIP. Both must give the same name, so the rule lives here.

import { partsInZone } from './zoneTime.js';

/** Every export file name starts with the app's name. */
export const EXPORT_FILE_PREFIX = 'r_trading_journal_';

/**
 * The middle part of each file name. The keys of the three record kinds are
 * the API's `types` values (`GET /export/transactions?types=`).
 */
export const EXPORT_FILE_NAMES = {
  transactions: 'transactions_positions',
  cashflows: 'transactions_cashflows',
  fxConversions: 'transactions_fx_conversions',
  /** Several kinds in one file (`merge=true`). */
  merged: 'transactions_all_types',
  performance: 'performance_history',
} as const;

export type ExportFileKey = keyof typeof EXPORT_FILE_NAMES;

/** `YYYYMMDD` of `now` in the time zone `tz`, for a file name. */
export function exportStamp(now: Date, tz: string): string {
  const p = partsInZone(now, tz);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(p.year, 4)}${pad(p.month)}${pad(p.day)}`;
}

/** `r_trading_journal_<name>_<YYYYMMDD>.csv` */
export function exportFileName(key: ExportFileKey, stamp: string): string {
  return `${EXPORT_FILE_PREFIX}${EXPORT_FILE_NAMES[key]}_${stamp}.csv`;
}

/** `r_trading_journal_export_<YYYYMMDD>.zip`, for several files at once. */
export function exportZipName(stamp: string): string {
  return `${EXPORT_FILE_PREFIX}export_${stamp}.zip`;
}
