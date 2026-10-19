import { createIntegrationPrisma, seedTestAccount } from './harness';
import { SUPPORTED_CURRENCIES } from '../../src/portfolio/constants';
import { TEST_DB_PREFIX } from './db-admin';
import { Decimal } from '../../src/common/decimal';

/**
 * Harness self-check: proves the throwaway DB was provisioned, migrated, and
 * is seedable — so a failure here (vs in a real integration spec) points at
 * the harness, not the code under test.
 */
describe('integration harness', () => {
  const prisma = createIntegrationPrisma();

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('is connected to a throwaway rtj_itest database', async () => {
    const rows = await prisma.$queryRaw<
      { current_database: string }[]
    >`SELECT current_database()`;
    expect(rows[0].current_database.startsWith(TEST_DB_PREFIX)).toBe(true);
  });

  it('ran every migration (none pending, none failed)', async () => {
    const rows = await prisma.$queryRaw<
      { unfinished: bigint }[]
    >`SELECT COUNT(*)::bigint AS unfinished FROM _prisma_migrations WHERE finished_at IS NULL`;
    expect(Number(rows[0].unfinished)).toBe(0);

    const applied = await prisma.$queryRaw<
      { applied: bigint }[]
    >`SELECT COUNT(*)::bigint AS applied FROM _prisma_migrations`;
    expect(Number(applied[0].applied)).toBeGreaterThan(0);
  });

  it('seeds an account with one zero Balance row per supported currency', async () => {
    const { userId, portfolioId } = await seedTestAccount(prisma);

    const balances = await prisma.balance.findMany({ where: { portfolioId } });
    expect(balances.map((b) => b.currency).sort()).toEqual(
      [...SUPPORTED_CURRENCIES].sort(),
    );
    for (const balance of balances) {
      expect(balance.amount.eq(new Decimal(0))).toBe(true);
    }

    const settings = await prisma.userSettings.findUnique({
      where: { userId },
    });
    expect(settings).not.toBeNull();
  });
});
