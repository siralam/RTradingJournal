-- ============================================================================
-- Partial-index guard  (DECISIONS.md ADR-16)
-- ============================================================================
-- Postgres PARTIAL indexes (CREATE [UNIQUE] INDEX ... WHERE ...) cannot be
-- expressed in the Prisma schema, so they are created in raw migration SQL and
-- are INVISIBLE to Prisma. On the next `prisma migrate dev`, Prisma diffs the
-- schema against the shadow DB, sees these indexes as "extra", and generates a
-- DROP for each — and a later `migrate deploy` would silently drop them in
-- production (the single-WIP guard, the closed-position sort indexes, the
-- one-active-OTP / one-active-import uniqueness, …).
--
-- This guard removes that "remember to re-add it" failure mode. It runs in the
-- integration-smoke CI (parent repo) against the freshly-migrated stack, and is
-- BIDIRECTIONAL:
--   * every REGISTERED index below must exist as a partial index  → catches a
--     drift-drop (the index Prisma removed),
--   * every partial index in the DB must be REGISTERED below       → forces a
--     newly-added partial index to be registered here, so the list can never
--     silently fall out of date.
--
-- Run locally:  npm run verify:partial-indexes      (backend repo)
-- Adding a partial index? Add its name to `expected` below in the same change.
--
-- psql must run this with `-v ON_ERROR_STOP=1` so a RAISE EXCEPTION exits non-zero.
-- ============================================================================

DO $$
DECLARE
  -- Every partial index created in raw migration SQL. KEEP IN SYNC with the
  -- migrations (the reverse check below fails the build if you forget).
  expected text[] := ARRAY[
    'idx_position_open_by_entry',
    'idx_position_closed_by_last_txn',
    'idx_position_closed_by_realised_pnl',
    'idx_position_closed_by_entry_date',
    'EmailVerificationCode_one_active_per_email',
    'idx_stock_asset_pending_name',
    'import_sessions_one_active_per_user'
  ];
  -- Partial indexes actually present in the public schema. `indpred IS NOT NULL`
  -- is the authoritative "this index has a WHERE predicate" flag (no string
  -- matching); TimescaleDB chunk indexes live in _timescaledb_internal and are
  -- excluded by the public-schema filter.
  actual       text[];
  missing      text[];
  unregistered text[];
BEGIN
  SELECT COALESCE(array_agg(c.relname ORDER BY c.relname), ARRAY[]::text[])
    INTO actual
  FROM pg_index i
  JOIN pg_class c     ON c.oid = i.indexrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND i.indpred IS NOT NULL;

  SELECT array_agg(e ORDER BY e) INTO missing
  FROM unnest(expected) AS e
  WHERE e <> ALL (actual);

  SELECT array_agg(a ORDER BY a) INTO unregistered
  FROM unnest(actual) AS a
  WHERE a <> ALL (expected);

  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Partial-index guard FAILED — expected partial index(es) MISSING: %', missing
      USING HINT =
        'These are created in raw migration SQL and are invisible to the Prisma '
        'schema, so a `prisma migrate dev` likely generated a DROP for them. '
        'Re-add each in a migration (CREATE [UNIQUE] INDEX ... WHERE ...). '
        'See DECISIONS.md ADR-16.';
  END IF;

  IF unregistered IS NOT NULL THEN
    RAISE EXCEPTION 'Partial-index guard list is STALE — unregistered partial index(es): %', unregistered
      USING HINT =
        'A partial index was added without registering it. Add its name to the '
        '`expected` array in prisma/partial-index-guard.sql so it is guarded '
        'against drift-drop too.';
  END IF;

  RAISE NOTICE 'Partial-index guard OK — all % registered partial indexes present.',
    array_length(expected, 1);
END $$;
