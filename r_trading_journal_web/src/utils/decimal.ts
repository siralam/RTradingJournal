import Decimal from 'decimal.js';

Decimal.set({ precision: 50, rounding: Decimal.ROUND_HALF_UP });

export { Decimal };

export const ZERO = new Decimal(0);
export const HUNDRED = new Decimal(100);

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

/**
 * Format as currency — uses Intl for symbol, formats digits via formatDecimal.
 */
export function formatCurrency(
  value: DecimalLike | null | undefined,
  currency: string = 'USD',
  options: FormatDecimalOptions = {},
): string {
  const { minDp = 2, maxDp = 2, ...rest } = options;
  const digits = formatDecimal(value, { minDp, maxDp, ...rest });
  if (digits === '--') return '--';

  // Get the currency symbol via Intl without formatting the number ourselves.
  const parts = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).formatToParts(0);
  const symbol = parts.find((p) => p.type === 'currency')?.value ?? currency;

  // Handle negative sign placement.
  if (digits.startsWith('-')) {
    return `-${symbol}${digits.slice(1)}`;
  }
  return `${symbol}${digits}`;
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
