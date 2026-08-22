#!/usr/bin/env bash
#
# Automated Postgres backup for the Droplet compose stack (DEPLOY.md §7, ADR-60).
#
# What one run does:
#   1. `pg_dump -Fc` the app database out of the `postgres` container
#      (custom format — the same artifact the §4b go-live restore procedure
#      and HISTORICAL_DATA_SEED.md are written against).
#   2. Encrypt it client-side with GPG symmetric AES-256 (passphrase from
#      BACKUP_GPG_PASSPHRASE in .env — keep a copy of that passphrase
#      OFF-Droplet; losing it makes every backup unreadable).
#   3. Sanity-check the artifact decrypts back to a custom-format dump
#      header (PGDMP magic — catches a wrong passphrase / not-a-dump
#      artifact; it is NOT a full restore test, see DEPLOY.md §7 drill).
#   4. Upload to an S3-compatible bucket (Cloudflare R2 by default)
#      under <prefix>/daily/; also server-side-copy to <prefix>/weekly/
#      when the newest weekly artifact is >6 days old (i.e. roughly one
#      per week) and to <prefix>/monthly/ on the first run of each
#      calendar month — threshold-based, so a run missed on the "right"
#      day self-heals on the next run instead of leaving a permanent hole.
#   5. Prune remote tiers to the newest KEEP_DAILY / KEEP_WEEKLY /
#      KEEP_MONTHLY artifacts (count-based, so a cron gap never causes a
#      time-based prune to eat the only recent backups), and local copies
#      to the newest KEEP_LOCAL.
#   6. Ping the optional healthchecks.io URL (/start on begin, bare on
#      success, /fail on any error) so a silently-dead cron gets noticed.
#
# "S3" here means the S3 wire PROTOCOL, not Amazon. The protocol is a
# de-facto standard implemented by Cloudflare R2, DigitalOcean Spaces,
# Backblaze B2, MinIO and Amazon S3 alike; the `aws` CLI is used purely as a
# well-tested client for it and every request goes to BACKUP_S3_ENDPOINT.
# Nothing here is provider-specific — switching provider is three .env
# values (endpoint, access key, secret key) plus BACKUP_S3_REGION.
#
# All configuration comes from the compose stack's .env in the repo root
# (see .env.example § "Automated Postgres backups"). The file is parsed
# key-by-key — NOT sourced — because compose-style .env values may contain
# spaces and must never be executed as shell.
#
# Intended runner: the Droplet's host cron, e.g. (see DEPLOY.md §7):
#   17 3 * * * /root/r_trading_journal/scripts/pg-backup.sh >> /var/log/rtj-backup.log 2>&1
# The script takes its own non-blocking lock, so overlapping runs are safe.
#
# Host dependencies: docker (with the compose plugin), aws (v1 or v2 — only
# `s3 cp/ls/rm` + --endpoint-url are used), gpg, curl. Targets the Ubuntu
# Droplet (bash ≥ 4); not meant to run on macOS dev machines.
#
# Restore: DEPLOY.md §7 (gpg -d, then the §4b TimescaleDB
# pre/post-restore bracketing — a plain pg_restore of a hypertable dump is
# WRONG without it).

set -euo pipefail
umask 077

# cron runs with a minimal PATH (/usr/bin:/bin); aws CLI v2's standard
# install lands in /usr/local/bin
PATH="/usr/local/bin:$PATH"

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$REPO_DIR/.env"
NAME_RE='^rtj-[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{6}Z\.dump\.gpg$'

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
die() {
  log "ERROR: $*"
  exit 1
}

# --- alerting (never let a ping failure fail a backup that succeeded) ---
HC_URL="" # populated from .env below; "" = alerting disabled
hc_ping() { # $1: "" | "/start" | "/fail"; $2: optional message body
  [ -n "$HC_URL" ] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null --data-raw "${2:-}" "$HC_URL${1:-}" \
    || log "WARN: healthcheck ping ${1:-/success} failed (backup itself unaffected)"
}

# EXIT (not ERR) so set -e failures, die() exits, and config errors all ping
# /fail (registered before config parsing on purpose — a broken .env should
# alert too, as soon as HC_URL has been read)
on_exit() {
  local code=$?
  if [ "$code" -ne 0 ]; then
    log "FAILED (exit $code)"
    hc_ping "/fail" "pg-backup.sh failed (exit $code) on $(hostname)"
  fi
}
trap on_exit EXIT

