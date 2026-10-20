# Deployment — DigitalOcean Droplet + Docker Compose

This is the single-VM deployment path: one Droplet runs the whole stack
(`caddy`, `web`, `api`, `postgres`, `redis`) via `docker compose`. Postgres
and Redis are containers; the `pgdata` volume holds the only irreplaceable
state (user data — `redisdata` is a rebuildable cache, `caddy_data` /
`caddy_config` hold re-provisionable TLS material).

## 1. Create the Droplet

- Ubuntu LTS, smallest size that fits (2 GB RAM is comfortable for this stack).
- Region: **Singapore (SGP1)** — production runs here today. This is not just
  an ops detail: the published privacy policy tells users their data is stored
  in Singapore, so moving the droplet to another region means updating
  `r_trading_journal_web/src/i18n/locales/legal.*.json` in the same change.
- Add your SSH key.
- Install Docker Engine + the Compose plugin (Docker's official `get.docker.com`
  script, or DigitalOcean's Docker Marketplace image).
- Add a 2 GB swap file. DigitalOcean images come with **no swap**, and the
  compose memory limits already add up to most of the 2 GB of RAM. Without
  swap, a short memory spike goes straight to the kernel's OOM killer (this
  once killed a Postgres backend and sent Postgres into crash recovery). With
  swap, the same spike only makes the box slow for a moment. A low
  `swappiness` keeps swap as a safety net, not a normal place for memory:

  ```bash
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab     # keep it after a reboot
  echo 'vm.swappiness=10' > /etc/sysctl.d/99-swappiness.conf
  sysctl -p /etc/sysctl.d/99-swappiness.conf
  systemctl daemon-reload
  free -m    # the "Swap:" line should show about 2047
  ```

  A rebuilt droplet does not keep this — run it again on every new box.

## 2. Get the code

```sh
git clone <repo-url> r_trading_journal
cd r_trading_journal
```

This one repo holds everything: the backend and web source, the compose
stack, and the scripts. (Until 2026-10 the backend and web were git
submodules; ADR-84.) A droplet driven by the CI pipeline (§8) uses only the
compose stack and the scripts and never builds from the source folders — it
pulls prebuilt images. Which mode a droplet is in is decided by `.env`; see §4.

**One-time cutover for a clone made BEFORE the merge.** A clone whose app
folders were never filled (the CI-driven droplet, cloned without
`--recurse-submodules`) needs nothing: `git pull --ff-only` fills them. A
clone whose submodules WERE checked out cannot pull the merge — git refuses
("untracked working tree files would be overwritten"). On such a clone, check
first, then empty the two folders (on a droplet they hold nothing of its own:
its `.env` is at the repo root):

```sh
git submodule status          # a leading '-' = never filled: nothing to do
rm -rf r_trading_journal_backend r_trading_journal_web .git/modules
git pull --ff-only
```

On a development machine the folders also hold `.env` and `node_modules`:
keep those (move them aside and back) instead of deleting them.

After the merge is live, delete the `SUBMODULES_TOKEN` Actions secret and
revoke the personal access token behind it — nothing uses it any more.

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
- **No domain yet:** find the Droplet's public IP, then set
  - `VITE_API_BASE=http://<droplet-ip>:3001`
  - `CORS_ORIGINS=http://<droplet-ip>`
  - `SITE_ADDRESS=:80`  (Caddy serves plain HTTP on the IP)
  - `API_BIND_ADDR=0.0.0.0` — the browser talks to the API container's
    published port directly in this state, so it must not stay on the
    loopback default. Leave `TRUST_PROXY` unset while this is true (§6).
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
  module). Blank → `GET /llm/models` + `POST /llm/chat` return 503
  and the "Import with AI" flow is unavailable; CSV import is unaffected.
- `ADMIN_EMAILS` — comma-separated owner emails (case-insensitive). Each is
  auto-granted the `admin` role at boot + on signup, unlocking the `/admin`
  role-management API and the highest AI usage cap (ADR-44). **Set this to your
  own email** — there is no admin otherwise (the dev `admin@admin.com` account
  was removed). Unset → the app runs with no admins.

