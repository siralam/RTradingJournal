#!/usr/bin/env bash
#
# Droplet-side deploy entrypoint. The GitHub Actions deploy workflow SSHes in
# and runs exactly this one script; there is no other automated deploy path.
#
#   Usage: scripts/deploy.sh <image-tag> [expected-variant]
#
# <image-tag>        the parent-repo commit SHA that CI built every image from.
# [expected-variant] optional; "prod" is the only value CI builds images for.
#                    When given it must match this droplet's IMAGE_VARIANT —
#                    that is what stops a mis-provisioned host from being
#                    deployed to as if it were something else, since the
#                    workflow knows which droplet it is talking to and the
#                    .env does not.
#
# The tag is persisted to .env rather than only exported, so a later manual
# `docker compose up -d` on the droplet reruns the SAME images instead of
# falling back to :local (which, with no submodules present, would try to
# build from empty directories).
#
# IMAGE_VARIANT is NOT written here — it is a property of the droplet, set
# once when its .env is written. The api image is environment-independent and
# carries no variant suffix.
set -euo pipefail

# Everything runs inside this brace group so bash parses the WHOLE file before
# executing any of it. `git pull` below can rewrite this very file — any
# deploy that changes deploy.sh does — and bash otherwise reads a script
# incrementally by byte offset: after the rewrite it resumes at a stale offset
# in the new file and simply STOPS, exiting 0 with the deploy half done. CI
# would report success having deployed nothing. Verified behaviour, not
# theory; the closing brace is at the end of the file.
{

TAG="${1:?usage: deploy.sh <image-tag> [expected-variant]}"
EXPECTED_VARIANT="${2:-}"

die() { echo "deploy.sh: $*" >&2; exit 1; }

# The tag is substituted into .env and then interpolated by compose, so keep
# it to characters that are safe in both. A commit SHA always qualifies;
# anything else is a caller mistake worth failing loudly on.
#
# A `case` test, NOT `grep -Eq '^[A-Za-z0-9._-]+$'`: grep is line-oriented, so
# `^`/`$` anchor to line boundaries and `-q` succeeds if ANY line matches — a
# multi-line argument whose first line is clean would pass, and $TAG then
# reaches sed and .env. CI is the only caller today and it validates first, but
# a whole-string test costs nothing and does not depend on that staying true.
case "$TAG" in
  '' | *[!A-Za-z0-9._-]*) die "refusing tag '$TAG' — expected one or more of [A-Za-z0-9._-]" ;;
esac

cd "$(dirname "$0")/.."

[ -f .env ] || die "no .env in $(pwd) — see DEPLOY.md §3"

# Without IMAGE_VARIANT the web/admin image names resolve to <tag>-local,
# which does not exist in the registry. `docker compose pull` would fail on
# its own, but its message names a missing image rather than the real cause.
#
# `prod` is the ONLY accepted value: deploy.yml's build-spa matrix builds a
# `-prod` suffix and nothing else, so any other variant names a tag that was
# never pushed. Rejecting it here fails with the real cause instead of a
# registry 404 halfway through a deploy. Adding an environment means adding its
# matrix row in deploy.yml AND its arm here.
variant="$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}IMAGE_VARIANT=//p' .env | tail -n 1 | tr -d '"'"'"'[:space:]')"
case "$variant" in
  prod) ;;
  *) die ".env must set IMAGE_VARIANT=prod (found: '${variant}') — CI builds no other variant" ;;
esac

if [ -n "$EXPECTED_VARIANT" ] && [ "$EXPECTED_VARIANT" != "$variant" ]; then
  die "host mismatch — caller expected IMAGE_VARIANT=$EXPECTED_VARIANT but this droplet's .env says $variant"
fi

# Compose file, Caddyfile and this script itself come from git; only the
# application images come from the registry. --ff-only so a droplet carrying
# local edits stops instead of silently merging.
# NOTE: this brings the compose file, Caddyfile and this script to main's
# CURRENT head, which is not necessarily the commit whose images are being
# deployed. They coincide in the normal one-push-at-a-time case, but a
# rollback to an older SHA gets that SHA's IMAGES with main's LATEST config
# (DEPLOY.md §8 Rollback says so). The deployed head is echoed below so the
# CI log always shows which config was actually applied.
git pull --ff-only
head_sha="$(git rev-parse HEAD)"
case "$head_sha" in
  "$TAG"*) ;;
  *) echo "deploy.sh: note — repo is at ${head_sha}, deploying images tagged ${TAG}" ;;
esac

# Everything below runs against the tag being deployed. Exporting it (rather
# than writing .env now) means compose resolves the new images while .env
# still describes what is actually running — so a failure anywhere below
# leaves the droplet's persisted state consistent with its containers.
export IMAGE_TAG="$TAG"

# --- ADR-58 coupling, enforced rather than merely documented ---------------
# TRUST_PROXY=true makes Fastify read the client IP from X-Forwarded-For,
# which is only safe while the api container's published port cannot be
# reached without transiting Caddy. Those are two independent .env values that
# nothing else cross-checks, and the unsafe pairing has no symptom: the app
# works, the per-IP auth throttle is simply bypassable.
#
# The values are read back from `docker compose config` rather than parsed out
# of .env, because compose's interpolation is not a plain KEY=value grep: it
# honours `export ` prefixes, strips quotes, and lets the process environment
# override the file. Hand-parsing .env got this wrong in the fail-OPEN
# direction. Asking the tool that will actually interpret the file cannot
# drift from what the containers receive.
#
# Caveat worth naming: this gate is on the deploy path, not on container
# start, so a hand-run `docker compose up -d` still bypasses it. Accepted —
# deploy.sh is the only path CI uses and the only one DEPLOY.md §5 documents.
compose_config="$(docker compose config)" \
  || die "docker compose config failed — .env or the compose file is invalid"

