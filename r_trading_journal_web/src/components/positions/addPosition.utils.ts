import { StockSymbolSearchMatch } from '../../types';
import { CURRENCY_CODES } from '../ds-primitives/currency-select';
import { combineLocalDateWithTime } from '../../utils/datetime';
import { apiErrorCode } from '../../utils/api';

const SUPPORTED_CURRENCIES: ReadonlySet<string> = new Set(
  CURRENCY_CODES as readonly string[],
);

/**
 * Merge a calendar date from a date-picker with an "HH:mm" wall-clock string,
 * treating the time as being in `timeZone`, and return the correct UTC instant.
 *
 * Falls back to 00:00 in `timeZone` when `time` is malformed.
 */
export function combineDateAndTime(
  date: Date,
  time: string,
  timeZone: string,
): Date {
  return combineLocalDateWithTime(date, time, timeZone);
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

/**
 * The i18n key of the message shown when adding a position fails. The server's
 * `errorCode` decides it; its English `message` is not for display. Each known
 * code gets text that says what the user can do: wait and retry (busy or
 * unreachable price service), or pick another symbol (unknown symbol — a retry
 * never helps). Other errors keep the general message.
 */
export function addPositionErrorKey(error: unknown): string {
  switch (apiErrorCode(error)) {
    case 'FINNHUB_RATE_LIMITED':
      return 'positions.addFailedRateLimited';
    case 'FINNHUB_FETCH_ERROR':
      return 'positions.addFailedMarketData';
    case 'INVALID_STOCK_SYMBOL':
      return 'positions.addFailedInvalidSymbol';
    default:
      return 'positions.addFailed';
  }
}
