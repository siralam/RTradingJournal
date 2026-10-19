import { readFileSync } from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import '../../src/prisma/prisma-decimal';

/**
 * Shared plumbing for the integration test-DB harness (globalSetup /
 * globalTeardown / per-suite helpers).
 *
 * Isolation contract: integration tests NEVER run against an existing
 * database. The harness creates a throwaway `rtj_itest_<random>` database on
 * the target Postgres server, runs `prisma migrate deploy` against it, and
 * drops it afterwards. The dev database (`r_trading_journal` — the owner's
 * REAL data) is only ever used as a source of connection credentials, never
 * connected to by any test.
 */

/** Every harness-created database name starts with this. Nothing else may. */
export const TEST_DB_PREFIX = 'rtj_itest_';

/** Env var the globalSetup exports the created test-DB URL through. */
export const TEST_DB_URL_ENV = 'INTEGRATION_TEST_DATABASE_URL';

export const BACKEND_ROOT = path.resolve(__dirname, '..', '..');

/**
 * Resolve the base Postgres URL whose *server* hosts the throwaway test DB.
 * Precedence:
 *   1. `INTEGRATION_DB_URL` (CI sets this to the service container)
 *   2. `DATABASE_URL` from the process env
 *   3. `DATABASE_URL` from the backend `.env` (local dev convenience — the
 *      same server that runs the dev DB hosts the throwaway DB; only
 *      `rtj_itest_*` databases are ever created/dropped on it)
 */
export function resolveBaseDbUrl(): string {
  const fromEnv =
    process.env.INTEGRATION_DB_URL ?? process.env.DATABASE_URL ?? null;
  const url = fromEnv ?? readDatabaseUrlFromDotEnv();
  if (!url) {
    throw new Error(
      'Integration harness: no Postgres URL found. Set INTEGRATION_DB_URL ' +
        '(or DATABASE_URL), or provide DATABASE_URL in the backend .env.',
    );
  }
  return url;
}

function readDatabaseUrlFromDotEnv(): string | null {
  let content: string;
  try {
    content = readFileSync(path.join(BACKEND_ROOT, '.env'), 'utf8');
  } catch {
    return null;
  }
  // Minimal KEY=VALUE parse — we only need DATABASE_URL, so a dotenv
  // dependency is not worth it. Quotes are stripped if present.
  for (const line of content.split('\n')) {
    const match = /^\s*DATABASE_URL\s*=\s*(.*)$/.exec(line);
    if (match) {
      return match[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return null;
}

/** Swap the database (path) of a Postgres URL, keeping credentials/params. */
export function withDatabaseName(baseUrl: string, dbName: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${dbName}`;
  return url.toString();
}

/** Database name (path segment) of a Postgres URL. */
export function databaseNameOf(urlString: string): string {
  return new URL(urlString).pathname.replace(/^\//, '');
}

/**
 * Client connected to the server's maintenance `postgres` database, for
 * CREATE/DROP DATABASE statements. Callers must `$disconnect()`.
 */
export function connectAdmin(baseUrl: string): PrismaClient {
  return new PrismaClient({
    datasources: { db: { url: withDatabaseName(baseUrl, 'postgres') } },
  });
}

/**
 * Drop a harness-created database. Refuses anything outside the
 * `rtj_itest_*` namespace — this is the hard guard that keeps the harness
 * physically unable to touch a real database.
 */
export async function dropTestDatabase(
  admin: PrismaClient,
  dbName: string,
): Promise<void> {
  if (!dbName.startsWith(TEST_DB_PREFIX)) {
    throw new Error(
      `Refusing to drop "${dbName}" — not a ${TEST_DB_PREFIX}* database.`,
    );
  }
  // FORCE (pg13+) terminates lingering connections from a crashed run.
  await admin.$executeRawUnsafe(
    `DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`,
  );
}
