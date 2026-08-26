#!/usr/bin/env bash
#
# One-off maintenance: consolidate already-created TimescaleDB chunks after the
# chunk interval was widened from the 7-day default to 1 year (DECISIONS.md
# ADR-64, migration 20260827000000_hypertable_chunk_interval_1_year).
#
#   Usage: scripts/rechunk-hypertables.sh [--dry-run]
#
# ORDERING — READ THIS FIRST
# --------------------------
# The pinned `max_locks_per_transaction` from docker-compose.yml MUST already
# be in effect before this runs. This script is the single most lock-hungry
# operation in the system: pg_dump alone takes ACCESS SHARE on every chunk
# relation in a single transaction (roughly one lock per chunk), and each
# per-table transaction then adds a full scan plus TRUNCATE's ACCESS EXCLUSIVE
# over that table's chunks, at heap + one-per-index each. On a host still
# running the pre-fix setting it would fail with the very SQLSTATE 53200 it
# exists to prevent — after having written the dump and stopped the api. The
# preflight refuses to start unless the lock table can actually cover the
# current chunk count, with headroom.
#
# WHY THIS EXISTS
# ---------------
# set_chunk_time_interval() only governs chunks created FROM THAT POINT ON. The
# migration therefore stops the problem growing but leaves the existing 7-day
# chunks in place, and those are what exhaust the lock table: chunks are locked
# at PLAN time (chunk + one per index), so an unprunable scan of a 1391-chunk
# hypertable needs 4173 locks regardless of rows read.
#
# HOW IT WORKS
# ------------
# TimescaleDB has no "re-chunk in place". Chunk boundaries are chosen at INSERT
# time from the interval in force, so the data has to make a round trip. Per
# table, inside ONE transaction:
#
#   1. copy the table into a TEMP table
#   2. TRUNCATE the hypertable — on a hypertable this DROPS its chunks
#   3. (re-)assert the 1-year interval
#   4. INSERT the rows back, which recreates chunks at the new interval
#   5. verify both the row count AND an order-independent content hash
#      round-tripped, and RAISE (aborting the transaction) if either did not
#
# This keeps the table definition, primary key, indexes, ACLs and constraints
# exactly as they were — only the physical chunk layout changes. Step 3 repeats
# what the migration already did so the script is correct STANDALONE, i.e. on a
# database where the migration has not yet been applied.
#
# Verified to have nothing else to lose: these four hypertables carry no
# compression, retention or reorder policies, no continuous aggregates and no
# user triggers. Re-check with the `preflight` output if that ever changes.
#
# Doing this as a Prisma migration was rejected: migrations run at api-container
# start, and a slow, memory-hungry data rewrite there turns any failure into a
# service that will not boot.
#
# SAFETY — AND ITS LIMITS
# -----------------------
# * Stops the api container, THEN dumps, so the artifact matches the state the
#   rollback would return to (a dump taken while the api still writes would
#   silently omit those last writes).
# * Refuses to continue unless the dump is a valid custom-format archive. This
#   is a LOCAL rollback artifact — it is not, and does not touch, the off-site
#   backups in scripts/pg-backup.sh.
# * Each table is its own transaction with in-transaction asserts, so a failure
#   rolls that table back whole. Tables are independent, so aborting partway
#   leaves earlier tables rechunked and later ones untouched — both valid.
# * LIMIT, be honest about this: transaction rollback is NOT the only failure
#   mode. This is the most relcache-heavy work the database will ever do, and
#   the postgres container is memory-capped (512M in production) with no swap.
#   A cgroup OOM kill of the backend is not a clean rollback — postgres
#   restarts the whole instance into crash recovery. Committed data stays safe
#   (WAL redo), but the api must not be started against a recovering database,
#   so the exit trap waits for postgres to answer before restarting it.
set -euo pipefail

# Unencrypted full-database dumps (password hashes, emails, identity links)
# land on disk below. Same posture as scripts/pg-backup.sh.
umask 077

DRY_RUN=0
usage() {
  sed -n '3,7p' "$0" | sed 's/^# \{0,1\}//'
  echo
  echo "  --dry-run   run preflight and print chunk counts; change nothing"
  echo "  --help      this message"
}
# Unknown arguments are FATAL, never ignored: the non-dry path truncates four
# tables, so a typo'd flag must not silently select it.
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --help | -h)
      usage
      exit 0
      ;;
    *)
      echo "rechunk: unknown argument '$1'" >&2
      usage >&2
      exit 2
      ;;
  esac
  shift
