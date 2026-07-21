import {
  TEST_DB_URL_ENV,
  connectAdmin,
  databaseNameOf,
  dropTestDatabase,
  resolveBaseDbUrl,
} from './db-admin';

/** Jest globalTeardown: drop the database globalSetup created. */
export default async function globalTeardown(): Promise<void> {
  const testUrl = process.env[TEST_DB_URL_ENV];
  if (!testUrl) return; // setup failed before creating anything

  const admin = connectAdmin(resolveBaseDbUrl());
  try {
    await dropTestDatabase(admin, databaseNameOf(testUrl));
  } finally {
    await admin.$disconnect();
  }
}
