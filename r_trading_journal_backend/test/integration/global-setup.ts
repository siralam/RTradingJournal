import { execSync } from 'child_process';
import { randomBytes } from 'crypto';
import {
  BACKEND_ROOT,
  TEST_DB_PREFIX,
  TEST_DB_URL_ENV,
  connectAdmin,
  dropTestDatabase,
  resolveBaseDbUrl,
  withDatabaseName,
} from './db-admin';

/**
 * Jest globalSetup: provision one throwaway `rtj_itest_<random>` database and
 * run `prisma migrate deploy` against it. The resulting URL is exported via
 * `process.env[TEST_DB_URL_ENV]` — Jest spawns workers after globalSetup, so
 * they inherit it. Tests must obtain their Prisma client via the harness
 * (`createIntegrationPrisma`), which re-checks the `rtj_itest_` prefix.
 */
export default async function globalSetup(): Promise<void> {
  const baseUrl = resolveBaseDbUrl();
  const admin = connectAdmin(baseUrl);
  try {
    // Sweep leftovers from crashed runs first (teardown does not run when a
    // run is killed). The prefix namespace belongs exclusively to this
    // harness, and runs are serialized (local dev machine / ephemeral CI),
    // so dropping every leftover is safe.
    // `_` is a LIKE wildcard, so the pattern over-matches; the literal
    // startsWith filter below is what enforces the actual namespace.
    const candidates = await admin.$queryRawUnsafe<{ datname: string }[]>(
      `SELECT datname FROM pg_database WHERE datname LIKE '${TEST_DB_PREFIX}%'`,
    );
    const stale = candidates.filter(({ datname }) =>
      datname.startsWith(TEST_DB_PREFIX),
    );
    for (const { datname } of stale) {
      console.warn(`[integration] dropping stale test DB ${datname}`);
      await dropTestDatabase(admin, datname);
    }

    const dbName = `${TEST_DB_PREFIX}${randomBytes(6).toString('hex')}`;
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);

    const testUrl = withDatabaseName(baseUrl, dbName);
    // Prisma CLI loads .env but never overrides an existing env var, so the
    // explicit DATABASE_URL below is guaranteed to win over the dev URL.
    execSync('npx prisma migrate deploy', {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: testUrl },
      stdio: 'inherit',
    });

    process.env[TEST_DB_URL_ENV] = testUrl;
  } finally {
    await admin.$disconnect();
  }
}
