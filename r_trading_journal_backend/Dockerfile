# --- build stage: install all deps, generate Prisma client, compile ---
FROM node:22-slim AS builder

# Prisma needs OpenSSL present to pick the correct query-engine binary.
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY prisma ./prisma
RUN npx prisma generate

COPY . .
RUN npm run build

# --- runtime stage ---
FROM node:22-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
WORKDIR /app

# Install production-only deps (no Nest CLI / jest / eslint / tsc). The
# `prisma` CLI used by the entrypoint for `migrate deploy` is a runtime
# dependency in package.json, so it survives --omit=dev. The generated
# client is rebuilt here because `prisma generate` writes into
# node_modules, which we did not copy from the builder.
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev \
    && npx prisma generate \
    && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY docker-entrypoint.sh ./
RUN chmod +x docker-entrypoint.sh

EXPOSE 3001

# Liveness probe hits the public, unauthenticated root route (works in
# production where Swagger /api is disabled). node:slim has no curl, so
# use Node's global fetch.
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
  CMD node -e "fetch('http://localhost:3001/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["./docker-entrypoint.sh"]
