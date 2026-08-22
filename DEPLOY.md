# Deployment — DigitalOcean Droplet + Docker Compose

This is the single-VM deployment path: one Droplet runs the whole stack
(`caddy`, `web`, `api`, `postgres`, `redis`) via `docker compose`. Postgres
and Redis are containers; the `pgdata` volume holds the only irreplaceable
state (user data — `redisdata` is a rebuildable cache, `caddy_data` /
`caddy_config` hold re-provisionable TLS material).

## 1. Create the Droplet

- Ubuntu LTS, smallest size that fits (2 GB RAM is comfortable for this stack).
- Add your SSH key.
- Install Docker Engine + the Compose plugin (Docker's official `get.docker.com`
  script, or DigitalOcean's Docker Marketplace image).

## 2. Get the code (with submodules)

```sh
git clone --recurse-submodules <parent-repo-url> r_trading_journal
cd r_trading_journal
```

If you cloned without `--recurse-submodules`:

```sh
git submodule update --init --recursive
```

## 3. Create the `.env`

```sh
cp .env.example .env
```

Edit `.env`:

- `POSTGRES_PASSWORD` — the only DB credential. It is embedded in
  `DATABASE_URL`, so it **must be URL-safe** (no `@ : / # ? + =`).
  Generate with `openssl rand -hex 32` — do **not** use `base64`, whose
  output contains `/` and `+` and will corrupt the connection string.
  Once set on a Droplet, **do not change it** without also recreating the
  `pgdata` volume — the password baked into the volume on first boot
  must match what `api` connects with.
- `JWT_SECRET` — generate with `openssl rand -base64 48` (not embedded
  in a URL, so base64 is fine here).
- **No domain yet (current state):** find the Droplet's public IP, then set
  - `VITE_API_BASE=http://<droplet-ip>:3001`
  - `CORS_ORIGINS=http://<droplet-ip>`
  - `SITE_ADDRESS=:80`  (Caddy serves plain HTTP on the IP)
- `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET` — both required in prod. The
  secret gates the backend's captcha verification; the site key is ALSO
  baked into the web + admin bundles at build time — leave it blank and the
  SPA sends no captcha token, which the backend then rejects (email
  signup/login breaks end-to-end).
- `GOOGLE_CLIENT_ID` — required for Google sign-in; also baked into the
  bundles at build time (blank → the Google button is hidden).
- `FINNHUB_API_KEY` / `COINGECKO_API_KEY` — optional; market-data features
  degrade gracefully if blank.
- `OPENROUTER_API_KEY` — optional; powers the AI import route (the `llm/`
  module, ADR-43). Blank → `GET /llm/models` + `POST /llm/chat` return 503
  and the "Import with AI" flow is unavailable; CSV import is unaffected.
- `ADMIN_EMAILS` — comma-separated owner emails (case-insensitive). Each is
  auto-granted the `admin` role at boot + on signup, unlocking the `/admin`
  role-management API and the highest AI usage cap (ADR-44). **Set this to your
  own email** — there is no admin otherwise (the dev `admin@admin.com` account
  was removed). Unset → the app runs with no admins.

`.env` is git-ignored — it never leaves the Droplet.

## 4. First deploy

```sh
docker compose up -d --build
```

The `api` container runs `prisma migrate deploy` on start, so the schema is
created automatically on a fresh `pgdata` volume. The migration also creates
the TimescaleDB extension and converts the historical price/FX tables into
hypertables via a raw-SQL step, so the Postgres service must run the
`timescale/timescaledb` image (already set in `docker-compose.yml`) — a plain
`postgres` image will fail the migration. Restoring a backup of those
hypertables requires the TimescaleDB pre/post-restore bracketing; see
`r_trading_journal_backend/HISTORICAL_DATA_SEED.md`.

**One-off data backfills after a migration.** Some migrations add denormalized
columns that are maintained going forward by write hooks but leave existing
rows NULL until replayed. `prisma migrate deploy` only runs the schema DDL — it
does **not** populate them. After deploying the
`20260601000000_add_position_lifetime_aggregates` migration (closed-position
Entry/Exit price + Return %, ADR-26), run the idempotent backfill once on the
api container: `npm run positions:backfill-aggregates`. Until it runs, existing
closed positions show `--` for those cells (graceful gap, never a wrong value).

**Production-mode caveat.** The `api` image sets `NODE_ENV=production`,
which **disables Swagger** (`/api` returns 404) and makes `GET /` the only
liveness route. Both the Docker `HEALTHCHECK` and the parent
integration-test workflow probe `/`, not `/api`. If you change either,
keep them aligned.

Check health:

```sh
docker compose ps
docker compose logs -f api      # expect "Nest application successfully started"
curl -so /dev/null -w '%{http_code}\n' http://localhost/         # web -> 200
curl -so /dev/null -w '%{http_code}\n' http://localhost:3001/    # API  -> 200 (NOT /api — that 404s in production, see caveat above)
```

Open `http://<droplet-ip>/` in a browser.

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

# 3. Now bring up the rest — migrate deploy sees the history as applied:
docker compose up -d --build
```

If `pg_dump`/`pg_restore` major versions differ between dev and prod, dump
with the prod server's `pg_dump` (or fall back to plain `-Fp` SQL) — same note
as `r_trading_journal_backend/HISTORICAL_DATA_SEED.md`, which stays the
procedure for the narrower fact-tables-only seed.

## 5. Redeploy (new code)

```sh
git pull --recurse-submodules
docker compose up -d --build
```

`VITE_API_BASE`, `TURNSTILE_SITE_KEY`, and `GOOGLE_CLIENT_ID` are baked into
the web + admin bundles at build time, so changing any of them requires a
`--build` (already implied above).

## 6. Adding a domain later (HTTP → auto-HTTPS)

The backend serves Swagger at `/api`, so web and API cannot share one
hostname by path without colliding. The recommended upgrade once you own a
domain:

1. DNS: point `yourdomain.com` and `api.yourdomain.com` at the Droplet IP.
2. Front the API with Caddy on the `api.` subdomain (add an
   `api.yourdomain.com { reverse_proxy api:3001 }` block to `Caddyfile`)
   AND remove the `api` service's `ports:` publish from
   `docker-compose.yml`. Removing the direct port is **mandatory** once you
   set `TRUST_PROXY=true` in step 3: Caddy's X-Forwarded-For sanitization
   only protects traffic that goes THROUGH Caddy — a still-published
   `:3001` would let an attacker hit Fastify directly with a forged header
   and bypass the per-IP auth rate limits (ADR-58).
3. In `.env`:
   - `SITE_ADDRESS=yourdomain.com`  (Caddy auto-provisions Let's Encrypt TLS)
   - `VITE_API_BASE=https://api.yourdomain.com`
   - `CORS_ORIGINS=https://yourdomain.com`
   - `TRUST_PROXY=true` — now that Caddy fronts the API, Fastify must read
     the real client IP from X-Forwarded-For (Caddy sanitizes the incoming
     header by default, so it is safe to trust). Without it every request's
     `req.ip` becomes the Caddy container IP and the per-IP auth rate
     limits (ADR-57) collapse into one shared bucket. NEVER set this while
     the API port is still published directly (step 2) — a direct client
     could then forge the header and bypass the throttle.
4. `docker compose up -d --build`

## 6b. Admin console (`admin.<domain>`, ADR-52)

The admin panel is a **separate SPA** (`r_trading_journal_web/admin/`,
its own `Dockerfile.admin` + `admin` compose service) served only through
a Caddy **secret-cookie knock-gate**: every request to the admin origin
returns **404** unless the gate cookie is present, so the admin HTML/JS is
never served to anyone who merely guesses the subdomain. It is **disabled
by default** (`ADMIN_SITE_ADDRESS=:81`, an address compose never
publishes).

To enable it (requires the domain upgrade in §6 first):

1. DNS: point `admin.yourdomain.com` at the Droplet IP.
2. In `.env`:
   - `ADMIN_SITE_ADDRESS=admin.yourdomain.com`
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
4. `docker compose up -d --build`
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

## 7. Backups (automated — `scripts/pg-backup.sh` + host cron, ADR-60)

The entire database lives in the `pgdata` volume; `scripts/pg-backup.sh` is
the automated backup for it. One run: `pg_dump -Fc` out of the `postgres`
container → GPG symmetric AES-256 encryption → decrypt sanity check → upload
to off-Droplet object storage (Cloudflare R2 by default; any S3-compatible
endpoint works) → tiered retention prune
(newest **7 daily / 4 weekly / 12 monthly** remote artifacts; the weekly /
monthly copies are threshold-based server-side promotions — roughly one per
7 days and the first run of each calendar month — so a run missed on the
calendar boundary self-heals on the next run) → optional healthchecks.io
pings (`/start` on begin, plain on success, `/fail` on any error). Local
copies (newest 3) stay in `/var/backups/r_trading_journal` for quick
same-Droplet restores. All
configuration comes from the repo-root `.env` (see `.env.example`
§ "Automated Postgres backups"); the script parses it key-by-key and never
sources it.

### One-time setup (on the Droplet)

1. **Create the bucket + key**: the default destination is **Cloudflare R2**
   (free tier ~10 GB, no egress fees — orders of magnitude more than this
   workload needs). Cloudflare dashboard → R2 → create a bucket, keep it
   **private** (the default) → *Manage R2 API Tokens* → create an
   **S3-compatible** access key pair scoped to that bucket. The endpoint is
   `https://<account-id>.r2.cloudflarestorage.com`.

   Nothing is R2-specific — "S3" throughout this section names the wire
   **protocol**, not Amazon. DigitalOcean Spaces
   (`https://sgp1.digitaloceanspaces.com`, $5/mo minimum) or Amazon S3
   (`https://s3.<region>.amazonaws.com`, pay-per-use) drop in by changing
   `BACKUP_S3_ENDPOINT` + the key pair. R2 and Spaces ignore
   `BACKUP_S3_REGION`; **Amazon S3 does not** — it signs with that value and
   rejects a mismatch against the bucket's real region, so set it there.

   Switching provider later is cheap: the artifacts are ordinary files, so
   point `.env` at the new bucket and the tiers refill within a retention
   window (or `aws s3 sync` the old bucket across first if you want the
   history immediately).
2. **Create the alert check** (recommended): https://healthchecks.io (free)
   → new check, schedule "every 1 day", grace ~2 h → copy the ping URL.
   This is the dead-man's switch: you get an email when the daily ping goes
   missing, however the backup died.
3. **Fill `.env`**: `BACKUP_S3_ENDPOINT` / `BACKUP_S3_BUCKET` /
   `BACKUP_S3_ACCESS_KEY` / `BACKUP_S3_SECRET_KEY` /
   `BACKUP_S3_REGION` (only needed on Amazon S3; default `auto`) /
   `BACKUP_GPG_PASSPHRASE` (generate with `openssl rand -hex 32`) /
   `BACKUP_HEALTHCHECK_URL`. **Store a copy of the GPG passphrase
   off-Droplet (password manager) — without it every backup is
   unreadable.**
4. **Install the aws CLI** (the only non-default dependency; `gpg`, `curl`,
   `flock` ship with Ubuntu):

   ```sh
   apt-get update && apt-get install -y awscli   # v1 or v2 both work (only s3 cp/ls/rm used)
   ```

5. **Run once by hand and verify**:

   ```sh
   /root/r_trading_journal/scripts/pg-backup.sh
   # expect: "OK: rtj-<stamp>.dump.gpg (<size>) uploaded; retention ..."
   # then check the object exists in the bucket and the healthcheck went green
   ```

6. **Install the cron line** (`crontab -e` as root; the script takes its own
   lock, so overlap is safe):

   ```
   17 3 * * * /root/r_trading_journal/scripts/pg-backup.sh >> /var/log/rtj-backup.log 2>&1
   ```

   03:17 sits clear of the app's own crons (cron uses the server's local
   time — UTC on a default Droplet; the script's own date math is always
   UTC either way). The log grows a few lines per day — harmless for years,
   but truncate it occasionally or drop a logrotate stanza for it if you
   want it bounded. Keep Droplet snapshots enabled too — they are the
   independent second layer (and the only one covering Caddy TLS state
   etc.).

