# Deployment — MacBook Air Home Server + Cloudflare Tunnel + Docker Compose

This is the single-host home-server deployment path: one Apple Silicon MacBook Air runs the whole stack (`cloudflared`, `caddy`, `web`, `admin`, `api`, `postgres`, `redis`) via Docker Compose (`docker-compose.yml` + `docker-compose.tunnel.yml`). Postgres and Redis are containers; the `pgdata` volume holds the only irreplaceable state (user data — `redisdata` is a rebuildable cache, `caddy_data` / `caddy_config` are disposable).

Traffic flow:

```
Browser (HTTPS) -> Cloudflare Edge (TLS + CF-Connecting-IP)
  -> outbound Cloudflare Tunnel (`cloudflared` container)
  -> `caddy:80` (Caddyfile.tunnel, bound to 127.0.0.1:8080 only)
  -> `web:80` / `api:3001` / `admin:80`
```

## 1. Host setup (macOS MacBook Air)

- **Location**: Hong Kong (self-hosted). The published privacy policy (`r_trading_journal_web/src/i18n/locales/legal.*.json`) states this hosting setup; update it in the same commit if you ever move to another host or region (ADR-71).
- **Docker Desktop**: installed and configured to start at login.
- **Prevent sleep**: keep macOS sleep disabled (`SleepDisabled 1` / Amphetamine) so background price jobs, daily backups, and incoming web traffic stay available.
- **Auto-restart after reboot / macOS updates**: a user LaunchAgent (`~/Library/LaunchAgents/com.rtj.server.plist`) runs `~/.local/share/r_trading_journal/rtj-autostart.sh` at login and every 10 minutes (`StartInterval: 600`). It starts Docker Desktop if needed and runs `docker compose up -d` (which brings up Postgres, Redis, API, Web, Admin, Caddy, and `cloudflared`).
- **No router port forwarding or static IP needed**: `cloudflared` opens an outbound encrypted connection to Cloudflare, keeping your home IP hidden and avoiding any host `:80`/`:443` port conflicts (e.g., with Tailscale on `:443`).

## 2. Get the code

```sh
git clone <repo-url> r_trading_journal
cd r_trading_journal
```

This one repo holds everything: `packages/shared`, backend and web source, the compose stack (`docker-compose.yml` + `docker-compose.tunnel.yml`), and the scripts. (Until 2026-10 the backend and web were git submodules; ADR-84.) Images are built natively on the MacBook Air (`arm64`) via `scripts/deploy-local.sh` — CI only runs tests and smoke checks (§8).

## 3. Create the `.env`

```sh
cp .env.example .env
chmod 600 .env
```

Edit `.env`:

- **Cloudflare Tunnel layer**:
  - `COMPOSE_FILE=docker-compose.yml:docker-compose.tunnel.yml`
  - `CLOUDFLARE_TUNNEL_TOKEN=<token-from-cloudflare-zero-trust>`
  - `SITE_ADDRESS=http://rtradingjournal.com`
  - `API_SITE_ADDRESS=http://api.rtradingjournal.com`
  - `ADMIN_SITE_ADDRESS=http://admin.rtradingjournal.com` (or `:81` to keep the admin console disabled; see §6b)
  - `VITE_API_BASE=https://api.rtradingjournal.com`
  - `WEB_BASE_URL=https://rtradingjournal.com`
  - `CORS_ORIGINS=https://rtradingjournal.com` (append `,https://admin.rtradingjournal.com` when admin is enabled)
  - `TRUST_PROXY=true` — leave `API_BIND_ADDR` unset (loopback default `127.0.0.1`). `docker-compose.tunnel.yml` also binds Caddy to `127.0.0.1:8080` only, and `Caddyfile.tunnel` pins `X-Forwarded-For` to Cloudflare's unforgeable `CF-Connecting-IP` header (ADR-58).
- **Build-on-box mode**: leave `IMAGE_TAG` and `IMAGE_VARIANT` **unset** (or commented out) so images build and run as `:local`. `scripts/deploy-local.sh` refuses to run if either is set.
- `POSTGRES_PASSWORD` — URL-safe hex (`openssl rand -hex 32`; never `base64`, which contains `/` and `+`). Once initialized on a `pgdata` volume, **do not change it** without recreating the volume.
- `JWT_SECRET` — `openssl rand -base64 48`.
- `COOKIE_SECRET` — `openssl rand -hex 32`.
- `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET` — both required in prod. The site key is baked into `web` and `admin` at build time; the secret is read by `api` at run time.
- `GOOGLE_CLIENT_ID` — required for Google sign-in; baked into `web` and `admin` at build time and checked as ID-token audience by `api` at run time.
- `RESEND_API_KEY` / `MAIL_FROM` / `MAIL_FROM_NAME` — transactional email for OTP and password resets (`MAIL_FROM` must be on your Resend-verified domain, e.g. `noreply@rtradingjournal.com`).
- `ADMIN_EMAILS` — comma-separated owner emails (case-insensitive). Grants the `admin` role at boot/signup and receives stale live-price alarms (§7c-ter).
- `FINNHUB_API_KEY`, `COINGECKO_API_KEY`, `OPENROUTER_API_KEY`, `SUPPORT_UPLOADS_S3_*`, `BACKUP_*` — optional/feature keys (see `.env.example` and §7 / §7d).

`.env` is git-ignored — it never leaves the machine.

## 4. First deploy (build-on-box)

Run the local deploy script:

```sh
./scripts/deploy-local.sh
```