- `IMAGE_VARIANT` — **required on a CI-driven droplet**: `prod` is the only
  accepted value. It selects which SPA bundle this host runs, and
  `scripts/deploy.sh` refuses to deploy without it or with any other value.
  Leave it unset only in build-on-box mode (§4).
  `IMAGE_TAG` is written by `scripts/deploy.sh` — do not set it by hand.

`.env` is git-ignored — it never leaves the Droplet.

## 4. First deploy

**Two modes, decided by `.env`.** Every `docker compose` instruction below
depends on which one this droplet is in:

| | Registry mode (§8, what the droplets run) | Build-on-box mode (bootstrap, local, CI smoke) |
|---|---|---|
| `.env` | `IMAGE_TAG` + `IMAGE_VARIANT` set | both unset |
| Images | pulled from GHCR, built by CI | built here, tagged `:local` |
| Builds from the source folders | no | yes |
| Deploy command | `scripts/deploy.sh <sha>` | `docker compose up -d --build` |

**Never run `--build` in registry mode.** With `IMAGE_TAG=<sha>` set, a build
re-tags the locally-built result as `ghcr.io/siralam/rportfolio-api:<sha>` —
the CI tag name, different bits. Compose's default pull policy then treats
that tag as present and never re-fetches it, so the droplet keeps running
code no CI run ever produced, under a SHA claiming otherwise.

### 4a-i. First deploy — registry mode (the droplets)

The droplet must not build (it is far too small, and its images must be the
exact ones CI built). It needs registry access and an image tag that CI has
already pushed.

```sh
# 1. Authenticate to GHCR. The packages are private, so an unauthenticated
#    pull fails with a misleading "manifest unknown". Use a GitHub personal
#    access token with the read:packages scope:
echo <GITHUB_PAT> | docker login ghcr.io -u <github-username> --password-stdin

# 2. Tell this droplet which SPA bundle it runs. scripts/deploy.sh refuses to
#    run without it, and it is NOT in .env.example's fill-in list by accident:
echo 'IMAGE_VARIANT=prod' >> .env

# 3. Deploy. Normally CI does this for you: a push to main BUILDS the images,
#    and the manual "Promote to production" workflow deploys them (§8).
#    To do it by hand, pass a SHA whose images CI has
#    already pushed; IMAGE_TAG is written into .env by the script:
scripts/deploy.sh <sha>
```

`scripts/deploy.sh` must live at a path the workflow can address; the
workflow hard-codes `/root/r_trading_journal/scripts/deploy.sh`, so clone the
repo to `/root/r_trading_journal` on the droplet (§2).

### 4a-ii. First deploy — build-on-box mode

Builds from the source folders (§2). `IMAGE_TAG` and `IMAGE_VARIANT` must both be
unset, so the images resolve to `:local`:

```sh
export VITE_BUILD_STAMP="$(TZ=UTC git show -s --format=%cd --date=format-local:%Y%m%d%H%M HEAD)"
docker compose up -d --build
```

**The `VITE_BUILD_STAMP` export is required, not optional** — `docker compose`
fails without it. The footer version has no fallback and no "dev build" label:
a bundle either knows which commit it is or it is not built. The web image
cannot work this out for itself because `.git` is not in the Docker build
context (a local `npm run build`, which can see git, derives it automatically).
The command above stamps the repo's currently checked-out commit, which
is what a build-on-box image actually contains.

The image retention in §7e-i leaves these builds alone, because it only
considers tags that are **wholly a commit SHA**: a `:local` image — one that
exists in no registry and so could not be pulled back — never matches. Note the
limit of that rule honestly: it reads the tag's shape, and Docker records no
"where did this come from" on an image. If you ever build on the box *while*
`IMAGE_TAG=<sha>` is set (mixed mode — §4b's restore path mentions `--build`),
the result is indistinguishable from a pulled image and can be deleted once it
ages out. Do not mix the two modes on one droplet.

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
Entry/Exit price + Return %), run the idempotent backfill once on the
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

**Registry mode — the normal path.** Push to `main`; CI builds and pushes the
images, and deploys nothing. Releasing is a separate manual step — Actions →
*Promote to production*, with the SHA that Deploy run printed (§8). If the
commit adds a Prisma migration, rehearse it first (§8a): no environment runs it
before production does. Nothing is run by hand on the droplet. To redeploy a specific commit from the
droplet itself (only if Actions is unavailable):

