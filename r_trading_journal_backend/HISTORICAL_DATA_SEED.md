# Historical Data — Production Seeding

How to move the **immutable historical-fact tables** from the dev database into a
fresh production database on first deploy, instead of re-running the backfill
worker in production.

Context and rationale: `../HISTORICAL_DATA_DESIGN.md` §2 decision 8. The worker is
idempotent, so re-running it in prod is always a safe fallback if seeding fails.

## What is seeded (and why it is safe)

These tables contain **no user data** — they are global market facts, identical
for every deployment:

| Table | Contents |
|---|---|
| `stock_price_history` | raw daily closes per ticker |
| `crypto_price_history` | daily USD prices per crypto asset |
| `fx_rate_history` | USD-pivoted daily FX rates |
| `stock_split_history` | splits / reverse splits |
| `dividend_history` | benchmark per-share cash dividends (total-return calc) |
| `backfill_state` | per-key watermark + status |

`backfill_state` is included on purpose: carrying it over tells the production
worker which keys are already `DONE` / `EXHAUSTED`, so it does not re-fetch
history that was just restored. **Do not** dump any other table (users,
positions, transactions, etc.) — production starts with its own user data.

## TimescaleDB caveat (do not skip)

Three of these tables are TimescaleDB **hypertables**
(`stock_price_history`, `crypto_price_history`, `fx_rate_history`). A plain
`pg_restore` into a hypertable is wrong unless you bracket it with TimescaleDB's
restore helpers. The target DB must already have the extension and the schema
(created by `prisma migrate deploy` on the `api` container's first boot — see
`../DEPLOY.md`).

## Procedure

All commands run against the **dev** DB for the dump and the **prod** DB for the
restore. Use `--data-only` (schema already exists from migrations).

### 1. Dump from dev (data-only, fact tables only)

```bash
pg_dump "$DEV_DATABASE_URL" \
  --data-only --no-owner --no-privileges \
  --table=stock_price_history \
  --table=crypto_price_history \
  --table=fx_rate_history \
  --table=stock_split_history \
  --table=dividend_history \
  --table=backfill_state \
  -Fc -f historical_seed.dump
```

### 2. Prepare the prod DB

Confirm migrations have run (extension + empty hypertables exist), then put
TimescaleDB into pre-restore mode:

```bash
psql "$PROD_DATABASE_URL" -c "SELECT timescaledb_pre_restore();"
```

### 3. Restore into prod

```bash
pg_restore --data-only --no-owner --no-privileges \
  -d "$PROD_DATABASE_URL" historical_seed.dump
```

### 4. Finalise TimescaleDB

```bash
psql "$PROD_DATABASE_URL" -c "SELECT timescaledb_post_restore();"
```

### 5. Verify

```bash
psql "$PROD_DATABASE_URL" -c "
  SELECT 'stock'  t, count(*) FROM stock_price_history
  UNION ALL SELECT 'crypto', count(*) FROM crypto_price_history
  UNION ALL SELECT 'fx',     count(*) FROM fx_rate_history
  UNION ALL SELECT 'splits', count(*) FROM stock_split_history
  UNION ALL SELECT 'divs',   count(*) FROM dividend_history
  UNION ALL SELECT 'state',  count(*) FROM backfill_state;"
```

Spot-check a few `backfill_state` rows show `DONE` / `EXHAUSTED` with sane
`earliestFilled` dates, then start the `api` container. The backfill worker will
pick up only genuinely missing keys and continue forward fills normally.

## Notes

- Re-runnable: because every fact write is an idempotent upsert, an accidental
  double restore or a later worker run does not corrupt data.
- If `pg_dump` / `pg_restore` major versions differ between dev and prod, run the
  dump with the **prod** server's `pg_dump` version (or use `-Fp` plain SQL).
- Final table/column names must match the Prisma schema produced in Phase 1;
  update the `--table` list here if they change (same-commit rule).
- The `20260517000000_historical_data_schema` migration runs `CREATE EXTENSION`
  + `create_hypertable()`. On an empty table in TimescaleDB 2.17.2 this is
  transaction-safe, so a clean `prisma migrate deploy` on first `api` boot is
  fine. If that migration ever fails part-way (e.g. extension missing because
  the Postgres image is wrong), the fix is to correct the image and re-run on a
  fresh `pgdata` volume — do not hand-patch a half-applied schema.
