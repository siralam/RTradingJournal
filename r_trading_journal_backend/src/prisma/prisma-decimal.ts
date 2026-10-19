import { Prisma } from '@prisma/client';
import { DECIMAL_CONFIG } from '../common/decimal';

/**
 * Give Prisma's private copy of decimal.js the same setting as our own
 * Decimal (`src/common/decimal.ts` explains why). Every number Prisma reads
 * from the database is an instance of that copy, and only a Prisma client
 * can produce one, so each file that creates a client imports this module
 * for its side effect. A spec checks that `PrismaService` does.
 */
Prisma.Decimal.set(DECIMAL_CONFIG);