# Both halves must FAIL CLOSED. An empty trust_proxy is the permissive
# branch, so "could not read the value" must never be allowed to look like
# "not set": if compose ever changes how it renders these (say, the list form
# `- TRUST_PROXY=true`), the counts below stop matching and the deploy stops,
# instead of the guard quietly disabling itself.
tp_count="$(printf '%s\n' "$compose_config" | grep -c '^[[:space:]]*TRUST_PROXY:' || true)"
[ "$tp_count" = "1" ] \
  || die "expected exactly one TRUST_PROXY entry in the compose config, found ${tp_count} — the ADR-58 guard can no longer read the trust setting"

trust_proxy="$(printf '%s\n' "$compose_config" | sed -n 's/^[[:space:]]*TRUST_PROXY:[[:space:]]*//p' | tr -d '"')"
bind_addrs="$(printf '%s\n' "$compose_config" | sed -n 's/^[[:space:]]*host_ip:[[:space:]]*//p' | tr -d '"')"

# Exactly one service publishes with an explicit host_ip (api). If that stops
# being true this check has become ambiguous, and it must be revisited rather
# than left silently guessing which address belongs to the API.
bind_count="$(printf '%s' "$bind_addrs" | grep -c . || true)"
[ "$bind_count" = "1" ] \
  || die "expected exactly one published host_ip in the compose config, found ${bind_count} — the ADR-58 guard can no longer identify the API's bind address"

case "$trust_proxy" in
  '' | false | 0) ;; # not trusting the header — any bind address is safe
  *)
    case "$bind_addrs" in
      127.0.0.1 | ::1 | localhost) ;; # loopback only: Caddy is the sole way in
      *)
        echo "deploy.sh: refusing to deploy — TRUST_PROXY=$trust_proxy while the" >&2
        echo "  API port is published on $bind_addrs, i.e. reachable without" >&2
        echo "  transiting Caddy. A client could hit Fastify directly with a" >&2
        echo "  forged X-Forwarded-For and bypass the per-IP auth rate limits." >&2
        echo "  Remove the API_BIND_ADDR line (DEPLOY.md §6 step 2), or unset" >&2
        echo "  TRUST_PROXY. See DECISIONS.md ADR-58." >&2
        exit 1
        ;;
    esac
    ;;
esac
# --------------------------------------------------------------------------

# Every service, not a hardcoded `api web admin`: the verification loop below
# derives its list from the resolved config, so a hardcoded pull list could go
# out of step with it — a newly added ghcr.io service would be verified but
# never pulled, and the deploy would die here on the droplet AFTER the
# `git pull --ff-only` above had already applied the new compose file. The
# other services (postgres, redis, caddy) are pinned public tags, so pulling
# them is a no-op after the first deploy.
docker compose pull

# Confirm the pull actually landed every application image. Compose has varied
# across v2 releases in whether it pulls services that also declare a `build:`
# block, and a droplet has no submodules to fall back on — so a silent skip
# would surface later as an obscure build error, or as `up -d` quietly
# starting a leftover image. The names come from the resolved config, so this
# cannot drift from the image: lines.
#
# (A `while read` over a pipeline would run in a subshell where `exit` only
# leaves the subshell, so collect first and loop in this shell. Image names
# never contain whitespace, so plain word splitting is safe.)
app_images="$(printf '%s\n' "$compose_config" | sed -n 's|^[[:space:]]*image:[[:space:]]*\(ghcr\.io/.*\)$|\1|p')"
[ -n "$app_images" ] || die "no ghcr.io images in the resolved compose config"
for img in $app_images; do
  docker image inspect "$img" >/dev/null 2>&1 \
    || die "$img was not pulled and is not present locally"
done

# Persist the tag now that the images are provably on this host. `up -d`
# below can still fail (a migration error, a port conflict), which would
# leave .env naming images the containers are not yet on — deliberate, so a
# retry redeploys the same tag rather than reverting to the previous one.
# What this ordering guarantees is narrower and more useful: .env never names
# an image the droplet does not have.
if grep -Eq '^[[:space:]]*(export[[:space:]]+)?IMAGE_TAG=' .env; then
  sed -i -E "s|^([[:space:]]*(export[[:space:]]+)?)IMAGE_TAG=.*|\\1IMAGE_TAG=${TAG}|" .env
else
  # A file whose last line lacks a newline would otherwise get the new
  # assignment concatenated onto it, corrupting both values.
  [ -z "$(tail -c 1 .env)" ] || printf '\n' >> .env
  printf 'IMAGE_TAG=%s\n' "$TAG" >> .env
fi

# The api container runs `prisma migrate deploy` on start (see the backend's
# docker-entrypoint.sh), so migrations apply here.
docker compose up -d --remove-orphans

# Reclaim the layers of the images this deploy replaced. Only dangling images
# are removed, so a rollback to a still-tagged SHA stays a fast pull.
docker image prune -f

echo "deploy.sh: deployed IMAGE_TAG=${TAG} (variant ${variant})"

exit 0
}
