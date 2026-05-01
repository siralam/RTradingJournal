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