```sh
ssh root@<droplet-ip> /root/r_trading_journal/scripts/deploy.sh <sha>
```

**Build-on-box mode only:**

```sh
git pull
docker compose up -d --build
```

`VITE_API_BASE`, `VITE_TURNSTILE_SITE_KEY`, and `VITE_GOOGLE_CLIENT_ID` are
inlined into the web + admin bundles at build time, so changing any of them
means a rebuild. **In registry mode those bundles are built by CI, not from
this droplet's `.env`** — the values come from the workflow's `env:` block and
the repository variables (§8). Editing `VITE_API_BASE` in a registry-mode
`.env` changes nothing that is served; it only satisfies compose's
required-variable check. The same is true of `TURNSTILE_SITE_KEY` and
`GOOGLE_CLIENT_ID` as *build args* — but their backend uses
(`TURNSTILE_SECRET` verification, `GOOGLE_CLIENT_ID` token audience) are read
from `.env` at runtime and do still matter here.

## 6. Adding a domain later (HTTP → auto-HTTPS)

The backend serves Swagger at `/api`, so web and API cannot share one
hostname by path without colliding. The recommended upgrade once you own a
domain:

1. DNS: point `yourdomain.com` and `api.yourdomain.com` at the Droplet IP.
2. Front the API with Caddy on the `api.` subdomain: the `Caddyfile`
   already has the block, gated on `API_SITE_ADDRESS` (default `:82`, an
   address compose never publishes, so it is inert until you set a real
   one). **Delete the `API_BIND_ADDR=0.0.0.0` line that §3 had you add** —
   with it gone the bind returns to its `127.0.0.1` default and the `api`
   container's own port is reachable only from the droplet itself. Confirm
   with `docker compose config | grep host_ip`, which must print
   `127.0.0.1`. Loopback-only is **mandatory** once you set
   `TRUST_PROXY=true` in step 3:
   Caddy's X-Forwarded-For sanitization only protects traffic that goes
   THROUGH Caddy — a publicly published `:3001` would let an attacker hit
   Fastify directly with a forged header and bypass the per-IP auth rate
   limits (ADR-58).
3. In `.env`:
   - `SITE_ADDRESS=yourdomain.com`  (Caddy auto-provisions Let's Encrypt TLS)
   - `API_SITE_ADDRESS=api.yourdomain.com`
   - `VITE_API_BASE=https://api.yourdomain.com`
   - `CORS_ORIGINS=https://yourdomain.com`
   - `TRUST_PROXY=true` — now that Caddy fronts the API, Fastify must read
     the real client IP from X-Forwarded-For (Caddy sanitizes the incoming
     header by default, so it is safe to trust). Without it every request's
     `req.ip` becomes the Caddy container IP and the per-IP auth rate
     limits collapse into one shared bucket. NEVER set this while
     the API port is publicly published (`API_BIND_ADDR=0.0.0.0`) — a
     direct client could then forge the header and bypass the throttle.
4. Rebuild the SPA bundle — `VITE_API_BASE` is inlined at build time, so no
   droplet-side command can apply it.
   - **Registry mode**: change the origins in the `env:` block of BOTH
     workflows (§8), push, and let CI rebuild and deploy. `scripts/deploy.sh`
     alone only pulls and restarts; it would leave the SPA pointing at the old
     origin.
   - **Build-on-box mode**: `docker compose up -d --build`.
   The Caddy and backend side of the change (`SITE_ADDRESS`,
   `API_SITE_ADDRESS`, `CORS_ORIGINS`, `TRUST_PROXY`) is read from `.env` at
   run time and applies on the next `docker compose up -d`.

## 6b. Admin console (`admin.<domain>`)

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
   UTC either way). The log grows a few lines per day; the logrotate stanza
   in **§7e-iii** bounds it, so install that at the same time as this cron
   line. Keep Droplet snapshots enabled too — they are the
   independent second layer (and the only one covering Caddy TLS state
   etc.).

### Restore

