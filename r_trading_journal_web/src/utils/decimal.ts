// The ONE Decimal class and its setting (precision 50, ROUND_HALF_UP) come
// from the shared package, so the browser computes exactly like the backend.
// Never import `decimal.js` directly: the web's node_modules holds another
// copy (a jsdom dependency), which would be a second class without the
// setting. ESLint blocks that import.
import { Decimal, HUNDRED, ZERO } from '@rtj/shared';

export { Decimal, HUNDRED, ZERO };

export type DecimalLike = Decimal | string | number;

/**
 * Parse a wire-format decimal (string, or legacy number) into a Decimal.
 * Null/undefined/empty → null.
 */
const SCIENTIFIC_NOTATION = /[eE]/;

export function parseDecimal(
  value: DecimalLike | null | undefined,
): Decimal | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Decimal) return value;
  // Reject scientific notation (e.g. "1e5", "1.5E-3") — the wire contract is
  // plain fixed-notation decimal strings only.
  if (typeof value === 'string' && SCIENTIFIC_NOTATION.test(value)) {
    console.warn('[parseDecimal] rejected scientific notation input', value);
    return null;
  }
  try {
    return new Decimal(value);
  } catch (err) {
    console.warn('[parseDecimal] failed to parse', value, err);
    return null;
  }
}

/**
 * Parse, defaulting null/undefined to zero.
 */
export function parseDecimalOrZero(
  value: DecimalLike | null | undefined,
): Decimal {
  return parseDecimal(value) ?? new Decimal(0);
}

/**
 * Serialize a Decimal for JSON transport.
 */
export function serializeDecimal(value: Decimal): string {
  return value.toFixed();
}

export function serializeDecimalOrNull(
  value: Decimal | null | undefined,
): string | null {
  return value ? serializeDecimal(value) : null;
}

export type AbbreviateUnit = 'K' | 'M' | 'B' | 'T';

const ABBREVIATE_UNITS_DESC: AbbreviateUnit[] = ['T', 'B', 'M', 'K'];
const ABBREVIATE_THRESHOLDS: Record<AbbreviateUnit, Decimal> = {
  K: new Decimal('1e3'),
  M: new Decimal('1e6'),
  B: new Decimal('1e9'),
  T: new Decimal('1e12'),
};

function abbreviateDecimal(
  value: Decimal,
  allowed: readonly AbbreviateUnit[],
): { scaled: Decimal; unit: AbbreviateUnit } | null {
  if (allowed.length === 0) return null;
  const abs = value.abs();
  for (const unit of ABBREVIATE_UNITS_DESC) {
    if (!allowed.includes(unit)) continue;
    const threshold = ABBREVIATE_THRESHOLDS[unit];
    if (abs.gte(threshold)) {
      return { scaled: value.div(threshold), unit };
    }
  }
  return null;
}

export interface FormatDecimalOptions {
  /** Minimum fraction digits (default 0) */
  minDp?: number;
  /** Maximum fraction digits (default 8) */
  maxDp?: number;
  /** Rounding mode (default HALF_UP) */
  rounding?: Decimal.Rounding;
  /** Thousands separator (default true) */
  grouping?: boolean;
  /** Prefix "+" for positive values (default false) */
  showPositiveSign?: boolean;
  /**
   * Units to abbreviate with (e.g. ['K','M','B','T']). Default [] = no abbreviation.
   * Picks the largest allowed unit whose threshold the absolute value meets.
   */
  abbreviate?: readonly AbbreviateUnit[];
}

/**
 * Format a Decimal for display. Accepts Decimal | string | number.
 * - Rounds to maxDp using the given rounding mode.
 * - Strips trailing zeros beyond minDp.
 * - Optional thousands grouping.
 */
