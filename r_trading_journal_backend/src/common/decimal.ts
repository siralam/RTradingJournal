import Decimal from 'decimal.js';

/**
 * The backend's ONE Decimal class and its ONE setting.
 *
 * All general maths uses `decimal.js` through this module, never Prisma's
 * own Decimal. Prisma ships a private copy of decimal.js, and the numbers it
 * reads from the database are instances of that copy. The two classes have
 * the same shape, so TypeScript lets them mix freely; but when they mix, the
 * number on the LEFT of an operation decides the precision, without any
 * warning. So `src/prisma/prisma-decimal.ts` gives Prisma's copy this same
 * setting. Then a value straight from the database computes exactly like
 * one of ours.
 *
 * This file stays free of Prisma, so pure maths can import it.
 * Writes need no conversion: Prisma accepts a decimal.js value as input.
 * ESLint allows importing `decimal.js` only here.
 */
export const DECIMAL_CONFIG = {
  precision: 50,
  rounding: Decimal.ROUND_HALF_UP,
} as const;
Decimal.set(DECIMAL_CONFIG);

export { Decimal };

export const ZERO = new Decimal(0);
export const HUNDRED = new Decimal(100);

const DEFAULT_MAX_DP = 20;

// DB column bound: DECIMAL(65,30) → 35 integer digits + 30 fractional digits.
export const MAX_DECIMAL_INT_DIGITS = 35;
export const MAX_DECIMAL_FRAC_DIGITS = 30;
const PLAIN_DECIMAL_PATTERN = /^-?(\d+(\.\d+)?|\.\d+)$/;

/**
 * The project's plain-decimal-string predicate (single source of truth for the
 * convention-9 wire format): an optional leading `-`, digits with an optional
 * fractional part, NO scientific notation, NO thousands separators, bounded by
 * the DECIMAL(65,30) column. Both the `@IsDecimalString()` DTO validator and
 * the CSV import row validator call this so the accepted shape never drifts
 * between the two ingress paths.
 */
export function isPlainDecimalString(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (!PLAIN_DECIMAL_PATTERN.test(value)) return false;
  const unsigned = value.startsWith('-') ? value.slice(1) : value;
  const [intPart, fracPart = ''] = unsigned.split('.');
  if (intPart.length > MAX_DECIMAL_INT_DIGITS) return false;
  if (fracPart.length > MAX_DECIMAL_FRAC_DIGITS) return false;
  return true;
}

/**
 * Serialize a Decimal for JSON wire format.
 *
 * Caps precision at `maxDp` decimal places (default 20) using HALF_UP rounding.
 * `toFixed()` with no argument after `toDecimalPlaces()` never uses exponent
 * notation (`toString()` would turn 0.00000005 into "5e-8", which the wire
 * contract forbids) and adds no trailing zeros, so "1.5000…0" comes out as
 * "1.5".
 *
 * Project decimal contract: numeric values cross the wire as strings; the
 * frontend re-hydrates with decimal.js at the TanStack Query boundary.
 */
export function serializeDecimal(d: Decimal): string;
export function serializeDecimal(d: Decimal | null): string | null;
export function serializeDecimal(
  d: Decimal | null,
  maxDp: number = DEFAULT_MAX_DP,
): string | null {
  if (d === null) return null;
  return d.toDecimalPlaces(maxDp, Decimal.ROUND_HALF_UP).toFixed();
}

/**
 * Convert a provider percent figure (e.g. 0.95 = 0.95%) to its decimal
 * fraction (0.0095). Single source for the "÷100" wire-contract semantic so
 * the percent→fraction rule (don't model the API on display, convention #15)
 * lives in one place rather than scattered `.div(100)` call sites.
 */
export function percentToFraction(percent: Decimal): Decimal {
  return percent.div(100);
}
