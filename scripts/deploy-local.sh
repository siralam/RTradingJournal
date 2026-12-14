#!/usr/bin/env bash
#
# Home-server (MacBook Air) local build-and-deploy entrypoint.
#
# Replaces the retired DigitalOcean CI/GHCR/SSH deploy flow (DEPLOY.md §5).
# Builds native images directly from the checked-out repo (arm64 on Apple
# Silicon), verifies the ADR-58 proxy/bind coupling and build-time VITE_*
# bundle bake, recreates updated containers (running Prisma migrations on api
# boot), checks health, and prunes dangling image layers.
#
#   Usage:
#     scripts/deploy-local.sh            # build & deploy current checkout
#     scripts/deploy-local.sh --pull     # git pull --ff-only first, then deploy
#     scripts/deploy-local.sh --no-cache # force clean Docker layer rebuild
set -euo pipefail

DO_PULL=0
NO_CACHE=0

for arg in "$@"; do
  case "$arg" in
    --pull) DO_PULL=1 ;;
    --no-cache) NO_CACHE=1 ;;
    -h|--help)
      sed -n '3,16p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "deploy-local.sh: unknown option '$arg' (expected --pull or --no-cache)" >&2
      exit 1
      ;;
  esac
done

die() { echo "deploy-local.sh: $*" >&2; exit 1; }

# Read a single KEY=VALUE from .env without sourcing the file (matches
# scripts/pg-backup.sh so shell metacharacters in secrets stay inert).
env_get() {
  local key="$1"
  local raw
  raw="$(sed -n "s/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}${key}=//p" .env | tail -n 1 | tr -d '\r')"
  # Strip one pair of matching surrounding single or double quotes.
  case "$raw" in
    \"*\") raw="${raw#\"}"; raw="${raw%\"}" ;;
    \'*\') raw="${raw#\'}"; raw="${raw%\'}" ;;
  esac
  printf '%s' "$raw"
}

cd "$(dirname "$0")/.."

[ -f .env ] || die "no .env in $(pwd) — see DEPLOY.md §3"
docker info >/dev/null 2>&1 || die "Docker daemon is not running — start Docker Desktop first"

# Build-on-box mode requires IMAGE_TAG and IMAGE_VARIANT to be unset so
# compose resolves images to `:local` instead of overwriting a registry tag.
image_tag="$(env_get IMAGE_TAG)"
image_variant="$(env_get IMAGE_VARIANT)"
[ -z "$image_tag" ] || die ".env sets IMAGE_TAG='${image_tag}' — unset IMAGE_TAG and IMAGE_VARIANT for build-on-box deploys"
[ -z "$image_variant" ] || die ".env sets IMAGE_VARIANT='${image_variant}' — unset IMAGE_TAG and IMAGE_VARIANT for build-on-box deploys"

if [ "$DO_PULL" = "1" ]; then
  echo "deploy-local.sh: pulling latest commits (git pull --ff-only)..."
  git pull --ff-only
fi

head_sha="$(git rev-parse --short HEAD)"
if [ -n "$(git status --porcelain)" ]; then
  echo "deploy-local.sh: WARNING — working tree has uncommitted changes; footer stamp will still reflect HEAD (${head_sha})" >&2
fi

# Footer version stamp (UTC YYYYMMDDHHmm of HEAD). Required by vite.config.ts
# inside the Docker build because `.git` is excluded from the build context.
build_stamp="$(TZ=UTC git show -s --format=%cd --date=format-local:%Y%m%d%H%M HEAD)"
case "$build_stamp" in
  [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]) ;;
  *) die "unexpected build stamp '${build_stamp}' (expected 12 digits)" ;;
esac
export VITE_BUILD_STAMP="$build_stamp"

echo "deploy-local.sh: validating compose config (HEAD=${head_sha}, VITE_BUILD_STAMP=${build_stamp})..."
compose_config="$(docker compose config)" \
  || die "docker compose config failed — check .env and COMPOSE_FILE"

# --- ADR-58 coupling guard ---------------------------------------------------
# When TRUST_PROXY is truthy, Fastify honours X-Forwarded-For for per-IP auth
# rate limits. That is safe ONLY while the API port (and in tunnel mode, Caddy)
# is bound to loopback so external clients cannot hit Fastify directly with a
# forged header.
tp_count="$(printf '%s\n' "$compose_config" | grep -c '^[[:space:]]*TRUST_PROXY:' || true)"
[ "$tp_count" = "1" ] \
  || die "expected exactly one TRUST_PROXY entry in compose config, found ${tp_count}"

trust_proxy="$(printf '%s\n' "$compose_config" | sed -n 's/^[[:space:]]*TRUST_PROXY:[[:space:]]*//p' | tr -d '"')"
bind_addrs="$(printf '%s\n' "$compose_config" | sed -n 's/^[[:space:]]*host_ip:[[:space:]]*//p' | tr -d '"')"
bind_count="$(printf '%s' "$bind_addrs" | grep -c . || true)"
[ "$bind_count" -ge 1 ] \
  || die "expected at least one published host_ip in compose config, found ${bind_count}"