done

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_DIR" # docker compose resolves the project + .env from here

ENV_FILE="$REPO_DIR/.env"

die() {
  echo "rechunk: $*" >&2
  exit 1
}
say() { echo "rechunk: $*"; }

# Mirrors the parser in scripts/pg-backup.sh deliberately (never `source` the
# .env — compose-style values may contain spaces). Kept as its own copy rather
# than a shared lib: eight stable lines, and a shared bash include would couple
# two independent operational scripts for no benefit.
env_get() {
  { grep -E "^$1=" "$ENV_FILE" 2> /dev/null || true; } \
    | tail -n1 | cut -d= -f2- | tr -d '\r' \
    | sed -E "s/^\"(.*)\"\$/\\1/; s/^'(.*)'\$/\\1/"
}

[ -f "$ENV_FILE" ] || die "no .env at $ENV_FILE — run this from the deployed stack"

PG_USER="$(env_get POSTGRES_USER)"
PG_USER="${PG_USER:-postgres}"
PG_DB="$(env_get POSTGRES_DB)"
PG_DB="${PG_DB:-r_trading_journal}"

TABLES="stock_price_history crypto_price_history fx_rate_history nav_snapshot"

# --- mutual exclusion with the nightly backup ---
# Deliberately the SAME lock file as scripts/pg-backup.sh, because the two
# contend for the same scarce resource rather than merely for themselves: both
# take database-wide locks over every chunk, and the preflight below sizes the
# lock table for ONE such consumer with a 20% margin. An overlap also puts
# pg_dump's ACCESS SHARE on every chunk directly in the way of this script's
# ACCESS EXCLUSIVE TRUNCATE, which would burn the 30s lock_timeout and abort a
# table. Unlike pg-backup.sh, a skipped run here must NOT exit 0 — this is an
# attended, one-off operation, and silently doing nothing would read as success.
# flock is util-linux: present on the Droplet (where both scripts run and where
# the cron actually exists), absent on macOS. Fail with a clear message rather
# than a bare redirect error, and never silently continue unlocked — running
# unlocked is the exact hazard this block exists to prevent.
LOCK_FILE="${RECHUNK_LOCK_FILE:-/var/lock/rtj-pg-backup.lock}"
command -v flock > /dev/null 2>&1 \
  || die "flock not found — this script is meant to run on the Linux droplet, beside scripts/pg-backup.sh"
mkdir -p "$(dirname "$LOCK_FILE")" 2> /dev/null || true
exec 9> "$LOCK_FILE" || die "cannot open lock file $LOCK_FILE"
if ! flock -n 9; then
  die "scripts/pg-backup.sh is running (or its lock is held) — wait for it to finish and re-run"
fi

# `docker compose exec` rather than a hardcoded container name, matching
# scripts/pg-backup.sh and DEPLOY.md.
psql_q() {
  docker compose exec -T postgres psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 "$@"
}

# ------------------------------------------------------------- preflight ----
say "preflight ..."

docker compose ps postgres > /dev/null 2>&1 || die "compose project not found in $REPO_DIR"

say "chunk counts BEFORE:"
psql_q -c "SELECT hypertable_name, count(*) AS chunks
             FROM timescaledb_information.chunks GROUP BY 1 ORDER BY 2 DESC;"

# Lock-table capacity vs what this run will actually demand.
#
# The binding consumer is pg_dump, which locks every dumpable relation in ONE
# transaction, so the WHOLE-DATABASE chunk count (not the per-table count) is
# what matters. Its true demand is about one lock per chunk plus the ordinary
# tables (pg_dump takes ACCESS SHARE per relation and does not lock indexes
# separately) — call it ~chunks + tables. The `* 3` below is therefore
# deliberately CONSERVATIVE, not a claim about pg_dump: it matches the
# heap + two-indexes cost that the per-table scan and TRUNCATE genuinely do
# incur, and erring high only ever makes this refuse when it might have
# squeaked through. Refusing early is the safe direction; discovering the
# shortfall after the api is stopped and a dump is written is not.
say "lock capacity check:"
lock_check="$(psql_q -tAc "
  SELECT
    current_setting('max_locks_per_transaction')::int
      * (current_setting('max_connections')::int
         + current_setting('max_prepared_transactions')::int) AS slots,
    (SELECT count(*) * 3 FROM timescaledb_information.chunks) AS needed;")"