### Restore

If the Droplet itself is gone, first rebuild the stack per §1–3 (clone with
submodules, fresh `.env`) — §4b below assumes a compose project exists. You
need two things from off-Droplet storage: the **GPG passphrase** (your
password-manager copy) and **object-storage credentials** — the old access
key died with the Droplet's `.env`, but keys are not data: generate a fresh
pair in the provider's console (R2 → Manage R2 API Tokens) any time.

```sh
# 0. Give the aws CLI credentials (the backup script exports these from
#    .env itself; a bare CLI does not):
export AWS_ACCESS_KEY_ID=<access key>
export AWS_SECRET_ACCESS_KEY=<secret key>
export AWS_DEFAULT_REGION=auto   # required by the CLI; R2/Spaces ignore the
                                 # value, Amazon S3 needs the bucket's region

# 1. Pick, fetch + decrypt (prompts for BACKUP_GPG_PASSPHRASE;
#    <prefix> = BACKUP_S3_PREFIX, default pg-backups). Decrypt to
#    /root/rtj.dump — the exact path §4b's docker cp consumes:
aws --endpoint-url <BACKUP_S3_ENDPOINT> s3 ls s3://<bucket>/<prefix>/daily/
aws --endpoint-url <BACKUP_S3_ENDPOINT> s3 cp \
  s3://<bucket>/<prefix>/daily/rtj-<stamp>.dump.gpg /root/
gpg -d /root/rtj-<stamp>.dump.gpg > /root/rtj.dump

# 2. Restore into a FRESH pgdata volume exactly like the §4b go-live
#    procedure, steps 1–3 (same -Fc artifact): start only postgres, then
#    timescaledb_pre_restore() → pg_restore --no-owner --no-privileges →
#    timescaledb_post_restore(), then `docker compose up -d --build`.
```

**Hypertable restore warning.** A plain `pg_restore` into a fresh
TimescaleDB instance is **wrong** without the
`timescaledb_pre_restore()` / `timescaledb_post_restore()` bracketing —
Timescale's hypertables need the helpers to rebuild their internal chunk
catalog. Same mechanics as `r_trading_journal_backend/HISTORICAL_DATA_SEED.md`.

**Drill it**: after go-live, and roughly quarterly, restore the latest
artifact into a scratch container and eyeball a couple of tables — the
decrypt sanity check inside the script proves the artifact is a real dump,
but only a restore proves the whole chain.