export function formatDecimal(
  value: DecimalLike | null | undefined,
  options: FormatDecimalOptions = {},
): string {
  if (value === null || value === undefined || value === '') return '--';
  const {
    minDp = 0,
    maxDp = 8,
    rounding = Decimal.ROUND_HALF_UP,
    grouping = true,
    showPositiveSign = false,
    abbreviate = [],
  } = options;

  const input = value instanceof Decimal ? value : new Decimal(value);
  const abbrev = abbreviateDecimal(input, abbreviate);
  const d = abbrev ? abbrev.scaled : input;

  // Round to maxDp first.
  const rounded = d.toDecimalPlaces(maxDp, rounding);

  // Format with minDp to get a fixed-point string, then trim trailing zeros beyond minDp.
  let formatted = rounded.toFixed(maxDp);

  if (maxDp > minDp) {
    // Strip trailing zeros down to minDp.
    const parts = formatted.split('.');
    if (parts.length === 2) {
      let frac = parts[1];
      while (frac.length > minDp && frac.endsWith('0')) {
        frac = frac.slice(0, -1);
      }
      formatted = frac.length > 0 ? `${parts[0]}.${frac}` : parts[0];
    }
  } else if (minDp > 0) {
    formatted = rounded.toFixed(minDp);
  } else {
    formatted = rounded.toFixed(0);
  }

  // Add thousands grouping.
  if (grouping) {
    const [intPart, fracPart] = formatted.split('.');
    const sign = intPart.startsWith('-') ? '-' : '';
    const absInt = sign ? intPart.slice(1) : intPart;
    const grouped = absInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    formatted = fracPart
      ? `${sign}${grouped}.${fracPart}`
      : `${sign}${grouped}`;
  }

  if (abbrev) {
    formatted = `${formatted}${abbrev.unit}`;
  }

  if (showPositiveSign && !rounded.isNegative() && !rounded.isZero()) {
    formatted = `+${formatted}`;
  }

  return formatted;
}

// Memoized per-currency presentation, derived once from Intl.
const currencyPresentationCache = new Map<
  string,
  { symbol: string; fractionDigits: number }
>();

function getCurrencyPresentation(currency: string): {
  symbol: string;
  fractionDigits: number;
} {
  let cached = currencyPresentationCache.get(currency);
  if (!cached) {
    // ISO 4217 minor unit (USD/EUR/GBP/CHF/AUD/CAD/HKD = 2, JPY = 0).
    let fractionDigits = 2;
    let symbol = currency;
    try {
      const nf = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
      });
      fractionDigits = nf.resolvedOptions().maximumFractionDigits ?? 2;
      // Extract the symbol without letting Intl format the digits for us.
      const part = nf.formatToParts(0).find((p) => p.type === 'currency');
      if (part) symbol = part.value;
    } catch {
      // Unknown/invalid code — fall back to the bare code with 2 dp.
    }
    cached = { symbol, fractionDigits };
    currencyPresentationCache.set(currency, cached);
  }
  return cached;
}

/**
 * Format a derived monetary value as currency — e.g. `$1,234.50`, `HK$1,234.50`,
 * `¥1,234`. The number of decimal places defaults to the currency's ISO 4217
 * minor unit (JPY → 0, most others → 2); pass `minDp`/`maxDp` to override (e.g.
 * for an asset price that needs more precision). The Intl symbol sits after any
 * leading sign so negatives/positives read as `-$1,234` / `+$1,234`.
 *
 * Intended for derived values (NAV, market value, P&L, cashflow/FX amounts) —
 * not raw asset prices, which keep their significant-digit formatters.
 */
export function formatCurrency(
  value: DecimalLike | null | undefined,
  currency: string = 'USD',
  options: FormatDecimalOptions = {},
): string {
  const { symbol, fractionDigits } = getCurrencyPresentation(currency);
  const { minDp = fractionDigits, maxDp = fractionDigits, ...rest } = options;
  const digits = formatDecimal(value, { minDp, maxDp, ...rest });
  if (digits === '--') return '--';

  // Keep any leading +/- sign in front of the symbol: -$1,234 / +$1,234.
  const sign =
    digits.startsWith('-') || digits.startsWith('+') ? digits[0] : '';
  const magnitude = sign ? digits.slice(1) : digits;
  return `${sign}${symbol}${magnitude}`;
}

/**
 * Format as percentage with sign.
 */
export function formatPercent(
  value: DecimalLike | null | undefined,
  options: FormatDecimalOptions = {},
): string {
  const { minDp = 2, maxDp = 2, showPositiveSign = true, ...rest } = options;
  const digits = formatDecimal(value, {
    minDp,
    maxDp,
    showPositiveSign,
    ...rest,
  });
  if (digits === '--') return '--';
  return `${digits}%`;
}
