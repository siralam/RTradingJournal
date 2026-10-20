#!/usr/bin/env bash
#
# Droplet-side deploy entrypoint. The GitHub Actions deploy workflow SSHes in
# and runs exactly this one script; there is no other automated deploy path.
#
#   Usage: scripts/deploy.sh <image-tag> [expected-variant]
#
# <image-tag>        the commit SHA that CI built every image from.
# [expected-variant] optional; "prod" is the only value CI builds images for.
#                    When given it must match this droplet's IMAGE_VARIANT —
#                    that is what stops a mis-provisioned host from being
#                    deployed to as if it were something else, since the
#                    workflow knows which droplet it is talking to and the
#                    .env does not.
#
# The tag is persisted to .env rather than only exported, so a later manual
# `docker compose up -d` on the droplet reruns the SAME images instead of
# falling back to :local (which would try to build the images on the droplet
# itself — something it must never do, DEPLOY.md §4).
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
# block, and a droplet must never build them itself — so a silent skip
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

# --- image retention ---------------------------------------------
# `docker image prune -f` alone only removes images that have NO tag. Every
# image here keeps its tag when the next deploy pulls a newer one, so nothing
# was ever reclaimed and the disk grew by one api+web+admin set per deploy —
# the same disk `pgdata` lives on. So: keep the newest KEEP_TAGS deployed
# tags, delete the application images of older ones.
#
# The keep-set comes from a history file THIS SCRIPT writes, never from
# `docker images` timestamps. Docker reports an image's BUILD time, not when
# this host pulled it, so "newest 3 by CreatedAt" would look at a rollback's
# freshly-pulled older image and call it the oldest thing here — deleting what
# was just deployed. Verified locally, not theory.
#
# Deleting a tag is cheap to undo: `deploy.sh <old-sha>` pulls it again from
# GHCR (DEPLOY.md §8 "Rollback" already works that way). So the cost of being
# wrong here is one slower rollback, never a lost artifact.
#
# 3 is a guess. Nobody has measured how far back a real rollback reaches. The
# log below prints what was kept and removed, so the number can be tuned.
#
# Rejected:
#  - `docker image prune -af --filter until=...`: it is age of build again (the
#    same trap), and `-a` would also remove the pinned public images (timescale,
#    redis, caddy) whenever a container happens to be down.
#  - Keeping only the current tag: every rollback would wait for a pull, at the
#    worst moment.
#  - A cron job on the droplet: the deploy is the only event that creates these
#    images, so it is the only thing that needs to clean them up.
KEEP_TAGS=3
HISTORY_FILE=.deployed-tags