case "$trust_proxy" in
  '' | false | 0) ;;
  *)
    while IFS= read -r addr; do
      [ -n "$addr" ] || continue
      case "$addr" in
        127.0.0.1 | ::1 | localhost) ;;
        *)
          echo "deploy-local.sh: refusing to deploy — TRUST_PROXY=${trust_proxy} while a port is published on '${addr}'" >&2
          echo "  Keep API_BIND_ADDR on 127.0.0.1 (the default) and use docker-compose.tunnel.yml." >&2
          echo "  See DECISIONS.md ADR-58 and DEPLOY.md §3." >&2
          exit 1
          ;;
      esac
    done <<EOF
$bind_addrs
EOF
    ;;
esac
# -----------------------------------------------------------------------------

echo "deploy-local.sh: building native images (api, web, admin)..."
if [ "$NO_CACHE" = "1" ]; then
  docker compose build --no-cache
else
  docker compose build
fi

# --- Bundle bake assertion (same safety net the retired deploy.yml ran) ------
# Vite inlines VITE_* at build time. Confirm the built nginx assets actually
# carry VITE_API_BASE, TURNSTILE_SITE_KEY, GOOGLE_CLIENT_ID (when set), and
# VITE_BUILD_STAMP (web only) before restarting containers.
echo "deploy-local.sh: verifying build-time VITE_* values in built bundles..."
vite_api_base="$(env_get VITE_API_BASE)"
turnstile_site_key="$(env_get TURNSTILE_SITE_KEY)"
google_client_id="$(env_get GOOGLE_CLIENT_ID)"

check_bundle() {
  local svc="$1" name="$2" needle="$3"
  docker compose run --rm --no-deps -e NEEDLE="$needle" --entrypoint sh "$svc" \
    -c 'grep -rqF -- "$NEEDLE" /usr/share/nginx/html/assets' \
    || { echo "deploy-local.sh: ERROR — ${name} not found in built '${svc}' bundle" >&2; return 1; }
}

rc=0
for svc in web admin; do
  check_bundle "$svc" VITE_API_BASE "$vite_api_base" || rc=1
  [ -z "$turnstile_site_key" ] || check_bundle "$svc" VITE_TURNSTILE_SITE_KEY "$turnstile_site_key" || rc=1
  [ -z "$google_client_id" ] || check_bundle "$svc" VITE_GOOGLE_CLIENT_ID "$google_client_id" || rc=1
done
check_bundle web VITE_BUILD_STAMP "$build_stamp" || rc=1
[ "$rc" = "0" ] || die "bundle verification failed — refusing to roll out broken SPA images"
# -----------------------------------------------------------------------------

echo "deploy-local.sh: starting updated stack (prisma migrate deploy runs on api boot)..."
docker compose up -d --remove-orphans

# --- Local health check ------------------------------------------------------
api_port="$(env_get API_PORT)"
api_port="${api_port:-3001}"
caddy_port="$(env_get CADDY_LOCAL_PORT)"
caddy_port="${caddy_port:-8080}"
site_address="$(env_get SITE_ADDRESS)"
# Strip http(s):// prefix to get the Host header Caddy expects in tunnel mode.
site_host="${site_address#http://}"
site_host="${site_host#https://}"
site_host="${site_host%%/*}"

echo "deploy-local.sh: waiting for local api (:${api_port}) and caddy (:${caddy_port}) health..."
healthy=0
for _ in $(seq 1 30); do
  api_ok=0
  web_ok=0
  if curl -fsS -o /dev/null "http://127.0.0.1:${api_port}/"; then
    api_ok=1
  fi
  if [ -n "$site_host" ] && [ "${site_host#:}" = "$site_host" ]; then
    if curl -fsS -o /dev/null -H "Host: ${site_host}" "http://127.0.0.1:${caddy_port}/"; then
      web_ok=1
    fi
  else
    if curl -fsS -o /dev/null "http://127.0.0.1:${caddy_port}/" 2>/dev/null \
       || curl -fsS -o /dev/null "http://127.0.0.1/"; then
      web_ok=1
    fi
  fi
  if [ "$api_ok" = "1" ] && [ "$web_ok" = "1" ]; then
    healthy=1
    break
  fi
  sleep 3
done

if [ "$healthy" != "1" ]; then
  echo "deploy-local.sh: ERROR — stack did not become healthy within 90s" >&2
  docker compose ps >&2
  exit 1
fi

# Reclaim untagged layers from previous `:local` builds so disk stays bounded.
docker image prune -f >/dev/null 2>&1 || true

echo "deploy-local.sh: OK — deployed HEAD=${head_sha} (stamp ${build_stamp})"
docker compose ps
