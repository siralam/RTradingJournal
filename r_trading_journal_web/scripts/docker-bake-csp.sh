#!/bin/sh
# Bakes the API origin into the Content-Security-Policy of the nginx
# config (the __CONNECT_SRC_API__ placeholder in nginx.conf). Shared by
# Dockerfile and Dockerfile.admin so the substitution + guards have a
# single source of truth. Runs inside the nginx runtime stage (busybox
# sh) with VITE_API_BASE provided as a build arg.
#
# The origin is baked at image build from the SAME build arg as the JS
# bundle, so the two can never disagree; a runtime-envsubst approach
# could drift (compose up with a changed .env would repoint the CSP but
# not the stale baked bundle).
set -eu

CONF=/etc/nginx/conf.d/default.conf

# Operator-supplied; trim whitespace and a trailing slash so a sloppy
# .env value cannot embed a malformed token into the policy.
api_origin=$(printf '%s' "${VITE_API_BASE:?VITE_API_BASE build arg must be set}" | tr -d '[:space:]')
api_origin="${api_origin%/}"
test -n "$api_origin"

sed -i "s|__CONNECT_SRC_API__|${api_origin}|g" "$CONF"

# Positive guard: the origin must now appear in the emitted policy —
# catches an accidentally renamed/removed placeholder in nginx.conf.
grep -qF "$api_origin" "$CONF"
# Negative guard: no placeholder may survive.
! grep -q "__CONNECT_SRC_API__" "$CONF"

nginx -t