prune_old_images() {
  # Repositories to consider = exactly the ghcr.io images this compose file
  # declares, with the tag stripped. Derived, so a service added later is
  # covered without editing this list; nothing outside those repositories
  # (postgres, redis, caddy, anything you pulled by hand) is ever a candidate.
  #
  # `$repos` and `$candidates` below are iterated unquoted on purpose: Docker's
  # grammar allows no whitespace and no glob characters in a repository or tag,
  # so plain word splitting is exact here (same reasoning as the `$app_images`
  # loop above).
  local repos
  repos="$(printf '%s\n' "$app_images" | sed 's|:[^:/]*$||' | sort -u)"

  # Every SHA-shaped tag currently on this host, newest BUILD first. Used only
  # to bootstrap — see the history block below.
  #
  # The sort is lexical over Docker's `CreatedAt` string
  # ("2026-09-19 23:01:46 +0800 HKT"), which orders correctly as long as the
  # host's UTC offset does not change between builds — true for the droplet
  # (UTC) and for anything else in practice. Even when it is not, the cost is
  # only that the bootstrap pads with a different old tag: padding can never
  # evict a tag the history names, so the rollback target is safe either way.
  # That bounded blast radius is why this does not do a per-image
  # `docker inspect` to get an RFC3339 timestamp.
  local present
  present="$(
    {
      for repo in $repos; do
        docker images --format '{{.CreatedAt}}\t{{.Tag}}' "$repo" 2> /dev/null || true
      done
    } | sort -r | cut -f2 | sed -E "s/-${variant}\$//" |
      grep -E '^[0-9a-f]{7,40}$' | awk 'NF && !seen[$0]++' || true
  )"

  # The `grep -E` below re-validates every line on READ, not only on write.
  # These entries are interpolated into a regex further down, so a line with a
  # regex metacharacter in it would make the keep-test fail and DELETE an image
  # the keep-set names — the dangerous direction. Nothing can write such a line
  # today (`$TAG` is charset-checked at the top of this script and the file has
  # no other author), which is exactly why the check belongs next to the use.
  #
  # Newest first, no duplicates: this tag, then the previous history minus any
  # earlier entry for the same tag (a redeploy of the same SHA must not consume
  # two of the three slots), then — only to fill slots the history cannot —
  # whatever else is already on the box.
  #
  # That last source is the bootstrap. `.deployed-tags` does not exist before
  # the first deploy that carries this code, and it is gitignored, so a
  # re-cloned or rebuilt droplet starts empty again. Without the bootstrap the
  # very first run would keep ONE tag and delete the previous deploy's images —
  # the natural rollback target for the change being shipped in that same run.
  # Build order is a poor ordering in general (a rollback pulls an old build),
  # which is why it is used ONLY to pad, never to evict: a tag that the history
  # already names can never be pushed out by it.
  local history
  history="$(
    {
      printf '%s\n' "$TAG"
      # `|| true`: a missing history file is the normal case on a first run,
      # not an error. Without it this pipeline reports failure under
      # `pipefail`, which is harmless only while the function is called in an
      # `||` context — a dependency the next editor should not inherit.
      { [ -f "$HISTORY_FILE" ] && cat "$HISTORY_FILE"; } || true
      printf '%s\n' "$present"
      # Note there is no `2> /dev/null` here: a `cat` that fails for a real
      # reason (permissions, I/O) should say so on the deploy log rather than
      # look like an empty history.
    } | grep -E '^[A-Za-z0-9._-]+$' | awk 'NF && !seen[$0]++' | head -n "$KEEP_TAGS" || true
  )"

  # Sanity check before anything is deleted, and before the history file is
  # rewritten: the tag `docker compose up -d` just resolved must be in the
  # keep-set. It is, by construction (first line above), so this can only fire
  # if that construction is ever changed and gets it wrong — which is exactly
  # when a silent deletion would hurt most. Note the honest limit: this reads
  # `.env`, not the containers, so it cannot catch a host whose running
  # containers disagree with `.env`. The real protection for that case is
  # Docker's own refusal to remove an in-use image, below.
  local running
  running="$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}IMAGE_TAG=//p' .env | tail -n 1 | tr -d '"'"'"'[:space:]')"
  if ! printf '%s\n' "$history" | grep -qx "$running"; then
    echo "deploy.sh: image retention SKIPPED — .env names IMAGE_TAG='${running}', which is not in the keep-set" >&2
    return 0
  fi

  # Only now persist it: a run that skips above must not also rewrite the
  # history it declined to act on.
  printf '%s\n' "$history" > "$HISTORY_FILE"

  local candidates keep_re removed=0 failed=0
  # A tag is kept when its commit part is in the history. Web/admin tags carry
  # the `-${IMAGE_VARIANT}` suffix and api's does not, so match on the prefix.
  keep_re="$(printf '%s\n' "$history" | paste -sd'|' -)"

  for repo in $repos; do
    candidates="$(docker images --format '{{.Repository}}:{{.Tag}}' "$repo" 2> /dev/null || true)"
    for ref in $candidates; do
      local tag="${ref##*:}"
      # Only ever touch a tag that is WHOLLY a deployed commit SHA, optionally
      # plus this droplet's variant suffix. `local`, `latest` and anything
      # hand-tagged are left alone: a `:local` image was built on the box and
      # exists in NO registry, so deleting one cannot be undone by a pull.
      # deploy.sh only runs in registry mode, but the matcher must not depend
      # on that staying true.
      printf '%s' "$tag" | grep -Eq "^[0-9a-f]{7,40}(-${variant})?$" || continue
      if printf '%s' "$tag" | grep -Eq "^(${keep_re})(-|$)"; then
        continue
      fi
      # `docker image rm` refuses to remove an image any container still
      # references, even a stopped one — the second safety layer under the
      # keep-set, and the only one that looks at runtime state. That refusal is
      # expected and stays quiet; ANY OTHER failure is reported, so that
      # "removed 0" can be told apart from "every removal failed".
      local err
      if err="$(docker image rm "$ref" 2>&1 > /dev/null)"; then
        # Note: when an image carries more than one tag this only drops the
        # reference and reclaims no space, so treat the count as "references
        # removed", not as megabytes freed.
        echo "deploy.sh: removed old image $ref"
        removed=$((removed + 1))
      # The daemon words this refusal at least two ways ("container … is using
      # its referenced image", "image is being used by running container"), but
      # both are tagged `conflict:` — match that, not the prose.
      elif ! printf '%s' "$err" | grep -q 'conflict:'; then
        echo "deploy.sh: WARNING — could not remove ${ref}: ${err:-(no error output)}" >&2
        failed=$((failed + 1))
      fi
    done
  done

  # Now reclaim the untagged layers the removals left behind — and the ones a
  # re-pushed (mutable) tag leaves, which tag-based retention cannot see.
  #
  # Scope note, because it differs from the loop above: this one is DAEMON-WIDE.
  # It removes every dangling image on the host, not only ones from the
  # repositories this function considers. On a single-purpose droplet that is
  # what you want; it is called out because the loop above is deliberately
  # narrow and the two are easy to read as having the same reach.
  docker image prune -f > /dev/null 2>&1 || true
  # "keep-set" counts TAGS this deploy decided to protect, which is not the
  # same as images still on disk (a protected tag may have none left).
  echo "deploy.sh: image retention — keep-set $(printf '%s' "$history" | grep -c .) tag(s), removed ${removed} image reference(s), ${failed} unexpected failure(s)"
}

# The app is already up at this point, so housekeeping must never turn a
# successful deploy into a failed one. `set -e` is suspended for this call
# only; the function logs what it did either way.
prune_old_images || echo "deploy.sh: WARNING — image retention failed (deploy itself is fine)" >&2

echo "deploy.sh: deployed IMAGE_TAG=${TAG} (variant ${variant})"

exit 0
}
