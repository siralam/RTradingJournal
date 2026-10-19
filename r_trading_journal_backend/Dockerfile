# --- build stage: install all deps, generate Prisma client, compile ---
FROM node:22-slim AS builder

# Prisma needs OpenSSL present to pick the correct query-engine binary.
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

# The shared package (packages/shared) — the one Decimal setting and the
# performance maths, used by this app too. The build context is the REPO ROOT
# so the image can see it; it sits at /packages/shared so the app's
# `file:../packages/shared` link (from /app) resolves exactly as in the repo.
# Only its manifest is needed for the app's `npm ci` (npm just links the
# folder), so the package itself is installed and built AFTER the app's
# dependencies: a change in packages/shared then does not re-run them.
COPY packages/shared/package.json packages/shared/package-lock.json /packages/shared/

WORKDIR /app
COPY r_trading_journal_backend/package.json r_trading_journal_backend/package-lock.json ./
RUN npm ci

COPY r_trading_journal_backend/prisma ./prisma
RUN npx prisma generate

WORKDIR /packages/shared
RUN npm ci
COPY packages/shared/ ./
RUN npm run build
WORKDIR /app

COPY r_trading_journal_backend/ ./
RUN npm run build

# --- runtime stage ---
FROM node:22-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production

# The shared package's manifest, so the app's `npm ci` below can link it.
COPY packages/shared/package.json packages/shared/package-lock.json /packages/shared/

WORKDIR /app

# Install production-only deps (no Nest CLI / jest / eslint / tsc). The
# `prisma` CLI used by the entrypoint for `migrate deploy` is a runtime
# dependency in package.json, so it survives --omit=dev. The generated
# client is rebuilt here because `prisma generate` writes into
# node_modules, which we did not copy from the builder.
COPY r_trading_journal_backend/package.json r_trading_journal_backend/package-lock.json ./
COPY r_trading_journal_backend/prisma ./prisma
RUN npm ci --omit=dev \
    && npx prisma generate \
    && npm cache clean --force

# The shared package at runtime: its built files plus its production
# dependency (decimal.js — the ONE copy the api uses).
WORKDIR /packages/shared
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=builder /packages/shared/dist ./dist
WORKDIR /app

COPY --from=builder /app/dist ./dist
COPY r_trading_journal_backend/docker-entrypoint.sh ./
RUN chmod +x docker-entrypoint.sh

EXPOSE 3001

# Liveness probe hits the public, unauthenticated root route (works in
# production where Swagger /api is disabled). node:slim has no curl, so
# use Node's global fetch.
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
  CMD node -e "fetch('http://localhost:3001/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["./docker-entrypoint.sh"]
