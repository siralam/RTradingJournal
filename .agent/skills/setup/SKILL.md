---
name: setup
description: Guided, mostly autonomous setup for R Trading Journal (local development/personal use or Docker Compose self-hosting).
---

# Setup R Trading Journal

Guide the user through setting up and running **R Trading Journal** from a fresh clone. Automate every safe step (checking tools, starting Postgres/Redis, generating random secrets, installing dependencies, building `@rtj/shared`, running Prisma migrations, starting servers, and verifying health). Only pause to ask the user when a real choice or external API key is needed.

## Safety Rules (Always Follow)

1. **Never overwrite an existing `.env` file** without asking the user first.
2. **Never reset, drop, or wipe an existing Postgres database or Docker volume** (`prisma migrate reset`, `docker volume rm`, etc.).
3. **Never commit `.env` files** to git.
4. **Always use the TimescaleDB Postgres 17 image** (`timescale/timescaledb:2.17.2-pg17`), never plain `postgres` — migrations create TimescaleDB hypertables.

---

## Step 1: Choose Setup Mode

Ask the user which mode they want (if they have not already told you):

1. **Local run on this computer (Recommended for trying it out or single-user local use)**
   - Runs PostgreSQL (TimescaleDB) + Redis in Docker, and runs the backend (`http://localhost:3001`) and web app (`http://localhost:3000`) locally with Node.js.
   - Works out of the box with **zero external API keys**.
2. **Self-hosted Docker Compose (Home server or VPS)**
   - Builds and runs the full containerized stack (`postgres`, `redis`, `api`, `web`, `caddy`, optional `cloudflared` tunnel) using `docker-compose.yml` and `scripts/deploy-local.sh`.

---

## Step 2: Check Prerequisites (Autonomous)

Verify required tools before changing anything:

- Always required:
  - `git`
  - `docker` and `docker compose` (verify the Docker daemon is running with `docker info`)
- Additionally required for **Mode 1 (Local run)**:
  - `node` (v22+ recommended; v20+ minimum) and `npm`

If any prerequisite is missing or Docker Desktop is stopped, tell the user the exact command or action to fix it, then continue once ready.

---

## Mode 1: Local Run on This Computer

### 1.1 Start PostgreSQL (TimescaleDB) & Redis

Check whether ports `5432` and `6379` are already serving Postgres/Redis (or containers named `rtj-dev-postgres` / `rtj-dev-redis` already exist).

- If containers do not exist yet, start them with persistent named volumes:

```bash
docker run -d \
  --name rtj-dev-postgres \
  --restart unless-stopped \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=r_trading_journal \
  -p 127.0.0.1:5432:5432 \
  -v rtj_dev_pgdata:/var/lib/postgresql/data \
  timescale/timescaledb:2.17.2-pg17

docker run -d \
  --name rtj-dev-redis \
  --restart unless-stopped \
  -p 127.0.0.1:6379:6379 \
  -v rtj_dev_redisdata:/data \
  redis:7-alpine
```

- Wait until both respond cleanly:
  - `docker exec rtj-dev-postgres pg_isready -U postgres`
  - `docker exec rtj-dev-redis redis-cli ping`

*(If the user already runs local Postgres/Redis on `5432`/`6379`, verify TimescaleDB is installed and ask before creating the `r_trading_journal` database.)*

### 1.2 Create `.env` Files (Autonomous)

1. **Backend (`r_trading_journal_backend/.env`)**:
   - If the file does not exist, copy `r_trading_journal_backend/.env.example` to `r_trading_journal_backend/.env`.
   - Generate strong random values for `JWT_SECRET` (`openssl rand -base64 48` or Node `crypto.randomBytes(48).toString('base64')`) and `COOKIE_SECRET` (`openssl rand -hex 32`).
   - Set:
     - `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/r_trading_journal` (matching the Postgres password above)
     - `REDIS_URL=redis://localhost:6379`
     - `PORT=3001`
     - `WEB_BASE_URL=http://localhost:3000`
     - Clear placeholder `FINNHUB_API_KEY=your-finnhub-api-key` to empty `FINNHUB_API_KEY=` unless the user provides a real key.
2. **Web (`r_trading_journal_web/.env`)**:
   - If the file does not exist, create it with:
     ```dotenv
     VITE_API_BASE=http://localhost:3001
     ```