# --- read config (never `source` the .env — values may contain spaces) ---
env_get() {
  # last assignment wins and surrounding quotes are stripped, like docker
  # compose (interpolation is NOT supported — keep .env values literal);
  # strip a possible CR. An absent key yields "" (grep's exit 1 must not
  # trip set -e/pipefail — optional keys are expected to be missing).
  { grep -E "^$1=" "$ENV_FILE" 2> /dev/null || true; } \
    | tail -n1 | cut -d= -f2- | tr -d '\r' \
    | sed -E "s/^\"(.*)\"\$/\\1/; s/^'(.*)'\$/\\1/"
}

[ -f "$ENV_FILE" ] || die "no .env at $ENV_FILE"

PG_USER="$(env_get POSTGRES_USER)"
PG_USER="${PG_USER:-postgres}"
PG_DB="$(env_get POSTGRES_DB)"
PG_DB="${PG_DB:-r_trading_journal}"

S3_ENDPOINT="$(env_get BACKUP_S3_ENDPOINT)"
S3_BUCKET="$(env_get BACKUP_S3_BUCKET)"
S3_PREFIX="$(env_get BACKUP_S3_PREFIX)"
S3_PREFIX="${S3_PREFIX:-pg-backups}"
S3_REGION="$(env_get BACKUP_S3_REGION)"
S3_REGION="${S3_REGION:-auto}"
GPG_PASSPHRASE="$(env_get BACKUP_GPG_PASSPHRASE)"
HC_URL="$(env_get BACKUP_HEALTHCHECK_URL)"
LOCAL_DIR="$(env_get BACKUP_LOCAL_DIR)"
LOCAL_DIR="${LOCAL_DIR:-/var/backups/r_trading_journal}"

KEEP_DAILY="$(env_get BACKUP_KEEP_DAILY)"
KEEP_DAILY="${KEEP_DAILY:-7}"
KEEP_WEEKLY="$(env_get BACKUP_KEEP_WEEKLY)"
KEEP_WEEKLY="${KEEP_WEEKLY:-4}"
KEEP_MONTHLY="$(env_get BACKUP_KEEP_MONTHLY)"
KEEP_MONTHLY="${KEEP_MONTHLY:-12}"
KEEP_LOCAL="$(env_get BACKUP_KEEP_LOCAL)"
KEEP_LOCAL="${KEEP_LOCAL:-3}"

# a non-integer KEEP value inside bash arithmetic would evaluate to 0 and
# make the prune wipe an entire tier — validate loudly instead
for v in KEEP_DAILY KEEP_WEEKLY KEEP_MONTHLY KEEP_LOCAL; do
  [[ "${!v}" =~ ^[0-9]+$ ]] || die "BACKUP_$v must be a non-negative integer (got '${!v}')"
done

[ -n "$S3_ENDPOINT" ] || die "BACKUP_S3_ENDPOINT is not set in .env"
[ -n "$S3_BUCKET" ] || die "BACKUP_S3_BUCKET is not set in .env"
[ -n "$GPG_PASSPHRASE" ] || die "BACKUP_GPG_PASSPHRASE is not set in .env"
[ -n "$(env_get BACKUP_S3_ACCESS_KEY)" ] || die "BACKUP_S3_ACCESS_KEY is not set in .env"
[ -n "$(env_get BACKUP_S3_SECRET_KEY)" ] || die "BACKUP_S3_SECRET_KEY is not set in .env"

for cmd in docker aws gpg curl flock; do
  command -v "$cmd" > /dev/null || die "missing dependency: $cmd (see DEPLOY.md §7)"
done

# aws CLI reads credentials from the environment — never from argv (argv is
# visible in `ps`). The CLI always requires a region: R2 and Spaces ignore
# its value, but Amazon S3 signs with it and rejects a mismatch against the
# bucket's real region — hence BACKUP_S3_REGION. Default `auto` is R2's
# convention and is accepted by every provider that ignores the field.
export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
AWS_ACCESS_KEY_ID="$(env_get BACKUP_S3_ACCESS_KEY)"
AWS_SECRET_ACCESS_KEY="$(env_get BACKUP_S3_SECRET_KEY)"
export AWS_DEFAULT_REGION="$S3_REGION"

s3() { aws --endpoint-url "$S3_ENDPOINT" s3 "$@"; }

# --- single-instance lock ---
exec 9> "/var/lock/rtj-pg-backup.lock"
if ! flock -n 9; then
  # benign overlap (manual run during cron, or a dump straddling the next
  # tick) — exit 0 so the dead-man /fail is NOT paged while a backup is
  # actively succeeding; a persistently stuck lock still surfaces via the
  # missed success ping on the healthcheck schedule
  log "another backup run is already in progress — skipping this run"
  exit 0
fi

hc_ping "/start"
cd "$REPO_DIR" # docker compose resolves the project + .env from here

mkdir -p "$LOCAL_DIR"

STAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"
FILENAME="rtj-${STAMP}.dump.gpg"
LOCAL_PATH="$LOCAL_DIR/$FILENAME"
S3_BASE="s3://$S3_BUCKET/$S3_PREFIX"

# --- 1+2. dump | encrypt (pipefail makes either side's failure fatal) ---
# Passphrase via process substitution — it must never appear on argv.
log "dumping $PG_DB -> $FILENAME"
docker compose exec -T postgres pg_dump -U "$PG_USER" -Fc "$PG_DB" \
  | gpg --batch --yes --symmetric --cipher-algo AES256 \
    --pinentry-mode loopback \
    --passphrase-file <(printf '%s' "$GPG_PASSPHRASE") \
    -o "$LOCAL_PATH"
[ -s "$LOCAL_PATH" ] || die "dump produced an empty file"

# --- 3. sanity: the artifact decrypts back to a custom-format dump ---
# (guards the classic "backups exist but the passphrase/artifact is bad"
# trap; early pipe close SIGPIPEs gpg, hence the || true)
MAGIC="$(gpg --batch --quiet --decrypt --pinentry-mode loopback \
  --passphrase-file <(printf '%s' "$GPG_PASSPHRASE") \
  "$LOCAL_PATH" 2> /dev/null | head -c 5 || true)"
[ "$MAGIC" = "PGDMP" ] || die "artifact failed the decrypt sanity check (magic '$MAGIC' != 'PGDMP')"

# --- 4. upload + GFS tier copies (server-side, no re-upload) ---
log "uploading to $S3_BASE/daily/$FILENAME"
s3 cp --only-show-errors "$LOCAL_PATH" "$S3_BASE/daily/$FILENAME"
SIZE="$(du -h "$LOCAL_PATH" | cut -f1)" # before pruning may remove it

list_tier() { # artifact filenames in a tier, oldest first
  # `aws s3 ls` exits 1 on an empty prefix; grep exits 1 on no match — both fine
  s3 ls "$S3_BASE/$1/" 2> /dev/null | awk '{print $NF}' | grep -E "$NAME_RE" | sort || true
}

# Promote today's artifact into a tier unless the tier already has one dated
# >= the threshold. Threshold-based (not "is today Sunday/the 1st") so a run
# missed on the calendar boundary self-heals on the next run.
promote() { # $1: tier; $2: threshold date (YYYY-MM-DD)
  local tier="$1" threshold="$2" files latest=""
  mapfile -t files < <(list_tier "$tier")
  if ((${#files[@]} > 0)); then
    latest="${files[-1]}"
    latest="${latest:4:10}" # rtj-YYYY-MM-DD... -> the date part
  fi
  if [ -z "$latest" ] || [[ "$latest" < "$threshold" ]]; then
    log "promoting to $tier/ (newest $tier artifact: ${latest:-none}, threshold: $threshold)"
    s3 cp --only-show-errors "$S3_BASE/daily/$FILENAME" "$S3_BASE/$tier/$FILENAME"
  fi
}
promote weekly "$(date -u -d '6 days ago' +%F)" # ~one per 7 days
promote monthly "$(date -u +%Y-%m-01)"          # first run of each month

# --- 5. retention (count-based; only our own artifacts are ever deleted) ---
prune_remote() {
  local tier="$1" keep="$2" files count
  mapfile -t files < <(list_tier "$tier")
  count="${#files[@]}"
  if ((count > keep)); then
    local f
    for f in "${files[@]:0:count-keep}"; do
      log "pruning $tier/$f (keeping newest $keep)"
      s3 rm --only-show-errors "$S3_BASE/$tier/$f"
    done
  fi
}
prune_remote daily "$KEEP_DAILY"
prune_remote weekly "$KEEP_WEEKLY"
prune_remote monthly "$KEEP_MONTHLY"

prune_local() {
  local files count
  mapfile -t files < <(find "$LOCAL_DIR" -maxdepth 1 -type f -name 'rtj-*.dump.gpg' -printf '%f\n' | sort)
  count="${#files[@]}"
  if ((count > KEEP_LOCAL)); then
    local f
    for f in "${files[@]:0:count-KEEP_LOCAL}"; do
      log "pruning local $f (keeping newest $KEEP_LOCAL)"
      rm -f "$LOCAL_DIR/$f"
    done
  fi
}
prune_local

log "OK: $FILENAME ($SIZE) uploaded; retention daily=$KEEP_DAILY weekly=$KEEP_WEEKLY monthly=$KEEP_MONTHLY local=$KEEP_LOCAL"
hc_ping "" "pg-backup OK: $FILENAME ($SIZE)"