What it does:
1. Checks Docker is running and confirms `IMAGE_TAG` / `IMAGE_VARIANT` are unset.
2. Computes and exports `VITE_BUILD_STAMP` (UTC `YYYYMMDDHHmm` of `HEAD`). **This stamp is required** — `vite.config.ts` fails the build without it because `.git` is excluded from the Docker build context.
3. Validates `docker compose config` and enforces the ADR-58 check (when `TRUST_PROXY` is set, every published host port must bind loopback `127.0.0.1` / `::1`).
4. Builds native `arm64` `:local` images (`api`, `web`, `admin`).
5. Asserts the built `web` and `admin` bundles actually contain `VITE_API_BASE`, `TURNSTILE_SITE_KEY`, `GOOGLE_CLIENT_ID` (when set), and `VITE_BUILD_STAMP` (`web` only) before restarting containers.
6. Runs `docker compose up -d --remove-orphans`. The `api` container runs `prisma migrate deploy` on boot, creating the schema and TimescaleDB hypertables automatically on a fresh `pgdata` volume.
7. Waits for local health checks (`127.0.0.1:3001/` and `127.0.0.1:8080/` with the `SITE_ADDRESS` Host header) and prunes dangling image layers.

**One-off data backfills after a migration.** Some migrations add denormalized columns that `prisma migrate deploy` leaves NULL until replayed. After deploying `20260601000000_add_position_lifetime_aggregates`, run once inside `api`: `docker compose exec api npm run positions:backfill-aggregates`.

**Production-mode caveat.** The `api` image sets `NODE_ENV=production`, which **disables Swagger** (`/api` returns 404) and makes `GET /` the only liveness route. Both the Docker `HEALTHCHECK` and `scripts/deploy-local.sh` probe `/`, not `/api`.

Check health any time:

```sh
docker compose ps
docker compose logs -f api      # expect "Nest application successfully started"
curl -fsS -o /dev/null -w '%{http_code}\n' https://rtradingjournal.com/       # 200
curl -fsS -o /dev/null -w '%{http_code}\n' https://api.rtradingjournal.com/   # 200
```

## 4b. Going live with the dev data (owner requirement)

The dev database holds the owner's REAL journal — production must start FROM
it, not empty. Do this ONCE, at go-live, on a **fresh** `pgdata` volume and
BEFORE the api container has ever started (so the restored `_prisma_migrations`
rows are the only history; `migrate deploy` then only applies migrations newer
than the dump). The restored history is trustworthy: dev↔migrations schema
equivalence was proven and the recorded checksums resynced on 2026-07-03
(`npm run verify:migration-checksums` in the backend keeps guarding it).

```sh
# 0. On the DEV machine — take a FRESH dump at go-live time (the standing
#    safety copies live in ~/Backups/r_trading_journal/<date>/):
docker exec postgres pg_dump -U postgres -Fc -f /tmp/rtj.dump r_trading_journal
docker cp postgres:/tmp/rtj.dump ./rtj.dump && scp rtj.dump root@<droplet>:/root/

# 1. On the droplet — start ONLY postgres (compose creates the empty DB):
docker compose up -d postgres

# 2. Full restore with the TimescaleDB bracketing (extension version must
#    match the dev dump's — both use the pinned timescale image):
docker cp /root/rtj.dump $(docker compose ps -q postgres):/tmp/rtj.dump
docker compose exec -T postgres psql -X -U postgres -d r_trading_journal \
  -c "CREATE EXTENSION IF NOT EXISTS timescaledb" \
  -c "SELECT timescaledb_pre_restore();"
docker compose exec -T postgres pg_restore -U postgres -d r_trading_journal \
  --no-owner --no-privileges /tmp/rtj.dump
docker compose exec -T postgres psql -X -U postgres -d r_trading_journal \
  -c "SELECT timescaledb_post_restore();"

# 3. Now bring up the rest — migrate deploy sees the history as applied.
#    Registry mode (the real go-live path): the droplet never builds, so
#    bring the stack up from the CI-built images instead — run
#    Actions -> "Promote to production" with a SHA a Deploy run has built,
#    which runs scripts/deploy.sh for you (§8). Build-on-box: add --build here.
docker compose up -d
```

If `pg_dump`/`pg_restore` major versions differ between dev and prod, dump
with the prod server's `pg_dump` (or fall back to plain `-Fp` SQL) — same note
as `r_trading_journal_backend/HISTORICAL_DATA_SEED.md`, which stays the
procedure for the narrower fact-tables-only seed.

## 5. Redeploy (new code)

1. Commit your changes (and push to `main` so GitHub Actions runs `backend-ci`, `web-ci`, `shared-ci`, and `integration`).
2. **If the update adds a Prisma migration**, rehearse it first against a throwaway container (§8a) — `prisma migrate deploy` runs on the live database when `api` restarts.
3. Run:

```sh
./scripts/deploy-local.sh
# or, if pulling changes made on another machine:
./scripts/deploy-local.sh --pull
```

`VITE_API_BASE`, `TURNSTILE_SITE_KEY`, `GOOGLE_CLIENT_ID`, and `VITE_BUILD_STAMP` are inlined into the `web` and `admin` bundles at build time. Any change to those `.env` values takes effect after running `./scripts/deploy-local.sh`. Runtime-only `.env` changes (`CORS_ORIGINS`, `MAIL_FROM`, `REQUEST_TIMING`, `ADMIN_GATE_SECRET`, etc.) need only `docker compose up -d`.

## 6. Domain & Cloudflare Tunnel routing

The backend owns `/api` for Swagger in dev, so web, API, and admin each use their own hostname:

- `rtradingjournal.com` → `http://caddy:80` → `web:80`
- `api.rtradingjournal.com` → `http://caddy:80` → `api:3001` (with `X-Forwarded-For` pinned to `CF-Connecting-IP`)
- `admin.rtradingjournal.com` → `http://caddy:80` → Caddy knock-gate → `admin:80` (§6b)

In Cloudflare Zero Trust (**Networks → Tunnels → Public Hostname**), map all three hostnames to `http://caddy:80`. Cloudflare creates the proxied `CNAME` DNS records automatically (delete any old `A` records pointing to the retired droplet IP first) and handles public HTTPS certificates.

**Security invariant (ADR-58):** `api` stays on `127.0.0.1:3001` and `caddy` stays on `127.0.0.1:8080` (`docker-compose.tunnel.yml`). Neither port is reachable from outside the MacBook Air, so external traffic can only arrive through Cloudflare Tunnel, where Cloudflare overwrites `CF-Connecting-IP` with the true client IP. `scripts/deploy-local.sh` refuses to deploy if `TRUST_PROXY` is enabled while any port binds a non-loopback address.