3. **Optional integrations — ask once if the user wants to add any now (or skip all for now)**:
   Explain that **everything core works with zero keys** (email sign-up OTPs are printed to the backend console, CAPTCHA auto-passes in dev, Yahoo Finance & CoinGecko free tiers fetch market data, FX rates work automatically, and CSV import works without AI). Optional keys:
   - `FINNHUB_API_KEY` — free at `https://finnhub.io/` (faster stock quotes & symbol search)
   - `COINGECKO_API_KEY` — free Demo key at `https://www.coingecko.com/en/api` (higher crypto rate limits)
   - `OPENROUTER_API_KEY` — at `https://openrouter.ai/keys` (enables AI trade import from broker files/screenshots)
   - `GOOGLE_CLIENT_ID` (and `VITE_GOOGLE_CLIENT_ID` in `r_trading_journal_web/.env`) — enables Sign in with Google
   - `ADMIN_EMAILS` — comma-separated emails granted the `admin` role & highest AI usage cap

### 1.3 Install Dependencies & Build `@rtj/shared` (Autonomous)

There are **no npm workspaces** in this monorepo. Each package manages its own lockfile, and `packages/shared` must be installed and built first:

```bash
cd packages/shared && npm ci && npm run build
cd ../r_trading_journal_backend && npm ci
cd ../r_trading_journal_web && npm ci
```

### 1.4 Run Database Migrations (Autonomous)

```bash
cd r_trading_journal_backend
npx prisma generate
npx prisma migrate deploy
```

### 1.5 Start Backend & Frontend and Verify (Autonomous)

1. Start the backend API in the background:
   ```bash
   cd r_trading_journal_backend && npm run start:dev
   ```
   Wait until `http://localhost:3001/` returns HTTP 200. (Swagger API docs are available at `http://localhost:3001/api`.)
2. Start the web app in the background:
   ```bash
   cd r_trading_journal_web && npm run dev -- --no-open
   ```
   Wait until `http://localhost:3000/` returns HTTP 200.

### 1.6 Hand Off to the User

Tell the user:
- **Web app:** `http://localhost:3000`
- **API & Swagger docs:** `http://localhost:3001` / `http://localhost:3001/api`
- **First sign-up tip:** Because `RESEND_API_KEY` is not set in local mode, the 6-digit email verification code (OTP) is printed directly in the **backend terminal log** when you sign up. Tell the user where to see it (or offer to read it for them as soon as they enter their email).

---

## Mode 2: Self-Hosted Docker Compose (Home Server / VPS)

Read `DEPLOY.md` for full operational details, then guide the user and automate preparation:

### 2.1 Choose Exposure Method

Ask how they want to access their self-hosted instance:
1. **Home server + Cloudflare Tunnel + custom domain (Recommended, zero open router ports)** — uses `COMPOSE_FILE=docker-compose.yml:docker-compose.tunnel.yml` and `CLOUDFLARE_TUNNEL_TOKEN` (see `DEPLOY.md` §1–§4).
2. **VPS with public IP + custom domain** — Caddy handles automatic Let's Encrypt HTTPS directly on ports 80/443 (`docker-compose.yml` + `Caddyfile`).
3. **Private LAN / Tailscale only** — keep ports local or behind Tailscale Serve.

### 2.2 Generate Root `.env` (Autonomous for secrets, interactive for domain/keys)

- Copy root `.env.example` → `.env` (only if `.env` does not exist).
- Generate and fill in:
  - `POSTGRES_PASSWORD` (URL-safe hex ONLY: `openssl rand -hex 32` — never base64)
  - `JWT_SECRET` (`openssl rand -base64 48`)
  - `COOKIE_SECRET` (`openssl rand -hex 32`)
  - `ADMIN_GATE_SECRET` (`openssl rand -hex 32`)
- Collect and fill in required production variables (the production API fails fast on boot without them):
  - `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` (free at Cloudflare Turnstile)
  - `VITE_API_BASE`, `CORS_ORIGINS`, `WEB_BASE_URL`, `SITE_ADDRESS`, `API_SITE_ADDRESS`
  - If using Cloudflare Tunnel: `COMPOSE_FILE=docker-compose.yml:docker-compose.tunnel.yml`, `CLOUDFLARE_TUNNEL_TOKEN`, `TRUST_PROXY=true`
- Ask which optional keys they want to configure (`RESEND_API_KEY` + `MAIL_FROM`, `GOOGLE_CLIENT_ID`, `OPENROUTER_API_KEY`, `FINNHUB_API_KEY`, `COINGECKO_API_KEY`, `ADMIN_EMAILS`).

### 2.3 Build, Deploy & Verify (Autonomous)

Run the built-in deployment script from the repo root:

```bash
./scripts/deploy-local.sh
```

This script automatically computes `VITE_BUILD_STAMP`, checks ADR-58 proxy/bind safety, builds native images (including `arm64` on Apple Silicon), runs `prisma migrate deploy` on API startup, verifies `VITE_*` bundle values, and checks container health.

Confirm `docker compose ps` shows all services healthy, then point the user to `DEPLOY.md` §7 if they also want automated encrypted daily backups.