If the Droplet itself is gone, first rebuild the stack per §1–3 and §4a-i —
clone the repo to `/root/r_trading_journal`, log in to
GHCR, and write a fresh `.env` **including `IMAGE_VARIANT`**, so the recovered
box comes back in registry mode and CI can deploy to it. §4b above assumes a
compose project exists. You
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
#    timescaledb_post_restore(), then `docker compose up -d`
#    (add --build only in build-on-box mode — see §4).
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

## 7e. Host housekeeping — disk, logs, and the alarm that catches the rest

Everything in the stack shares **one disk**: `pgdata`, the Docker images, every
container log ring, and the local backup copies. A full disk is the classic
"the site went down and nobody deployed anything" outage — Postgres stops being
able to write, and every request fails.

Three things bound the growth, and one alarm catches whatever they miss.

### i. Old images are pruned by the deploy

`scripts/deploy.sh` keeps the application images of the newest few deployed
tags and deletes the older ones. See §8 "Rollback" for what that means for a
rollback to an old SHA. Nothing to configure. Note that a change to
`deploy.sh` itself only takes effect on the **next** deploy: bash parses the
whole script before the `git pull` that updates it, so the run that ships a
change still executes the previous version.

### ii. A daemon-wide default log cap (one-time, per droplet)

Every service in `docker-compose.yml` pins its own `max-size`/`max-file`, so
this default changes nothing today. It exists for the next container someone
adds without one — for a throwaway `docker run`, and for the containers a
future compose file might introduce. It is the backstop, not the rule.

**Look at the file before you write it.** A droplet created from a Marketplace
image can already have a `/etc/docker/daemon.json` (storage driver, registry
mirrors, `live-restore`). The heredoc below **replaces the whole file**, and a
setting you overwrite here goes missing silently until the next daemon restart.

```sh
cat /etc/docker/daemon.json 2>/dev/null || echo "(no file yet — the heredoc below is safe)"
```

If the file exists, add the two `log-` keys to it by hand instead of running
this. If it does not:

```sh
cat > /etc/docker/daemon.json <<'JSON'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" }
}
JSON
systemctl restart docker
```

A `systemctl reload docker` is **not** enough — verified on the droplet: after
a reload a newly created container still shows empty log options. Only the
restart applies it.

**That restart briefly stops the site.** Restarting the daemon takes the
running containers down with it; they come back on their own (`restart:
unless-stopped`), but expect a few seconds of errors, so do this at a quiet
hour. No container is *recreated*, so no data and no volume is touched.

The per-service settings in the compose file **override** this, so the `api`
keeps its larger 50m×5 ring (§6c). A container only picks the new default up
when it is next created, so a container running from before this change keeps
its old (unbounded) file until the next deploy recreates it.

### iii. Rotate the backup cron's log file

`scripts/pg-backup.sh` appends a handful of lines per run to
`/var/log/rtj-backup.log` (§7). It grows slowly, but it grows forever, and
"remember to truncate it" is not a control. One file makes it automatic:

```sh
cat > /etc/logrotate.d/rtj-backup <<'CONF'
/var/log/rtj-backup.log {
    su root root
    weekly
    rotate 8
    compress
    delaycompress
    missingok
    notifempty
    copytruncate
}
CONF
logrotate --debug /etc/logrotate.d/rtj-backup   # dry run; prints what it would do
```

`copytruncate` matters: cron's `>>` redirection holds the file open for the
duration of a run, so a plain rename would leave the script writing to a file
nobody can find. Copy-then-truncate keeps the same inode. `su root root` is
also required, not decoration: `/var/log` is group-writable, and without it
logrotate **silently skips** this log (it prints `skipping`, not an error, so
the rule looks installed and rotates nothing).

### iv. Alert BEFORE the disk fills — DigitalOcean monitoring

The three controls above bound the growth we know about. This is the net for
the growth we did not predict. It is the only item in this section that must be
done in the DigitalOcean dashboard, and the **only one that tells you about a
problem while you can still fix it calmly**.

1. Install the metrics agent on the droplet (free, no licence, ~10 MB RSS):

   ```sh
   curl -sSL https://repos.insights.digitalocean.com/install.sh | bash
   systemctl status do-agent      # expect: active (running)
   ```

   (A droplet created from DigitalOcean's Docker Marketplace image usually has
   it already — check first, the installer is safe to re-run either way.)

