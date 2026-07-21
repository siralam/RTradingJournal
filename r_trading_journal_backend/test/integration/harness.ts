import { randomBytes } from 'crypto';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  DEFAULT_PORTFOLIO_CURRENCY,
  DEFAULT_PORTFOLIO_NAME,
  DEFAULT_R_PERCENTAGE,
  SUPPORTED_CURRENCIES,
  SupportedCurrency,
} from '../../src/portfolio/constants';
import { TEST_DB_PREFIX, TEST_DB_URL_ENV, databaseNameOf } from './db-admin';

/**
 * Per-suite helpers for integration specs. Everything funnels through
 * `createIntegrationPrisma()` so no spec can accidentally connect to a
 * non-throwaway database (e.g. via a leaked DATABASE_URL / .env pickup in
 * the generated Prisma client).
 */

/**
 * PrismaService bound explicitly to the throwaway DB the globalSetup
 * created. Throws when the harness env is missing or points anywhere
 * outside the `rtj_itest_*` namespace.
 *
 * Callers own the lifecycle: `await prisma.$disconnect()` in afterAll.
 */
export function createIntegrationPrisma(): PrismaService {
  const url = process.env[TEST_DB_URL_ENV];
  if (!url) {
    throw new Error(
      `${TEST_DB_URL_ENV} is not set — integration specs must run through ` +
        'test/jest-integration.json (npm run test:integration), whose ' +
        'globalSetup provisions the throwaway database.',
    );
  }
  const dbName = databaseNameOf(url);
  if (!dbName.startsWith(TEST_DB_PREFIX)) {
    throw new Error(
      `Refusing to run integration tests against "${dbName}" — only ` +
        `${TEST_DB_PREFIX}* databases are allowed.`,
    );
  }
  return new PrismaService({ datasources: { db: { url } } });
}

export interface SeededAccount {
  userId: string;
  portfolioId: string;
  baseCurrency: SupportedCurrency;
}

/**
 * Seed a minimal account the write paths need: User + UserSettings + default
 * Portfolio + one zero Balance row per supported currency. Mirrors
 * `UsersService.seedAccountDefaults` minus roles (RBAC is irrelevant to the
 * write-hook contract under test — services take `userId` directly).
 * Each call creates an independent account (unique email), so specs that
 * need isolation just seed again.
 */
export async function seedTestAccount(
  prisma: PrismaService,
  options?: { baseCurrency?: SupportedCurrency },
): Promise<SeededAccount> {
  const baseCurrency = options?.baseCurrency ?? DEFAULT_PORTFOLIO_CURRENCY;
  const suffix = randomBytes(4).toString('hex');

  const user = await prisma.user.create({
    data: {
      email: `itest-${suffix}@example.com`,
      password: null,
      name: `itest-${suffix}`,
      settings: { create: {} },
    },
  });

  const portfolio = await prisma.portfolio.create({
    data: {
      userId: user.id,
      name: DEFAULT_PORTFOLIO_NAME,
      currency: baseCurrency,
      rPercentage: DEFAULT_R_PERCENTAGE,
      balances: {
        create: SUPPORTED_CURRENCIES.map((currency) => ({
          currency,
          amount: '0',
        })),
      },
    },
  });

  return { userId: user.id, portfolioId: portfolio.id, baseCurrency };
}