IFS='|' read -r slots needed <<< "$(echo "$lock_check" | tr -d ' ' | head -n1)"
# Never let a silent/malformed result skip the gate: an unparsed check is a
# FAILED check, not a passed one. Test each field SEPARATELY — concatenating
# them first would destroy the per-field emptiness information, so a one-column
# result ("123" with no delimiter) would leave `needed` empty, `$(( ))` would
# read that empty string as 0, and the comparison below would pass. Same
# "emptiness is not absence" trap as .agent/rules/frontend_conventions.md,
# transposed into shell.
for _field in "${slots:-}" "${needed:-}"; do
  case "$_field" in
    '' | *[!0-9]*) die "lock capacity check produced no usable result ('$lock_check') — refusing to continue" ;;
  esac
done
say "  lock slots=$slots  needed(conservative, all chunks x3)=$needed"
if [ "$slots" -lt "$((needed * 12 / 10))" ]; then
  echo "rechunk: REFUSING — lock table too small for the current chunk count." >&2
  echo "rechunk: apply the pinned max_locks_per_transaction from docker-compose.yml" >&2
  echo "rechunk: and restart postgres FIRST (DEPLOY.md 7b), then re-run." >&2
  exit 1
fi

# Anything that would silently be lost by the TRUNCATE round trip.
say "policy/aggregate check (all must be 0):"
psql_q -c "
  SELECT
    (SELECT count(*) FROM timescaledb_information.continuous_aggregates) AS cont_aggs,
    (SELECT count(*) FROM timescaledb_information.jobs WHERE job_id >= 1000) AS ts_jobs,
    (SELECT count(*) FROM timescaledb_information.hypertables
      WHERE compression_enabled) AS compressed;"

# Room for the host-side dump. NOTE this measures the filesystem holding the
# repo, which is also where the dump is written; the transaction's TEMP table
# lands in the postgres named volume instead. On the Droplet both are the same
# single root filesystem, so one check covers both — on a host where Docker
# storage is a separate device it would not.
db_bytes="$(psql_q -tAc "SELECT pg_database_size('$PG_DB');" | tr -d '[:space:]')"
avail_bytes="$(($(df -Pk "$REPO_DIR" | awk 'NR==2 {print $4}') * 1024))"
say "db size=$((db_bytes / 1024 / 1024))MB  free disk=$((avail_bytes / 1024 / 1024))MB"
[ "$avail_bytes" -gt "$((db_bytes * 3))" ] \
  || die "want >3x the database size free (dump + temp copy + slack) — aborting"

if [ "$DRY_RUN" = "1" ]; then
  say "--dry-run: preflight only, nothing changed."
  exit 0
fi

# ------------------------------------------------- stop api, then back up ----
api_running=0
if [ -n "$(docker compose ps -q api 2> /dev/null)" ]; then
  api_running=1
fi

restore_api() {
  [ "$api_running" = "1" ] || return 0
  # Postgres may be in crash recovery (see the OOM note in SAFETY). Starting
  # the api against a recovering database produces a boot-time failure that
  # looks like an application bug, so wait for it to answer first.
  #
  # This trap is the LAST thing that runs, so whatever it prints is where the
  # operator's terminal ends. It must therefore never fail quietly: a timed-out
  # wait and a failed start are both shouted, because the visible consequence
  # is the site staying down.
  say "waiting for postgres to accept connections ..."
  pg_ready=0
  for _ in $(seq 1 60); do
    if docker compose exec -T postgres pg_isready -U "$PG_USER" > /dev/null 2>&1; then
      pg_ready=1
      break
    fi
    sleep 2
  done
  if [ "$pg_ready" != "1" ]; then
    echo "rechunk: WARNING — postgres did not accept connections within 120s." >&2
    echo "rechunk: it may still be in crash recovery. Starting the api anyway," >&2
    echo "rechunk: but CHECK IT: docker compose logs postgres api" >&2
  fi
  say "restarting api ..."
  if ! docker compose start api; then
    echo "rechunk: ERROR — 'docker compose start api' FAILED. THE SITE IS DOWN." >&2
    echo "rechunk: start it by hand: docker compose start api" >&2
    return 1
  fi
}
trap restore_api EXIT

if [ "$api_running" = "1" ]; then
  say "stopping api (TRUNCATE needs ACCESS EXCLUSIVE) ..."
  docker compose stop api > /dev/null
fi