2. In the DO control panel → **Monitoring → Alert Policies**, create:

   | Metric | Threshold | Window | Why this number |
   |---|---|---|---|
   | Disk utilisation | above **80 %** | 5 min | Leaves room to clean up without rushing. The disk is shared with `pgdata`, so "full" means write failures, not just no logs |
   | Memory utilisation | above **90 %** | 5 min | The compose limits already total ~1.7 GB of a 2 GB box. The 2 GB swap file (§1) absorbs short spikes, but a box that stays this full is swapping — slow — and the kernel's OOM killer is next once swap also fills |
   | Disk I/O or CPU | above **90 %** | 10 min | Optional. Catches a runaway backfill or a stuck query |

   Send them to your email, and to Slack if you use it.

3. Verify once that a notification actually reaches you — an alert policy
   nobody receives is the same as no alert policy.

**Why an alert and not more automation:** a disk filling up is rarely the same
cause twice. An automatic cleanup would hide the growth; a warning at 80 %
gives you the numbers (`df -h /`, `docker system df`, and the database size
query in §7b) while there is still free space to act.

## 8. CI/CD — build, then promote (`deploy.yml` + `deploy_prod.yml`)

A push to `main` runs the **Deploy**
workflow. It builds every image from that commit, pushes them
to GHCR, and **deploys nothing**. Releasing is a **separate manual workflow**
(`deploy_prod.yml`) that you run with the SHA Deploy built — it deploys those
exact images to production and never rebuilds.

`deploy.yml` never touches a host, so `deploy_prod.yml` is the only path to a
droplet. **Read §8a before releasing anything that changes the schema** —
nothing rehearses a migration before production runs it.

```
Deploy (push to main)
  preflight ─┬─ build-api   1 image,  environment-independent
             └─ build-spa   2 images: {web,admin} × {prod}
                            (no deploy job — this workflow only builds)

Promote to production (workflow_dispatch, you type the SHA)
  promote → smoke
```

(`smoke` is a step inside the promote job, not a separately re-runnable job.)

**The SHA to release** is the commit a Deploy run built — the head
of `main` in the usual case. Take it from that run's title in Actions, or from
`git rev-parse origin/main`.

- **The api image is promoted, not rebuilt.** Nothing environment-specific is
  baked into it, so it needs no variant suffix. The web + admin images are
  built per environment because `VITE_API_BASE` and the other `VITE_*` values
  are inlined into the bundle at build time; there is one environment, and the
  `-prod` suffix stays because `docker-compose.yml` and `deploy_prod.yml` both
  address images by it — and because `IMAGE_VARIANT` is what separates
  registry-mode tags from the `:local` build-on-box ones (§4).
- **`preflight`** fails the run when `TURNSTILE_SITE_KEY` or
  `GOOGLE_CLIENT_ID` is unset. An unset GitHub variable renders as an *empty
  string*, which would silently ship a captcha-less bundle a production
  backend rejects.
- **`build-spa` then asserts the built artefact**, not just the inputs: it
  greps each pushed image's assets for that variant's API origin, site key and
  client ID. A `VITE_*` value that is not threaded all the way through
  `Dockerfile` `ARG`/`ENV` arrives as a perfectly non-empty build arg and
  still never reaches the bundle — which is exactly how the captcha-less build
  shipped once before.
- **Migrations run on container start** (the backend's `docker-entrypoint.sh`
  runs `prisma migrate deploy`) — **on the production container, and nowhere
  before it**. Rehearse a schema change yourself first: §8a.
- **`deploy.yml` cannot touch a droplet**, so dispatching **Deploy** from a
  feature branch is harmless by construction rather than by an `if:` guard: it
  builds and pushes images under that commit's SHA and stops. Those images are
  still releasable, which is why `deploy_prod.yml` carries the real branch
  constraint — it refuses any SHA that is not an ancestor of `main`, and
  separately fails the run if it was dispatched from any ref other than `main`.
  Both checks live inside the file being dispatched, so they constrain mistakes
  rather than an actor with write access; with the `production` environment
  carrying no protection rules on the Free plan (below), nothing outside that
  file constrains it.
