# --- build stage ---
FROM node:22-slim AS builder

WORKDIR /app

# VITE_API_BASE is baked into the bundle at build time, so it must be
# the public URL the browser will hit (not an internal compose name).
ARG VITE_API_BASE
ENV VITE_API_BASE=$VITE_API_BASE

# Both public-by-design identifiers, also baked in at build time. Empty →
# the bundle degrades like local dev without them: no-op Turnstile widget
# (which a prod backend with TURNSTILE_SECRET set REJECTS — email
# onboarding breaks) and a hidden Google sign-in button.
ARG VITE_TURNSTILE_SITE_KEY
ENV VITE_TURNSTILE_SITE_KEY=$VITE_TURNSTILE_SITE_KEY
ARG VITE_GOOGLE_CLIENT_ID
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID

COPY package.json package-lock.json ./
RUN npm ci

# Build identity for the footer (user app only — the admin console shows no
# version, so its image is deliberately left out of this). REQUIRED: the build
# fails without it rather than shipping a bundle that cannot say which commit
# it is (`vite.config.ts` cannot read git here — `.git` is not in the build
# context — so the value has to arrive as an arg).
#
# Placed AFTER `npm ci`: it changes on EVERY commit, so declaring it above
# would invalidate the cached dependency layer on every single build. The args
# above are stable per environment, which is why they can live before it.
ARG VITE_BUILD_STAMP
ENV VITE_BUILD_STAMP=$VITE_BUILD_STAMP

COPY . .
RUN npm run build

# --- runtime stage: static files served by nginx ---
FROM nginx:1.27-alpine AS runtime

COPY nginx.conf /etc/nginx/conf.d/default.conf

# The CSP's connect-src must allow the (cross-origin) API; the shared
# script bakes the origin from the build arg and verifies the result
# (rationale + guards documented in the script itself).
ARG VITE_API_BASE
COPY scripts/docker-bake-csp.sh /tmp/docker-bake-csp.sh
RUN sh /tmp/docker-bake-csp.sh && rm /tmp/docker-bake-csp.sh

# vite.config.ts sets build.outDir to "build"
COPY --from=builder /app/build /usr/share/nginx/html

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