## 6b. Admin console (`admin.<domain>`)

The admin panel is a **separate SPA** (`r_trading_journal_web/admin/`,
its own `Dockerfile.admin` + `admin` compose service) served only through
a Caddy **secret-cookie knock-gate**: every request to the admin origin
returns **404** unless the gate cookie is present, so the admin HTML/JS is
never served to anyone who merely guesses the subdomain. It is **disabled
by default** (`ADMIN_SITE_ADDRESS=:81`, an address compose never
publishes).

To enable it (requires the Cloudflare Tunnel setup in §6 first):

1. Tunnel route: in Cloudflare Zero Trust, add a Public Hostname for `admin.yourdomain.com` pointing to `http://caddy:80`.
2. In `.env`:
   - `ADMIN_SITE_ADDRESS=http://admin.yourdomain.com` (in Cloudflare Tunnel mode; omit `http://` only on a direct public host with Let's Encrypt)
   - `ADMIN_GATE_SECRET=$(openssl rand -hex 32)`
   - append the admin origin to `CORS_ORIGINS`:
     `CORS_ORIGINS=https://yourdomain.com,https://admin.yourdomain.com`
3. Google sign-in only: add `https://admin.yourdomain.com` to the OAuth
   client's **Authorized JavaScript origins** in Google Cloud Console
   (without it the Google button fails with an OAuth policy error; the
   email flow still works).
3b. Cloudflare Turnstile: the email login flow mints a CAPTCHA token on
   the admin origin too, and the backend rejects a missing token in
   prod. Turnstile hostnames cover their subdomains automatically, so if
   the widget lists `yourdomain.com` you are already covered — but if
   you listed only specific subdomains (e.g. `www.yourdomain.com`), add
   `admin.yourdomain.com` to the widget's hostname list in the
   Cloudflare dashboard. Verify by completing one email login on the
   admin origin.
4. `docker compose up -d` — only `.env` and the Caddy config changed, so no
   rebuild is involved. (The admin SPA itself is already built and running;
   it was simply unreachable.)
5. On each of YOUR devices, visit the knock URL once and bookmark it:
   `https://admin.yourdomain.com/gate/<ADMIN_GATE_SECRET>`
   It sets a 1-year cookie and redirects to the login screen. Log in with
   your normal account (same JWT auth as the user app).

Notes:

- **Revoking access**: rotate `ADMIN_GATE_SECRET` in `.env` and
  `docker compose up -d caddy` — every previously-knocked device is out.
  The gate is defense-in-depth; the real access control is the backend
  JWT + AdminGuard (404 for non-admins) either way.
- **Fail-closed**: if `ADMIN_GATE_SECRET` is still the committed
  placeholder (`change-me-long-random-hex`) or empty, Caddy 404s the
  whole admin site — setting only the address can never expose the gate
  behind a publicly-known knock URL.
- **Secret-in-URL residual**: the knock secret is part of the bookmark
  URL, so it lives in your own browser history/bookmarks (it is never
  logged server-side and never reaches the admin container — the knock
  handler intercepts it and redirects before any page loads). Treat the
  bookmark like a key; rotating the secret invalidates old ones.
- **Certificate Transparency caveat**: the Let's Encrypt certificate for
  `admin.yourdomain.com` appears in public CT logs, so the subdomain's
  *existence* is discoverable. Everyone still gets 404s without the
  cookie. If that bothers you, the hardening upgrade is a wildcard
  certificate via Caddy's DNS challenge (needs a DNS-provider API token)
  — tracked in `TODO.md`, not built.

## 6c. Request timing + log retention (ADR-65)

The `api` container writes **one log line per HTTP request** — method, route
pattern, status, duration — plus a `SLOW` line at/above a threshold and an
`ABORTED` line when a client disconnects mid-request (the "user gave up and
hit F5 again" case, which a normal access log misses entirely). This is the
data you use to answer "why was that request slow" instead of guessing.

Read it with:

```bash
docker compose logs api | grep RequestTiming          # everything
docker compose logs api | grep -E 'SLOW|ABORTED'      # just the interesting ones
```

The line carries the **route pattern** (`/positions/:id`), never the raw URL,
so ids, query strings and tokens cannot reach the logs.

Three knobs, all `.env` + `docker compose up -d api` (no redeploy):

| Variable | Values | Meaning |
|---|---|---|
| `REQUEST_TIMING` | `all` (default) · `slow` · `off` | how much is logged. `off` also accepts `none`/`no`/`false`/`0`/`disabled` |
| `REQUEST_TIMING_SLOW_MS` | `0 < ms <= 60000`, default `1000` | the `SLOW` threshold. Out-of-range values warn and fall back |
| `REQUEST_TIMING_SPANS` | on (default) · off | the per-phase breakdown appended to each line. Unrecognised values warn and stay on |

**Reading a phase breakdown.** A line looks like:

```
SLOW GET /portfolio/nav 200 3050.5ms | db.portfolio=4.0ms db.trades=2.7ms market.wait=3030.1ms fx.lookup=0.7ms prices.cache=0.9ms prices.wait=3028.8ms
```

Two rules for reading it, both load-bearing:

- **`market.wait` is a PARENT.** The `prices.*` and `fx.*` phases run
  concurrently inside it, so they overlap and deliberately do **not** sum to
  it. `market.wait` is the real wall-clock contribution; the children tell you
  which branch dominated. Adding the children together invents work that never
  happened.
- **`label>=123.4ms(open)`** means the phase had not finished when the line was
  written — it appears on `ABORTED` lines, where the still-running phase is
  usually the answer. The number is a lower bound, not a measurement.

A `prices.wait` in the seconds is almost always one unprimed ticker; the
accompanying `Price poll gave up after …` WARN names it. Note that
`GET /portfolio/nav` returns **503** in that state (FX-parity, convention 14),
so the dashboard shows `--` rather than a partial NAV.

**If request logging ever becomes a problem mid-incident**, set
`REQUEST_TIMING=slow` — it keeps the slow and long-abort lines and drops the
routine ones. `off` only if you must; you lose the signal entirely.

**Log retention.** Docker's `json-file` driver is unbounded by default, so
every service pins `max-size`/`max-file` — the `api` at 50m×5 (~250 MB,
~1.25M lines), the rest at 10m×3. Without those caps the request lines would
grow forever on the same filesystem as `pgdata`. Two consequences worth
knowing: that ring is the api container's **only** log buffer, so a burst of
request lines also evicts exception traces you might want to correlate
against; and the container `HEALTHCHECK` polls `/` every 15s, so roughly
5,760 lines/day are the probe rather than user traffic — discount that when
judging the line rate.

**`Server-Timing` is never sent by this deployment.** The header exposes
server handling time to any caller, which would be a clean timing oracle
against the deliberately padded auth paths, so it is emitted only when
`NODE_ENV` is `development`/`test`. Every deployed box runs
`NODE_ENV=production`. If you ever see that header from a deployed box,
something is badly misconfigured — ADR-65.

## 6d. Backfill staleness alarm

The historical backfill runs at 00:02 / 06:02 / 12:02 / 18:02 UTC and appends
each market's daily close to `stock_price_history` / `crypto_price_history` /
`fx_rate_history`. When it silently stops advancing, **nothing else tells you**:
the dashboard keeps rendering, because the NAV sweep carries the last known
close forward, so an equity curve computed from week-old prices looks exactly
like a healthy one. That is not hypothetical — it is the incident this alarm was
added for (86 of 90 tickers frozen, every run reporting success).

So the tick now says so itself. One WARN, at most once per tick:

```bash
docker compose logs api | grep 'Backfill staleness'
```

```
WARN [BackfillService] Backfill staleness (>10d): 3 key(s) still behind after this tick
  — STOCK:SEDG@2026-08-14 STOCK:PURR@2026-08-20 FX:CNY@2026-08-21;
  2 settled key(s) have no provider data at all (never re-claimed by design)
```

Two different populations, and they need different responses:

- **"still behind after this tick"** — the backfill claimed the key, fetched,
  and the provider still returned nothing newer. Ten days is deliberately a
  coarse backstop, not a lag detector: it sits above every routine market
  closure (Golden Week, Lunar New Year, Christmas) so it stays quiet, and a
  one-day publication lag is handled by the per-tick retry instead. If a key
  appears here it is usually **delisted, renamed, or resolving to a symbol the
  provider does not have**. Check the ticker at the provider by hand before
  assuming the backfill is broken.
- **"no provider data at all"** — settled with `latestFilled` still null. These
  are never re-claimed on purpose (see `claimBatch`), so this count is the only thing that
  keeps them visible. A non-zero count that never moves is fine if those symbols
  are genuinely unsupported; investigate if a position depends on one.

At most 10 keys are named however many are stale, and the cap is deliberate:
the api container's log ring is its only buffer (§6c), so a broad breakage must
not evict the exception traces you need to diagnose it. The count in the line is
exact for the keys **that tick examined**.

**Read one line as a sample, not a census.** Each tick only reports on keys it
actually claimed and fetched, so three groups are invisible to any single line:

- **STOCK keys on the 18:02 UTC tick** — the US market is open, so stocks are
  deliberately excluded from that tick's claim (off-hours placement in `claimBatch`).
  That tick can never name a stale ticker.
- **Keys whose fetch threw** — they already logged an error and went back to
  `PENDING`, so they are loud by other means and not counted here twice.
- **Anything past the drain's round cap or its no-backfiller bail.**

So a quiet 18:02 line says nothing about stocks; wait for a 00:02 / 06:02 /
12:02 one. Across a full day, a genuinely stuck key will be named. If no tick
ever names anything, the store is keeping up.

## 7. Backups (automated — macOS LaunchAgent + R2 + Google Drive, ADR-60)

The entire database lives in the `pgdata` volume. On the MacBook Air, a LaunchAgent (`~/Library/LaunchAgents/com.rtj.backup.plist`, daily at **03:47 local time**) runs `~/.local/share/r_trading_journal/rtj-backup.py` (logs to `~/.local/share/r_trading_journal/logs/backup.log`).

Each run:
1. Streams `docker compose exec -T postgres pg_dump -Fc` directly into GPG symmetric AES-256 encryption.
2. Verifies the encrypted file decrypts back to a valid custom-format dump (`PGDMP` magic bytes).
3. Uploads tiered copies (**7 daily / 4 weekly / 12 monthly**) to **both**:
   - **Cloudflare R2** (`s3://<BACKUP_S3_BUCKET>/pg-backups/{daily,weekly,monthly}/`) via stdlib AWS SigV4 (no `awscli` needed), and
   - **Google Drive** (`~/Library/CloudStorage/GoogleDrive-<your-email>/My Drive/Backups/r_trading_journal/{daily,weekly,monthly}/`).
4. Keeps the newest **3** copies locally in `BACKUP_LOCAL_DIR` (`~/Backups/r_trading_journal/automated`) for quick restores.
5. Pings `BACKUP_HEALTHCHECK_URL` (`/start`, success, `/fail`) as a dead-man's switch.

**Store `BACKUP_GPG_PASSPHRASE` in your password manager (off-machine) — without it every backup is unreadable.**

(`scripts/pg-backup.sh` stays in the repo as the Linux/cron equivalent.)

Run a backup manually any time:

```sh
python3 ~/.local/share/r_trading_journal/rtj-backup.py
```

### Restore

Pick an encrypted artifact from Google Drive, `BACKUP_LOCAL_DIR`, or Cloudflare R2, decrypt it, and restore into a **fresh** `pgdata` volume with TimescaleDB bracketing:

```sh
# 1. Decrypt (prompts for BACKUP_GPG_PASSPHRASE):
gpg -d /path/to/rtj-<stamp>.dump.gpg > /tmp/rtj.dump

# 2. Start ONLY postgres on a fresh pgdata volume, then restore with bracketing:
docker compose up -d postgres
docker cp /tmp/rtj.dump $(docker compose ps -q postgres):/tmp/rtj.dump
docker compose exec -T postgres psql -X -U postgres -d r_trading_journal \
  -c "CREATE EXTENSION IF NOT EXISTS timescaledb" \
  -c "SELECT timescaledb_pre_restore();"
docker compose exec -T postgres pg_restore -U postgres -d r_trading_journal \
  --no-owner --no-privileges /tmp/rtj.dump
docker compose exec -T postgres psql -X -U postgres -d r_trading_journal \
  -c "SELECT timescaledb_post_restore();"

# 3. Bring up the full stack:
./scripts/deploy-local.sh
```

**Hypertable restore warning.** A plain `pg_restore` into a fresh TimescaleDB instance is **wrong** without `timescaledb_pre_restore()` / `timescaledb_post_restore()` — Timescale needs those helpers to rebuild its internal chunk catalog.

**Drill it**: roughly quarterly, restore the latest artifact into a scratch container and check a few tables.

## 7b. Postgres tuning + hypertable chunk maintenance

The `postgres` service pins `max_locks_per_transaction`, `max_connections` and
`shared_buffers` as `-c` flags on its compose `command:`. **Do not remove
them.** The image auto-tunes itself from available RAM on first init only, so
without the pin a 512M-capped container and a dev machine silently end up with
different settings — that gap caused an outage where every dashboard request
failed with `out of shared memory`. The flags outrank both `postgresql.conf`
and `postgresql.auto.conf`, so they apply to the existing data volume too.

> **During an incident, `ALTER SYSTEM SET` on these three settings does
> nothing.** That same precedence means `ALTER SYSTEM SET
> max_locks_per_transaction = …` followed by a restart is silently overridden
> by the compose flag — you will change the value, restart, see no effect, and
> lose time. To change any of the three, edit `docker-compose.yml` and
> `docker compose up -d postgres`. (`ALTER SYSTEM` still works normally for
> every setting *not* pinned there.)

The pin does not reach local dev: the dev Postgres is a standalone `docker run`,
not part of this compose project, so it keeps whatever `timescaledb-tune` gave
it. That gap is known and accepted; production's values are now declared, not
accidental.

An index on `(key, date)` would not have fixed the outage: chunk locks are taken
at plan time and do not depend on how many rows are read. Only fewer chunks
helps.

Hypertable chunks are 1 year (`chunk_time_interval`). Migration
`20260827000000_hypertable_chunk_interval_1_year` sets this, but it governs
**only chunks created after it runs** — it does not re-chunk existing data. A
database that predates it keeps its old 7-day chunks and needs a one-off:

```bash
scripts/rechunk-hypertables.sh --dry-run   # preflight + chunk counts, changes nothing
scripts/rechunk-hypertables.sh             # stops api, backs up, rechunks, restarts api
```

**Order matters: the pinned `max_locks_per_transaction` must already be in
effect before you run this.** The script is the most lock-hungry operation in
the system — its `pg_dump` alone locks every chunk relation in one transaction
(roughly one lock per chunk — `pg_dump` takes `ACCESS SHARE` per relation and
does not lock indexes separately), on top of each table's scan plus `TRUNCATE`,
which do cost heap + one-per-index.
On a host still running the old setting it would fail with the very error it
exists to prevent. Its preflight refuses to start in that case rather than
discovering it halfway through, so `--dry-run` is a safe way to check.

The same exposure applies to `scripts/pg-backup.sh`: its nightly `pg_dump` has
always needed roughly one lock per chunk plus the ordinary tables — about
3,900 against the pre-fix ceiling of 3,200 — so it was at or past the limit
too. Widening the chunks fixes the backup
path too.

It dumps to `/root/rechunk-backups/` first and refuses to continue unless that
dump is a valid custom-format archive. It stops the `api` container because
`TRUNCATE` takes `ACCESS EXCLUSIVE` — expect a short, deliberate outage. Roll
back using the RESTORE procedure in §4b, which brackets `pg_restore` with
`timescaledb_pre_restore()` / `timescaledb_post_restore()`; the script prints
the path of its dump and points back here. Do not improvise a
`pg_restore --clean` into the running database instead — on a TimescaleDB
database that path is not what this project has rehearsed.

**Connection pool.** `DATABASE_URL` carries an explicit
`connection_limit` (default 10, `DB_CONNECTION_LIMIT`) because Prisma otherwise
defaults to `num_cpus * 2 + 1` — a pool of **three** on a 1-vCPU droplet, against
a dashboard refresh that fans out to ~7 concurrent requests. This stack
runs one `api` container per droplet with its own `postgres`, so the pinned
`max_connections=25` serves that single pool plus
`psql` and the nightly `pg_dump` — keep the pool comfortably under it.
`DB_POOL_TIMEOUT` (default 20s) is how long a query waits for a free connection
before failing with Prisma `P2024` — double Prisma's own 10s default, but still
shorter than the 30s `nav_snapshot` transaction, so saturation fails rather than
queueing behind one long holder.

**Sanity check any time — run the guard against this database.** It is the same
file integration CI runs, and it checks two separate things: that every
hypertable has a deliberately-chosen interval (not the inherited 7-day
default), and that no hypertable is above 500 chunks. Nothing runs it against
production automatically, so this is the manual trigger:

```bash
# Read the guard out of the api IMAGE, not the working tree: the droplet's
# checkout is whatever `git pull` last fetched, which need not be the SHA the
# running images were built from — but the api image ships prisma/, so this
# file always matches the running SHA.
docker compose exec -T api cat prisma/chunk-interval-guard.sql \
  | docker compose exec -T postgres psql -U postgres -d r_trading_journal \
      -v ON_ERROR_STOP=1
```

Two NOTICEs and exit 0 means healthy. A `Chunk-COUNT guard FAILED` is the
specific signal that the interval is right but the OLD chunks are still there —
i.e. the migration ran but `rechunk-hypertables.sh` has not. Healthy is tens of
chunks per hypertable; thousands is the outage condition.

## 7c. Redis memory limit + eviction policy

The `redis` service pins `--maxmemory 128mb --maxmemory-policy allkeys-lru` on
its compose `command:`, against the `256M` container cap in the same block.
**Do not remove either, and do not change one without the other.**

Redis ships with `maxmemory 0` (unlimited) and `maxmemory-policy noeviction`.
Under a hard container cap that combination means Redis never evicts anything —
it grows until Docker OOM-kills the container, and comes back having lost
whatever the last RDB snapshot missed. With the pin, Redis instead drops its
coldest keys and stays up.

`allkeys-lru` (not `volatile-lru`) is deliberate. The property that makes
eviction safe is that every key is **rebuildable**, not that every key has a
TTL — and in fact one does not: `coingecko:ranked_crypto_assets` is written
without one and falls back to Postgres. `volatile-lru` refuses to evict a
TTL-less key and starts erroring writes instead, so that single key would bring
back the failure this pin exists to prevent. What Redis holds: `histpx:*`
historical closes, live prices, `fx_rates:*`, `symbol_info:*`, `stock_search:*`,
`price_miss:*`, `throttle:*` rate-limit counters, and the ranked-crypto
list. None of it is the only copy of anything.

`maxmemory` bounds the DATASET only. Container RSS is the dataset times
fragmentation (1.2–1.4 is normal, and eviction churn pushes it up) plus client
buffers plus copy-on-write during a background RDB save — which is why the limit
is **half** the container cap rather than a snug fit against it. The real working
set is a few hundred keys, so the headroom costs nothing.

### Before the first deploy that lands this pin

Redis does **not** evict while loading an RDB at startup. If the existing
dataset has already grown past the new limit under the old unlimited config —
which is exactly the condition that motivated the pin — the first start after
the change restores the whole snapshot and can hit the cgroup cap during load.
Check first, on the droplet:

```bash
docker compose exec -T redis redis-cli info memory | grep used_memory_human
docker compose exec -T redis du -h /data/dump.rdb
```

Comfortably under 128 MB (it should be a few MB) means deploy normally. If it is
near or over, flush before deploying — everything in there is a cache, and the
next requests re-warm it:

```bash
docker compose exec -T redis redis-cli flushall
```

### Verifying afterwards

```bash
docker compose exec -T redis redis-cli config get maxmemory
docker compose exec -T redis redis-cli config get maxmemory-policy
docker compose exec -T redis redis-cli info memory | grep -E 'used_memory_human|maxmemory_human|mem_fragmentation_ratio'
docker compose exec -T redis redis-cli info stats | grep evicted_keys
```

`maxmemory` reports bytes (128mb = `134217728`). Steadily climbing
`evicted_keys` means the working set has outgrown the limit — raise both numbers
together, or give the droplet more RAM. A `mem_fragmentation_ratio` well above
~1.5 while evictions are running is the case for enabling `activedefrag`,
deliberately left off because it costs CPU on a 1-vCPU box.

Applying this change **recreates the redis container** (its config hash
changes), so the first dashboard load afterwards is a cold-cache one.

## 7c-bis. Provisional closes — what the alarm means (ADR-76)

`ProvisionalCloseService` logs, at most hourly:

```
3 provisional close(s) unreconciled for >7d — most recent: 2800.HK@2026-09-01, …
The provider has not published these bars; the stored value is our own
post-session live quote. Full list: admin console → Data health.
```

**The easy way to read it is the admin console's Data health tab**, not this
log line: it lists every such (symbol, day) with our stored price, how long it
has waited and how many positions read it, and a row disappears by itself when
the real close arrives. Both use the same 7-day rule.

That is **not a fault in this app**. It means the market-data provider has not
published a settled daily bar for those (ticker, day) pairs, so the chart is
showing our own post-session live quote instead of the official close. Verified
to happen: Yahoo returned `close: null` for `2800.HK` / `2828.HK` on 2026-09-11
indefinitely.

Nothing needs doing unless the list grows or persists for a symbol that matters
— the value shown is a real traded price, just not the official close, and it is
replaced automatically the moment the provider publishes one.

To see ALL provisional rows, including ones younger than 7 days:

```sh
docker exec r_trading_journal-postgres-1 psql -U postgres -d r_trading_journal -c \
  "SELECT ticker, date, close FROM stock_price_history WHERE \"isProvisional\" ORDER BY date;"
```

Deleting a provisional row is safe, and is also the recovery action if a NAV
snapshot ever ends up stale for that day (ADR-76's accepted residual): the next
sweep re-inserts it and re-emits the eviction.

## 7c-ter. Stale live prices — what the alarm email means

Every 5 minutes the api checks each stock listing the live-price refresh
covers — every listing in a position, open or closed, plus the benchmarks —
whose market is open. If its live price was not fetched in the
last **20 minutes**, every address in `ADMIN_EMAILS` gets an email with the
subject `[R Trading Journal] N live stock price(s) stopped updating`. The same
details go to the api log as one WARN line:

```bash
docker compose logs api | grep 'Stale live prices'
```

**Nothing to set up.** It uses `ADMIN_EMAILS` and the normal mail settings
(`RESEND_API_KEY` / `MAIL_FROM`). Without `ADMIN_EMAILS` it does nothing.
Without `RESEND_API_KEY` the email is only written to the log (stub mode).

**How often you get it.** A listing can *trigger* an email at most once a
day. A new stale listing can still trigger another email the same day, and
every email lists *all* stale listings, in three groups:

- **NEW** — the reason for this email.
- **STILL STALE** — already emailed in the last 24 hours.
- **IGNORED** — the fetch has failed for over 24 hours and an email already
  reported it. Usually the listing was delisted or renamed: check the symbol
  at the provider by hand. If *every* listing of a provider is stale, nothing
  is ignored: the provider itself is probably down. (One false case: when the
  only listings of a provider open at that hour are dead ones, they look like
  an outage and are emailed daily — delete or fix those positions.)

**Reading one listing:**

| What the email says | What it usually means |
|---|---|
| `failing since … last error: …` | The provider refused or failed the request. The error is the clue (HTTP 403/404/429/5xx, timeout). |
| `no failures — never attempted` + a long "Waiting in this cycle" | The loop has not reached it yet. The cycle is too long (Finnhub rate limit, too many US listings). |
| `never attempted` + "Tick running since" an old time | The refresh loop is stuck in one tick. Restarting the api clears it; look in the log for what it was waiting on. |
| `no price record at all` | Redis has no price for it (a new listing, or Redis was emptied). |
| A provider "8 of 8 stale — ALL of them stale" | That provider (or our network access to it) is down. |

**Things it does NOT report, on purpose:** a provider that keeps sending the
same old price (we still fetch on time, so it is not our fault); the first
20 minutes after the api starts; a market's first 20 minutes after it opens;
US listings while `FINNHUB_API_KEY` is unset (the email counts them instead).
It also does not tell you when the api itself is down — use an uptime check
for that (for example a DigitalOcean Uptime check on the site URL).

## 7d. Support screenshot uploads

The Help & Feedback page lets a user attach one screenshot. Those images go to
an S3-compatible bucket, **not** into Postgres, and **not** into the bucket
holding your database backups.

**The bucket must be separate from the backup bucket, with its own key pair.**
That separation is the whole point: `scripts/pg-backup.sh` runs on the host and
its `BACKUP_S3_*` credentials never enter a container, while these credentials
live inside the internet-facing API container. Reusing one key pair for both
would mean that compromising the API hands over read and delete access to every
encrypted database backup you have. The two blocks in `.env.example` look
similar, so check twice that you did not paste the same values into both.

1. **Create the bucket.** Cloudflare R2 → create a bucket, e.g.
   `rtj-support-uploads`. Keep it **private** (the default). Do not enable a
   public r2.dev URL: nothing in the app ever links to the bucket. The admin
   console views a screenshot by asking the API for the bytes, which the API
   fetches with these credentials and relays — so the bucket is only ever
   reached server-side.
2. **Create a scoped token.** R2 → *Manage R2 API Tokens* → create an
   **S3-compatible** access key pair, and scope it to **this bucket only**
   (Object Read & Write). Not "all buckets" — that would re-couple it to the
   backup bucket you just went to the trouble of separating.
3. **Optional but recommended: a lifecycle rule.** Nothing in the app deletes
   these objects yet (a retention cron is on the roadmap in `TODO.md`). A
   bucket-side rule expiring objects after, say, 365 days costs nothing and
   means storage cannot grow without bound if that cron never ships. It
   reaches the object but not the database row, so it is a backstop, not the
   feature.
4. **Fill `.env`** on the droplet: `SUPPORT_UPLOADS_S3_ENDPOINT` (form
   `https://<account-id>.r2.cloudflarestorage.com`), `SUPPORT_UPLOADS_S3_BUCKET`,
   `SUPPORT_UPLOADS_S3_ACCESS_KEY`, `SUPPORT_UPLOADS_S3_SECRET_KEY`, and
   `SUPPORT_UPLOADS_S3_REGION` only if you are on Amazon S3 (R2 ignores it;
   default `auto`).
5. **Redeploy** so the API picks the values up (§5).

**Addressing style.** The S3 client uses virtual-hosted style
(`https://<bucket>.<account>.r2.cloudflarestorage.com`). R2 accepts it. A
path-style-only endpoint (MinIO, some self-hosted gateways) does not, and a
bucket name with a dot breaks TLS validation. Both show up only as an upload
failure, because a storage failure never fails the submission, so test one
upload after you configure it.

**Leftover objects.** A failed upload, or a database error right after a good
upload, can leave an object in the bucket that no row points to (a timeout can
even hide a write that did succeed). Nothing lists or deletes these, so the
lifecycle rule in step 3 is the only cleanup.

**Leaving it unset is a supported state.** The API logs a warning at boot,
`GET /user/settings` reports `attachmentsEnabled: false`, the web form hides
its attachment control, and support requests submit normally — the response
just says the screenshot was not stored. Nothing silently pretends to save a
file. That is also what local development runs as, so you do not need
credentials to work on the feature.

**Verifying it works:** submit a support request with a screenshot, then check
the object landed. Do this once after first configuring the bucket — it is the
only end-to-end confirmation that the endpoint, the credentials and the
bucket's URL style all agree:

```bash
export AWS_ACCESS_KEY_ID=<SUPPORT_UPLOADS_S3_ACCESS_KEY>
export AWS_SECRET_ACCESS_KEY=<SUPPORT_UPLOADS_S3_SECRET_KEY>
export AWS_DEFAULT_REGION=auto
aws --endpoint-url <SUPPORT_UPLOADS_S3_ENDPOINT> \
    s3 ls s3://<bucket>/support/ --recursive
```

Keys are `support/<YYYYMM>/<uuid>.<ext>`. The uploader's file name never
appears — it is untrusted input, and a path separator inside it would decide
where the object lands.

## 7e. Host housekeeping — disk and logs

- **Old image layers**: `scripts/deploy-local.sh` runs `docker image prune -f` after every deploy to clean up untagged `:local` layers. Run `docker builder prune` occasionally if Docker Desktop's BuildKit cache grows large (`docker system df`).
- **Container logs**: every service in `docker-compose.yml` and `docker-compose.tunnel.yml` caps `json-file` logs (`api` at `50m × 5`, all others at `10m × 3`).
- **LaunchAgent logs**: `~/.local/share/r_trading_journal/logs/autostart.log` and `backup.log` grow by a few lines per run; truncate occasionally if needed.
- **Local backup ring**: `rtj-backup.py` keeps only the newest 3 files in `BACKUP_LOCAL_DIR`.

## 8. CI/CD — GitHub Actions tests + local deploy

GitHub Actions runs verification only (no cloud build-and-push or SSH deploy):

| Workflow | Trigger | What it checks |
|---|---|---|
| `shared-ci.yml` | PR / push to `main` (`packages/shared`) | build, lint, format, typecheck, tests |
| `backend-ci.yml` | PR / push to `main` (backend / shared) | lint, format, typecheck, unit + TimescaleDB integration tests, Dockerfile build |
| `web-ci.yml` | PR / push to `main` (web / shared) | lint, format, typecheck, bundle isolation, unit tests, web + admin Dockerfile builds |
| `integration.yml` | PR / push to `main` | full `docker compose` build + `VITE_*` bake check + boot smoke + partial-index & chunk-interval guards |

The old DigitalOcean droplet workflows (`deploy.yml`, `deploy_prod.yml`) and `scripts/deploy.sh` were retired when hosting moved to the Apple Silicon MacBook Air:
- Building `linux/amd64` images in GitHub Actions and pushing to GHCR wasted free-tier Actions minutes on images an `arm64` MacBook Air does not pull.
- Deploying directly on the MacBook Air via `./scripts/deploy-local.sh` builds native `arm64` images in seconds, runs the same `VITE_*` bundle-bake and ADR-58 guards, and requires no inbound SSH access.

**Rollback.** Check out the previous known-good commit (or `git revert`) and run `./scripts/deploy-local.sh`. This rolls back code/images, not database migrations — which is why §8a asks you to rehearse schema changes first.

**Footer version lookup.** The app footer shows `v<series>.<UTC YYYYMMDDHHmm>` from the commit time of `HEAD` when `./scripts/deploy-local.sh` ran. To find the commit for a footer version:

```sh
TZ=UTC git log --first-parent --format='%cd %H %s' --date=format-local:%Y%m%d%H%M | grep '^202612140730'
```

## 8a. Rehearsing a migration before you release it

Nothing in CI runs `prisma migrate deploy` against a real, populated database.
**A migration meets its first real database on the production container, at the
moment you release** — and a migration that must be undone needs the §7
restore, with whatever downtime that costs.

So when the SHA you are about to promote adds anything under
`r_trading_journal_backend/prisma/migrations/`, rehearse it first. This takes a
few minutes and needs no droplet:

```sh
# 1. Fetch + decrypt the latest nightly backup — §7 "Restore" steps 0–1 verbatim.
#    You need the object-storage key pair and BACKUP_GPG_PASSPHRASE.
#    Result: /path/to/rtj.dump (a -Fc custom-format dump).

# 2. Start a throwaway Postgres on the SAME timescale image the stack pins.
#    A distinct name + port so it cannot collide with local dev.
docker run -d --name rtj_rehearsal -p 55432:5432 \
  -e POSTGRES_PASSWORD=rehearsal -e POSTGRES_DB=rtj \
  timescale/timescaledb:2.17.2-pg17     # keep in step with docker-compose.yml

# 3. Restore WITH the Timescale bracketing — a plain pg_restore is wrong here
#    for the same reason it is in §7 (hypertable chunk catalog).
#    Same three steps as the §4b go-live procedure: timescaledb_pre_restore()
#    -> pg_restore --no-owner --no-privileges -> timescaledb_post_restore().

# 4. Run the migration exactly as the api container will.
cd r_trading_journal_backend
DATABASE_URL='postgresql://postgres:rehearsal@localhost:55432/rtj' \
  npx prisma migrate deploy

# 5. Tear it down.
docker rm -f rtj_rehearsal
```

### A migration that alters a hypertable also locks every chunk

`ALTER TABLE` — and `CREATE INDEX`, which has the same property — on a
hypertable parent takes `ACCESS EXCLUSIVE` on the parent **and on every
chunk**, in one transaction. The lock count therefore scales
with chunk count, against the `max_locks_per_transaction` pinned in §7b — and
`prisma migrate deploy` runs at **api-container start**, so exhausting the lock
table is a boot failure, not a degraded request.

Check before promoting such a migration:

```sh
docker exec r_trading_journal-postgres-1 psql -U postgres -d r_trading_journal -c \
  "SELECT hypertable_name, count(*) FROM timescaledb_information.chunks GROUP BY 1 ORDER BY 2 DESC;"
docker exec r_trading_journal-postgres-1 psql -U postgres -d r_trading_journal -c \
  "SHOW max_locks_per_transaction;"
```

Healthy shape (verified 2026-09-12): 28 chunks on the largest hypertable
against `max_locks_per_transaction = 1024` — roughly 3 locks per chunk once
indexes are counted, so a comfortable margin. A database that still predates the
chunk-interval fix has **thousands** of chunks (§7b) and must be run through
`scripts/rechunk-hypertables.sh` first.

Note also that no `lock_timeout` is set, so the ALTER queues behind any
in-flight reader and every later query queues behind the ALTER. The window is
milliseconds for a catalog-only change (adding a column with a non-volatile
default), which is the only kind landed so far; a migration that rewrites a
hypertable needs a maintenance window instead.

What this catches — the failures that only appear against real data, and the
exact ones a syntactically valid migration still hits: a `NOT NULL` or unique
constraint the existing rows violate, a backfill `UPDATE` that takes long
enough to matter, a hypertable operation Timescale refuses on populated
chunks, and a migration whose checksum no longer matches (`P3005`/drift). An
empty scratch database proves none of those, which is why this restores a real
backup rather than running `migrate deploy` on a fresh one.

What it does **not** catch: anything about the application image — this
exercises the schema change alone, not the code that reads it.

**Do not rehearse against the local dev database.** It holds the owner's real
data (`convention 13 (soft-delete) territory, and a failed migration there is its own
incident), and per `AGENTS.md` an applied migration must never be edited
afterwards — a half-applied rehearsal on the dev DB creates exactly the
checksum drift `npm run verify:migration-checksums` exists to catch.

If you would rather not do this by hand every time, the alternatives are to
script this block, or to run a second environment that rehearses it for you
(§8 "Why there is no staging" lists what adding one back would involve). Neither is done today: it
is a manual step, deliberately written down rather than remembered.