- **Concurrency**: `deploy_prod.yml` holds the `deploy-production` group so two
  releases cannot overlap on the droplet. `deploy.yml` needs no group because
  it deploys nothing — but note that concurrent build runs are **not**
  guaranteed to finish in commit order, so after pushing twice in quick
  succession, release the SHA you mean rather than assuming the newer run won.

Image tags: `ghcr.io/siralam/rportfolio-api:<sha>` and
`ghcr.io/siralam/rportfolio-{web,admin}:<sha>-prod`. On the droplet,
`IMAGE_TAG` and `IMAGE_VARIANT` in `.env` select which ones run.

**The version in the app footer identifies the image, not the release.** It is
`v<series>.<UTC YYYYMMDDHHmm>` derived from the commit time of the SHA the
build ran on, baked in at build time. So a promote never changes it, and
promoting an older SHA correctly shows that older version — which is what you
want when working out what is actually running. Rebuilding the same SHA
reproduces the same version. To go from a footer version back to a commit:

```sh
git log --first-parent --format='%cd %H %s' --date=format-local:%Y%m%d%H%M | grep '^202608301412'
```

(run with `TZ=UTC`, in the repo). `--first-parent` keeps to main's own line:
since the monorepo merge (ADR-84) `git log` also walks the old backend and web
histories, whose commits were often made in the same minute as a release but
were never built. There is deliberately no fallback
value: if the stamp is missing or malformed the BUILD fails, so a version on
screen is always a real commit.

### Production is promoted by hand — and why

GitHub's own approval gate is an **Environment protection rule** (Settings →
Environments → *Required reviewers*), and on a **private** repository those
rules require GitHub **Pro**. On the Free plan the section does not exist —
verified: the REST API answers `422 … ensure the billing plan supports the
required reviewers protection rule`. The same 422 comes back for a
*deployment branch policy* with no reviewers at all, so the entire
protection-rule family is unavailable here — not just the approval gate. A
`deploy-production` job inside `deploy.yml` would therefore run unattended
on every push to `main`, with nothing stopping it. That is the opposite of
what a release gate is for, so production was moved out into `deploy_prod.yml`
instead:

```
Actions → Promote to production → Run workflow → paste the SHA
```

The SHA to paste is the commit a Deploy run built (above).
Before touching the droplet, the promote
run rejects a SHA that is not a full 40-character hex string, that is not an
ancestor of `main`, or whose images are not in GHCR — the set is read out of `docker-compose.yml` rather than listed in the workflow — so a
mistyped or unbuilt SHA fails in CI with production untouched.

**The honest trade-off**: the stop is a habit, not an enforced rule — and it
is the *only* stop. The promote checks prove a SHA was **built** and **is on
`main`**; they cannot prove it ever ran anywhere, because nothing runs it
before production does. If this project ever
moves to Pro, the cleaner arrangement is to fold production back into
`deploy.yml` as a gated job and delete `deploy_prod.yml`.

### Why production is promoted by hand, and why there is no staging

Decisions behind the flow above, so they are not reopened by mistake.

**Rejected for the release gate:**

- *GitHub Pro* (about US$4 a month): declined for now. ghcr.io storage and
  bandwidth are currently free (GitHub billing docs; at least one month's notice
  before that changes), so images are never pruned. If GitHub announces billing,
  a prune job becomes worth building. It must protect the SHA production runs,
  because the promote refuses a SHA whose images are gone.
- *Making the repo public* to unlock protection rules: this publishes all
  history, including any credential ever committed.
- *Leaving `deploy-production` in `deploy.yml` ungated*: the pipeline would look
  gated and not be.

**`deploy_prod.yml` keeps its own copy of `PROD_WEB_ORIGIN` / `PROD_API_ORIGIN`**
so the file reads on its own. A guard step asserts both still appear verbatim in
`deploy.yml`'s `env:` block, so the copies cannot drift. `REGISTRY_NAMESPACE` is
not copied: the image set comes from `docker-compose.yml`, so nothing reads it.

**The staging droplet was retired** (a second droplet was a monthly cost for a
one-person project). It looked like "a place to click around before releasing",
but its real value was the only place `prisma migrate deploy` ran against a
populated database. That is now the manual rehearsal in §8a. Consequences:

