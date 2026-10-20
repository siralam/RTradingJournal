#!/usr/bin/env bash
# Migration-checksum drift guard (companion to verify:partial-indexes).
#
# Prisma records a SHA-256 of every applied migration file in
# `_prisma_migrations`. If a file is edited AFTER being applied (e.g. hand-
# cleaning generated SQL and forgetting the local DB already ran the draft),
# `prisma migrate dev` declares the history untrustworthy and its ONLY offer
# is a DESTRUCTIVE schema reset — unacceptable on a dev DB holding real data.
#
# This script compares each committed migration file against the recorded
# checksum(s) and:
#   default   → reports drift and exits 1 (fix instructions included)
#   --write   → resyncs the recorded checksums to the current files.
#
# ONLY run --write after proving the DB schema still matches a fresh replay
# of the committed files, e.g.:
#   1. create a scratch DB, apply every prisma/migrations/*/migration.sql
#      in order via `psql -X -v ON_ERROR_STOP=1`
#   2. `npx prisma migrate diff --from-url <scratch> --to-url <real> --script`
#      → must print "-- This is an empty migration."
# (First verified + performed 2026-07-03; the rule is in the CLAUDE.md "Never edit a migration file after it has been applied" reminder.)
#
# Assumes the local docker Postgres (container `postgres`, db
# `r_trading_journal`) — same convention as `npm run verify:partial-indexes`.
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${1:-}"
PSQL=(docker exec postgres psql -X -U postgres -d r_trading_journal -t -A -v ON_ERROR_STOP=1)

sha() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d' ' -f1
  else
    sha256sum "$1" | cut -d' ' -f1
  fi
}

fail=0
for dir in prisma/migrations/[0-9]*/; do
  name="$(basename "$dir")"
  file="${dir}migration.sql"
  [ -f "$file" ] || continue
  hash="$(sha "$file")"
  # Rolled-back rows are compared too — prisma flags those as "modified" as
  # well, so they are kept in sync alongside the applied row.
  mismatches="$("${PSQL[@]}" -c "SELECT count(*) FROM _prisma_migrations WHERE migration_name='${name}' AND checksum <> '${hash}'")"
  if [ "$mismatches" != "0" ]; then
    if [ "$MODE" = "--write" ]; then
      "${PSQL[@]}" -c "UPDATE _prisma_migrations SET checksum='${hash}' WHERE migration_name='${name}'" >/dev/null
      echo "resynced: ${name} (${mismatches} row(s))"
    else
      echo "DRIFT: ${name} — file sha256 ${hash} differs from ${mismatches} recorded row(s)"
      fail=1
    fi
  fi
done

if [ "$fail" = "1" ]; then
  cat >&2 <<'EOF'

Migration checksum drift detected. `prisma migrate dev` will demand a
DESTRUCTIVE reset until this is fixed. Do NOT accept the reset.

  1. BACK UP the DB first (pg_dump -Fc).
  2. Prove the DB still matches a fresh replay of the committed files
     (see the header of this script for the exact procedure).
  3. Re-run with:  npm run verify:migration-checksums -- --write
EOF
  exit 1
fi
echo "migration checksums OK"
