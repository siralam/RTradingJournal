import { StockSymbolSearchMatch } from '../../types';
import { CURRENCY_CODES } from '../ds-primitives/currency-select';

const SUPPORTED_CURRENCIES: ReadonlySet<string> = new Set(
  CURRENCY_CODES as readonly string[],
);

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Merge a date-only value with an "HH:mm" string into a single Date.
 * If the time string is malformed the date's existing time is kept, so a
 * missing/invalid time never silently shifts the day.
 */
export function combineDateAndTime(date: Date, time: string): Date {
  const m = TIME_RE.exec(time);
  const combined = new Date(date);
  if (m) {
    combined.setHours(Number(m[1]), Number(m[2]), 0, 0);
  }
  return combined;
}

/**
 * Keep only exchanges priced in a currency we can create positions in.
 * The backend rejects unsupported currencies (`@IsIn(SUPPORTED_CURRENCIES)`),
 * so unsupported exchanges are dead options and must not be offered.
 */
export function filterSupportedExchanges(
  matches: StockSymbolSearchMatch[],
): StockSymbolSearchMatch[] {
  return matches.filter((m) =>
    SUPPORTED_CURRENCIES.has((m.exchange.currency ?? '').toUpperCase()),
  );
}