BACKUP_DIR="${BACKUP_DIR:-/root/rechunk-backups}"
mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP="$BACKUP_DIR/pre-rechunk-$STAMP.dump"

say "dumping to $BACKUP ..."
docker compose exec -T postgres pg_dump -U "$PG_USER" -Fc "$PG_DB" > "$BACKUP"

[ -s "$BACKUP" ] || die "backup is empty — aborting"
size=$(wc -c < "$BACKUP")
[ "$size" -gt 100000 ] || die "backup is only $size bytes — implausible, aborting"
# Custom-format dumps start with the literal magic "PGDMP".
head -c 5 "$BACKUP" | grep -q PGDMP || die "backup lacks PGDMP magic — aborting"
say "backup OK ($size bytes)"

# --------------------------------------------------------------- rechunk ----
for t in $TABLES; do
  say "rechunking $t ..."
  # $t comes from the hardcoded TABLES list above, never user input, so
  # interpolating it is safe. format('%I') would not work: TRUNCATE/INSERT need
  # the identifier at parse time, and set_chunk_time_interval takes a regclass.
  psql_q << SQL
BEGIN;

-- Fail fast instead of queueing behind a straggler connection. TRUNCATE takes
-- ACCESS EXCLUSIVE, which otherwise also blocks every reader arriving behind
-- it, turning one stuck session into a database-wide stall. Transaction-scoped.
SET LOCAL lock_timeout = '30s';

-- Establish the expected values from the REAL table BEFORE anything copies or
-- truncates it. Comparing the result against _rechunk_src alone would be
-- self-referential: if the copy silently produced zero rows, TRUNCATE +
-- INSERT 0 + "0 = 0" would commit and report success. This row is the
-- independent fact the final assert is checked against.
CREATE TEMP TABLE _rechunk_expected ON COMMIT DROP AS
  SELECT count(*) AS n, coalesce(sum(hashtext(t::text)::bigint), 0) AS h
    FROM "$t" t;

CREATE TEMP TABLE _rechunk_src ON COMMIT DROP AS SELECT * FROM "$t";

TRUNCATE "$t";

SELECT set_chunk_time_interval('$t', INTERVAL '1 year');

-- Column order matches by construction: _rechunk_src was created from
-- SELECT * on this same table moments ago, in this same transaction.
INSERT INTO "$t" SELECT * FROM _rechunk_src;

DO \$\$
DECLARE
  exp_n bigint; dst_n bigint;
  exp_h numeric; dst_h numeric;
BEGIN
  -- Row count catches loss; the summed per-row hash catches content or column
  -- corruption. sum() of hashtext is order-independent, which matters because
  -- the re-INSERT does not preserve physical ordering. Both are compared
  -- against _rechunk_expected, captured from the real table before the copy.
  SELECT n, h INTO exp_n, exp_h FROM _rechunk_expected;
  SELECT count(*), coalesce(sum(hashtext(t::text)::bigint), 0)
    INTO dst_n, dst_h FROM "$t" t;
  IF exp_n <> dst_n THEN
    RAISE EXCEPTION 'row count mismatch on $t: % before, % after', exp_n, dst_n;
  END IF;
  IF exp_h <> dst_h THEN
    RAISE EXCEPTION 'content hash mismatch on $t: % before, % after', exp_h, dst_h;
  END IF;
  RAISE NOTICE '$t: % rows round-tripped, hash %', exp_n, exp_h;
END
\$\$;

COMMIT;
SQL
  # Chunk layout changed underneath the planner's statistics.
  psql_q -c "ANALYZE \"$t\";"
done

say "chunk counts AFTER:"
psql_q -c "SELECT hypertable_name, count(*) AS chunks
             FROM timescaledb_information.chunks GROUP BY 1 ORDER BY 2 DESC;"

say "done. Local rollback dump kept at $BACKUP"
cat << EOF

Rollback, if ever needed: follow the RESTORE procedure in DEPLOY.md 4b using
$BACKUP. That procedure restores onto a FRESH pgdata volume with the api still
down, bracketed by timescaledb_pre_restore() / timescaledb_post_restore().

Do NOT improvise a "pg_restore --clean" into the running database instead. On a
TimescaleDB database that path emits DROPs for extension-owned and chunk-level
objects while the extension is in restoring mode, and it is not the procedure
this project has rehearsed.

Note that a rollback should rarely be needed: this script verifies the row
count AND a content hash inside the same transaction that does the work, so a
mismatch aborts rather than commits.
EOF
