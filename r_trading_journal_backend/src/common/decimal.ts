import { Prisma } from '@prisma/client';

const DEFAULT_MAX_DP = 20;

/**
 * Serialize a Decimal for JSON wire format.
 *
 * Caps precision at `maxDp` decimal places (default 20) using HALF_UP rounding.
 * `toString()` after `toDecimalPlaces()` strips trailing zeros, so "1.5000…0"
 * comes out as "1.5".
 *
 * Project decimal contract: numeric values cross the wire as strings; the
 * frontend re-hydrates with decimal.js at the TanStack Query boundary.
 */
export function serializeDecimal(d: Prisma.Decimal): string;
export function serializeDecimal(d: Prisma.Decimal | null): string | null;
export function serializeDecimal(
  d: Prisma.Decimal | null,
  maxDp: number = DEFAULT_MAX_DP,
): string | null {
  if (d === null) return null;
  return d.toDecimalPlaces(maxDp, Prisma.Decimal.ROUND_HALF_UP).toString();
}

/**
 * Convert a provider percent figure (e.g. 0.95 = 0.95%) to its decimal
 * fraction (0.0095). Single source for the "÷100" wire-contract semantic so
 * the percent→fraction rule (don't model the API on display, convention #15)
 * lives in one place rather than scattered `.div(100)` call sites.
 */
export function percentToFraction(percent: Prisma.Decimal): Prisma.Decimal {
  return percent.div(100);
}