- *Delete the environment, do not re-point it.* Pointing `deploy-staging` at
  production would have made every push to `main` deploy, and removed the gate
  above. So `deploy.yml` deploys nothing. A workflow that cannot reach a droplet
  is stronger than one guarded by an `if:`.
- *Migrations are unrehearsed by CI.* A schema change meets its first populated
  database on the production container. §8a is manual on purpose: automating it
  would give a CI runner the backup passphrase and object-storage keys, which
  means holding a copy of the whole production database. §8a also checks the
  schema change only, never the application image against it.
- *Smoke checks shrank.* Production's smoke check runs only on release, so
  nothing proves a build boots until it is being released.
- *Kept on purpose:* the `variant` matrix dimension and the `-prod` tag suffix
  (compose `${IMAGE_VARIANT}` and the release check address images by it, and it
  separates registry tags from `:local` build-on-box tags), and the `case`
  allow-lists in `deploy.yml` and `scripts/deploy.sh`. An unlisted variant must
  FAIL, not fall through to production's origin or to a tag that was never
  pushed, which would show up mid-deploy as "manifest unknown".
- *Rejected:* keeping `deploy-staging` with its secrets removed (a job that fails
  on every push trains you to ignore red); a build-summary job that prints the
  SHA to release (`git rev-parse origin/main` already answers it); a cheaper
  always-on box (the cost was the droplet; a box too small to restore the
  production dataset cannot rehearse the migration that matters).

**Adding a second environment back** needs, in full: a matrix row and an origin
`case` arm in `deploy.yml`; its `*_WEB_ORIGIN` / `*_API_ORIGIN` in that file's
`env:` block; a deploy job with its own concurrency group and `environment:`; an
arm in `scripts/deploy.sh`'s variant `case`; and a GitHub environment holding
that droplet's `DEPLOY_HOST` / `DEPLOY_SSH_KEY`.

### The domains live in the workflow file

`deploy.yml`'s `env:` block holds the production origins (`PROD_WEB_ORIGIN`,
`PROD_API_ORIGIN`) and `REGISTRY_NAMESPACE`. They are **not** repository
variables: an unset
variable renders as an empty string, and a half-empty origin would be baked
into a bundle without complaint. Changing domain means editing that block —
the settings table below alone is not enough.

`PROD_WEB_ORIGIN` is not read by any job in `deploy.yml`; it stays because
`deploy_prod.yml`'s guard greps for it there. **Do not tidy it away, and do not
reindent the block** — both fail that guard and block the next release.

`deploy_prod.yml` needs the two production origins too, and keeps its own copies so
the file reads on its own. It does **not** copy `REGISTRY_NAMESPACE`: its image
set is derived from `docker-compose.yml`, so it never reads that value, and
asserting one nothing consumes would block a release over an irrelevant fact. A guard step then asserts each copy still appears
verbatim in `deploy.yml`'s block, and fails the run otherwise — so the two
files cannot drift apart silently. Changing domain means editing both `env:`
blocks; the `environment.url:` keys reference those values rather than
repeating them, so nothing else needs touching.

That guard runs only on the release path, which is the latest useful moment to
learn about it: a half-updated domain still builds green, and is caught when
you try to promote.

### What `scripts/deploy.sh` requires of a droplet

CI's only action on the box is `scripts/deploy.sh <sha> <variant>`. It refuses
to run — visibly, from inside the remote SSH step — unless all of these hold:

1. The repo is cloned at **`/root/r_trading_journal`** (the workflow
   hard-codes that path) and is on a branch that fast-forwards.
2. `.env` exists and sets `IMAGE_VARIANT=prod`, matching the variant the
   workflow passes. Any other value is rejected — CI builds no other tag.
3. `TRUST_PROXY` and the API's published bind address are a safe pair — the
   ADR-58 coupling. The values are read back from `docker compose config`, so
   the check sees exactly what the containers will get.
4. The droplet is logged in to GHCR (§4a-i) and every `ghcr.io` image in the
   resolved config is present after the pull.

`IMAGE_TAG` is written to `.env` only *after* the pull and those checks
succeed, so a failed deploy never leaves `.env` describing images the host
does not have.

### Required repository settings

