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
-- integration-smoke CI (integration.yml) against the freshly-migrated stack, and is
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
-- The second DO block below guards raw-SQL CHECK constraints the same way
-- (see the CHECK-constraint block below). Their drift vector is different: Prisma's differ IGNORES check
-- constraints (verified — `prisma migrate dev` will NOT generate a DROP), but
-- that same invisibility means a migration squash (DECISIONS.md ADR-53) would omit one
-- silently — a `migrate diff` equivalence proof between two databases cannot
-- see check constraints at all. This guard is the only automated net for that.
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
    'import_sessions_one_active_per_user',
    'idx_stock_price_provisional',
    'broker_sync_runs_one_running_per_connection'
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

-- ============================================================================
-- CHECK-constraint guard
-- ============================================================================
--
-- Why `User_email_lowercase_check` exists: User.email IS lowercase, enforced at
-- three layers (DTO @Transform on ingress, service normalize-on-write/lookup,
-- and this DB CHECK). See migration 20260705120000_lowercase_user_email.
-- Rejected: citext / a unique index on LOWER(email) (allows mixed-case storage
-- and makes every reader normalize); converting at login (leaves login broken
-- until each account is touched); a manual go-live SQL step.
-- Accepted residual: the app folds case with JS toLowerCase(), the CHECK with
-- Postgres LOWER(). A rare character that folds differently (Turkish dotted-I)
-- could pass @IsEmail() but fail the CHECK, giving a loud 500 on signup. Real
-- email local parts are ASCII, and the failure is loud, never silent.

DO $$
DECLARE
  -- Every CHECK constraint created in raw migration SQL. KEEP IN SYNC with the
  -- migrations (the reverse check below fails the build if you forget).
  expected text[] := ARRAY[
    'User_email_lowercase_check',
    'roadmap_items_blank_is_null_check'
  ];
  -- CHECK constraints actually present on public-schema tables. contype 'c'
  -- is real CHECK constraints only (NOT NULL is not contype 'c'); TimescaleDB
  -- chunk constraints live in _timescaledb_internal and are excluded by the
  -- public-schema filter.
  actual       text[];
  missing      text[];
  unregistered text[];
BEGIN
  SELECT COALESCE(array_agg(c.conname ORDER BY c.conname), ARRAY[]::text[])
    INTO actual
  FROM pg_constraint c
  JOIN pg_namespace n ON n.oid = c.connamespace
  WHERE n.nspname = 'public'
    AND c.contype = 'c';

  SELECT array_agg(e ORDER BY e) INTO missing
  FROM unnest(expected) AS e
  WHERE e <> ALL (actual);

  SELECT array_agg(a ORDER BY a) INTO unregistered
  FROM unnest(actual) AS a
  WHERE a <> ALL (expected);

  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'CHECK-constraint guard FAILED — expected constraint(s) MISSING: %', missing
      USING HINT =
        'These are created in raw migration SQL and are invisible to both the '
        'Prisma schema AND `prisma migrate diff` — a migration squash rebuilt '
        'without them proves "equivalent" while silently dropping them. '
        'Re-add each in a migration (ALTER TABLE ... ADD CONSTRAINT ... CHECK). '
        'See the comment above this block.';
  END IF;

  IF unregistered IS NOT NULL THEN
    RAISE EXCEPTION 'CHECK-constraint guard list is STALE — unregistered constraint(s): %', unregistered
      USING HINT =
        'A CHECK constraint was added without registering it. Add its name to '
        'the `expected` array in prisma/partial-index-guard.sql so it is '
        'guarded against a silent squash-drop too.';
  END IF;

  RAISE NOTICE 'CHECK-constraint guard OK — all % registered check constraints present.',
    array_length(expected, 1);
END $$;
