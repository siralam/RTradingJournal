import { Prisma } from '@prisma/client';
import '../../src/prisma/prisma-decimal';
import type { Decimal } from '../../src/common/decimal';

/**
 * Turn a test value into the class a real database read returns: Prisma's
 * own copy of decimal.js, not ours (`src/common/decimal.ts` explains the
 * difference). A test double that stands in for a Prisma query should
 * return values made by this, so unit tests run the same class as
 * production.
 */
export function asDbDecimal(value: Decimal | string | number): Decimal {
  return new Prisma.Decimal(value);
}