| Where | Name | Value |
|---|---|---|
| Variables → Actions | `TURNSTILE_SITE_KEY` | Turnstile **site** key (public by design → a variable, not a secret) |
| Variables → Actions | `GOOGLE_CLIENT_ID` | OAuth Web client ID (public by design) |
| Environments → `production` | `DEPLOY_HOST` / `DEPLOY_SSH_KEY` | production droplet IP / its deploy private key. No protection rules — see the promote section above |

`production` is the only environment. If Settings → Environments still lists
any other, remove it — an unused environment holds SSH credentials for a host
that no longer answers.

`DEPLOY_HOST` and `DEPLOY_SSH_KEY` are **environment** secrets rather than
repository secrets: that keeps them out of reach of any workflow that does not
declare `environment: production`. Mint a deploy keypair separate from your
personal key so it can be revoked alone:

```sh
ssh-keygen -t ed25519 -N '' -f ~/.ssh/rtj_deploy_prod -C rtj-deploy-prod
ssh-copy-id -i ~/.ssh/rtj_deploy_prod.pub root@<PROD_IP>
```

### Rollback

Redeploy a known-good SHA — the images are still in GHCR. Normally: **Actions
→ Promote to production → Run workflow** with the older SHA, which runs the
same checks as any promote. By hand, if Actions is unavailable:

```sh
ssh root@<droplet-ip> /root/r_trading_journal/scripts/deploy.sh <good-sha> prod
```

**This rolls back the images, not the configuration** — see the skew note
below, which applies to every promote, not only to rollbacks.

**A rollback past the retention window re-pulls instead of starting instantly.**
Since the image-retention change the droplet keeps the images of only the newest 3 deployed tags
(§7e-i), so an older SHA is fetched from GHCR again — a few minutes, not a
failure. What this does remove is an accidental second copy of the artifact:
**GHCR is now the only place old images exist.** If a package retention policy
is ever enabled on those GHCR packages, a rollback to a deleted tag becomes a
rebuild, not a pull.

This also does **not** roll back database migrations. A migration that must be
undone needs the §7 backup restore — which is why §8a asks you to rehearse a
migration before you release it.

### Accepted residual: config comes from main's head, images from the SHA

`deploy.sh` runs `git pull --ff-only`, so `docker-compose.yml`, the `Caddyfile`
and the script itself come from whatever `main` points at **now** — while the
containers run the images tagged `<sha>`. **They routinely diverge**:
releasing `<sha>` after `main` has moved on is the normal case, not a rollback
edge, so production gets newer infrastructure config against older application
images.

Usually harmless — compose and Caddy changes are normally backward-compatible
with an older image — but not always: a compose change that renames a service,
adds a required env var, or changes a port expects the image that shipped with
it. Both sides now say so out loud: the promote run emits a warning naming both
commits, and `deploy.sh` prints the droplet's actual head whenever it differs
from the tag. **Before promoting a SHA that is not `main`'s head, read the
commit range for compose / Caddyfile / `deploy.sh` changes.** Pinning config to
the deployed SHA was rejected: `deploy.sh` would have to check out an older
copy of *itself* mid-run, which is the self-rewrite hazard its brace-group
wrapper exists to survive.

### Accepted residual: tags are mutable

Both deploys address images by tag (`<sha>`), not by digest. Re-running the
Deploy workflow for a commit rebuilds and overwrites those tags, and builds are
not bit-reproducible (base-image drift, dependency resolution). So if you
re-run a build **between reading a Deploy run and promoting that SHA**,
production will pull bytes you never inspected, with no signal that anything
changed. Pinning digests end-to-end would remove this; it is not worth
the machinery for a single-operator project. Practical rule: do not re-run a
build for a SHA you are about to promote — promote first, then re-run if you
still need to.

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
incident), and per `CLAUDE.md` an applied migration must never be edited
afterwards — a half-applied rehearsal on the dev DB creates exactly the
checksum drift `npm run verify:migration-checksums` exists to catch.

If you would rather not do this by hand every time, the alternatives are to
script this block, or to run a second environment that rehearses it for you
(§8 "Why there is no staging" lists what adding one back would involve). Neither is done today: it
is a manual step, deliberately written down rather than remembered.
