-- ============================================================================
-- Hypertable chunk-interval guard  (DEPLOY.md §7b)
-- ============================================================================
-- `chunk_time_interval` is a TimescaleDB property of a hypertable. Like the
-- partial indexes guarded next door (ADR-16), it cannot be expressed in
-- `schema.prisma` and is therefore INVISIBLE to Prisma — which makes it the
-- same class of silent-drift hazard, with two concrete regression paths:
--
--   * a NEW hypertable added by a future migration whose `create_hypertable()`
--     call omits the interval silently inherits TimescaleDB's 7-day DEFAULT —
--     the exact mistake that caused the 2026-08 production outage;
--   * an ADR-53-style migration SQUASH regenerates the baseline and silently
--     drops the `set_chunk_time_interval()` statements, because a `migrate
--     diff` equivalence proof between two databases cannot see this property
--     at all.
--
-- Why a 7-day default is not merely wasteful: TimescaleDB takes locks per
-- chunk at PLAN time (the chunk plus one per index), independent of rows read.
-- With price history reaching back to 1999 that default produced 1391 chunks
-- per table = 4173 locks for ONE unpruned scan, against a production lock
-- table of `max_locks_per_transaction * max_connections` = 3200. Every
-- dashboard request failed with `out of shared memory` (SQLSTATE 53200). The
-- lock table is a hard ceiling, so crossing it is an outage, not a slowdown.
--
-- This guard asserts a FLOOR rather than an exact value: 90 days is well below
-- the 1-year value in use and well above the 7-day default, so it separates an
-- interval somebody CHOSE from one INHERITED by omission, without pinning a
-- number that a deliberate future retune would have to fight.
--
-- Be precise about what that does and does not prove. This is a PROVENANCE
-- check, not a quantitative one: chunk count is time-span / interval, so the
-- interval alone bounds nothing (1-day chunks under a 60-day retention policy
-- would be healthy and fail here; 100-day chunks over a 300-year span would be
-- pathological and pass). The second block below therefore checks the quantity
-- directly, so "guard green" does not have to be taken on trust.
--
-- Run locally:  npm run verify:chunk-intervals      (backend repo)
-- Adding a hypertable? Pass chunk_time_interval to create_hypertable(), or add
-- a set_chunk_time_interval() call in the same migration.
--
-- psql must run this with `-v ON_ERROR_STOP=1` so a RAISE EXCEPTION exits non-zero.
-- ============================================================================

DO $$
DECLARE
  -- Anything at or below this is treated as "nobody chose an interval".
  floor_interval CONSTANT interval := INTERVAL '90 days';
  offenders text;
  shapeless text;
  n_checked int;
BEGIN
  SELECT count(*) INTO n_checked FROM timescaledb_information.dimensions;

  IF n_checked = 0 THEN
    RAISE EXCEPTION
      'Chunk-interval guard: no hypertable dimensions found. Either the '
      'TimescaleDB hypertables were never created, or this ran against the '
      'wrong database.';
  END IF;

  -- Two distinct conditions, reported separately so the message names the
  -- actual cause. `time_interval` is NULL for a SPACE (hash) dimension or an
  -- integer-partitioned time dimension — neither is "interval too small", and
  -- conflating them would send someone hunting the wrong problem. All four
  -- hypertables here partition on timestamptz today, so a NULL means the
  -- partitioning shape changed and this guard needs revisiting.
  SELECT string_agg(format('%s.%s', hypertable_name, column_name),
                    ', ' ORDER BY hypertable_name)
    INTO shapeless
    FROM timescaledb_information.dimensions
   WHERE time_interval IS NULL;

  IF shapeless IS NOT NULL THEN
    RAISE EXCEPTION
      'Chunk-interval guard: dimension(s) with no time_interval: %. That means '
      'a space (hash) dimension or an integer-partitioned time column, which '
      'this guard was not written for — it assumes every dimension is a '
      'timestamptz time dimension. Revisit it rather than suppressing this.',
      shapeless;
  END IF;

  SELECT string_agg(format('%s (%s)', hypertable_name, time_interval::text),
                    ', ' ORDER BY hypertable_name)
    INTO offenders
    FROM timescaledb_information.dimensions
   WHERE time_interval <= floor_interval;

  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION
      'Chunk-interval guard FAILED — hypertable(s) at or below the % floor: %. '
      'A hypertable created without chunk_time_interval inherits the 7-day '
      'default, which caused the 2026-08 outage. Pass chunk_time_interval to '
      'create_hypertable(), or call set_chunk_time_interval() in the same '
      'migration.',
      floor_interval, offenders;
  END IF;

  RAISE NOTICE 'Chunk-interval guard OK — all % hypertable dimension(s) above the % floor.',
    n_checked, floor_interval;
END
$$;

-- ============================================================================
-- Chunk-COUNT guard
-- ============================================================================
-- The block above checks the interval SETTING. That is the right check for the
-- two drift paths it names, but it cannot see the condition that actually took
-- production down: a database that already holds thousands of chunks created
-- under an older, smaller interval. After the chunk-interval migration, production
-- reported a perfectly healthy 1-year interval while still carrying 3767
-- chunks — setting fixed, outage not.
--
-- `set_chunk_time_interval` only governs FUTURE chunks, so that state is normal
-- and expected until `scripts/rechunk-hypertables.sh` has been run.
--
-- Be honest about this block's reach. In CI it is structurally unable to fire:
-- the integration stack is a freshly-migrated, EMPTY database, so there are no
-- chunks to count. Its real use is operational — an operator (or an agent)
-- running this file against a live database, which DEPLOY.md §7b now gives as
-- the explicit command instead of an "eyeball the counts" instruction. So the
-- block above is a schema-drift guard with a CI home; this one is a health
-- check with a documented manual trigger. They share a file because they share
-- a subject and a failure story, not because they share a runner.
--
-- The ceiling is per-hypertable and deliberately loose. It is a smoke alarm for
-- an order-of-magnitude problem (tens = healthy, thousands = the outage), not a
-- tuning assertion: a legitimately long-lived table at 1-year chunks would need
-- 500 years of history to trip it.
-- ============================================================================

DO $$
DECLARE
  max_chunks CONSTANT int := 500;
  offenders text;
BEGIN
  SELECT string_agg(format('%s (%s chunks)', hypertable_name, n),
                    ', ' ORDER BY n DESC)
    INTO offenders
    FROM (
      SELECT hypertable_name, count(*) AS n
        FROM timescaledb_information.chunks
       GROUP BY hypertable_name
      HAVING count(*) > max_chunks
    ) x;

  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION
      'Chunk-COUNT guard FAILED — hypertable(s) above % chunks: %. The interval '
      'setting only governs NEW chunks, so a database migrated from a smaller '
      'interval keeps its old ones. Run scripts/rechunk-hypertables.sh '
      '(DEPLOY.md 7b) to consolidate them. Chunks are locked at plan time, so a '
      'count this high can exhaust the server lock table (DEPLOY.md §7b).',
      max_chunks, offenders;
  END IF;

  RAISE NOTICE 'Chunk-count guard OK — no hypertable above % chunks.', max_chunks;
END
$$;
