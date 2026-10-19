import { Prisma } from '@prisma/client';

/**
 * Decimal alias for portfolio calculators.
 *
 * Calculators are framework-free pure functions. They depend on Prisma's
 * Decimal type (which wraps decimal.js) and nothing else from the runtime.
 * Tests instantiate these directly via `new Decimal(...)`.
 */
export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;

export const ZERO = new Decimal(0);
export const HUNDRED = new Decimal(100);
