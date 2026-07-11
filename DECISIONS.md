# Architecture Decision Records

Short, indexed log of non-obvious, hard-to-reverse technical decisions taken
in this project. Each entry captures **what was chosen, why, and what was
rejected** so a future maintainer (or AI session) can find the reasoning in
one hop instead of re-reading hundreds of lines of design narrative.

**Format per entry:** Status · Context · Decision · Consequences · Alternatives rejected.
**Status values:** *Accepted* (current), *Superseded by ADR-N* (no longer in
force, kept for history).

Entries are roughly chronological. When a decision is reversed, do **not**
delete the old entry — mark it `Superseded by ADR-N` and add the new ADR.

---

## ADR-01 — Windowed-return baseline is prior-day close, never the window's first day

- **Status:** Accepted (2026-05-19, Phase 6 sub-commit 1).
- **Context:** `ytdReturn` (and any future period return: 14-day, MTD, daily)
  needs an opening NAV to anchor the XIRR series. First attempt used a
  `≥ 2 Jan` cutoff to avoid double-counting 1-Jan flows — a "dirty workaround".
- **Decision:** The baseline NAV for any window `[D, now]` is the close of
  day `D − 1`, not a snapshot of day `D` with adjustments. A `getNavOnDate(D)`
  sweep already folds every event with `day ≤ D`, so using day `D` itself
  double-counts that day's flows.
- **Consequences:** No special-case logic at window boundaries; the invariant
  binds every future period return uniformly. Documented in `CLAUDE.md`
  (`ytdReturn` bullet) and `HISTORICAL_DATA_DESIGN.md` §6.4.
- **Rejected:** `≥ 2 Jan` cutoff (band-aid that does not generalise to other
  windows).

## ADR-02 — De-annualised XIRR (Method A) for non-annualised period returns

- **Status:** Accepted (2026-05-19, Phase 6 sub-commits 2+3).
- **Context:** `ytdReturn` and `pnlSinceInceptionReturn` are
  **non-annualised** (the actual fraction earned over the window), but the
  underlying solver (`calculateXirr`) returns an **annualised** rate. Two
  approaches: (A) solve standard XIRR, then `(1 + r)^(days/365) − 1`; (B)
  Modified Dietz weighting.
- **Decision:** Method A. Both produce the same number at full-year windows;
  Method A captures intra-period compounding more accurately for short
  windows and reuses the existing solver verbatim.
- **Consequences:** Late flows are non-dilutive natively (XIRR's exponential
  discounting handles it — no Modified-Dietz weighting needed). Same
  fallbacks as `xirr` apply (gap → "0", total loss → −100).
- **Rejected:** Modified Dietz (Method B) — implemented transiently then
  replaced per user preference. Would have required a parallel weighting
  pipeline.

## ADR-03 — `totalPnl` is NAV-identity, not per-event accumulation

- **Status:** Accepted (2026-05-20, Phase 6 sub-commit 4). Replaces ADR-03-old
  (the per-event form, never numbered).
- **Context:** Original `totalPnl = Σ position.totalPnl × FX_today + Σ
  (PROFIT − COST) × FX_today` was structurally incomplete in multi-currency
  portfolios. Worked case: holding a negative USD balance against an HKD
  base while USD/HKD drifts — a real economic FX P&L is reflected in NAV
  but invisible to per-event accumulation.
- **Decision:** `totalPnl = live NAV − Σ lifetime DEPOSIT/WITHDRAWAL at each
  flow's own-date FX`. Same NAV-identity shape `ytdPnl` already uses, just
  over the lifetime window. PROFIT/COST need no explicit term — the
  cash-effect write-hooks already move them into Balance → NAV.
- **Consequences:** Single-currency portfolios are unchanged
  (formulas agree). Multi-currency portfolios now correctly include FX
  revaluation P&L. `totalPnl ≡ ytdPnl` **when every lifetime flow falls
  inside the YTD window** (consistency identity, pinned by tests). The
  identity catches future regressions that would re-introduce per-event
  drift on either side.
- **Rejected:** Keeping the per-event form (loses real economic P&L in
  multi-currency).

## ADR-04 — External flows valued at date-FX, never today's FX

- **Status:** Accepted (2026-05-19, Phase 6 sub-commits 2+3).
- **Context:** `ytdPnl` originally valued YTD external flows at today's FX
  while opening NAV used date-FX. The mismatch stripped real FX P&L on
  deposited capital out of `ytdPnl` and contradicted the date-FX opening
  NAV — visible as a ~30K residual gap.
- **Decision:** Every external flow (DEPOSIT/WITHDRAWAL) is converted to
  base currency at the **historical FX rate on its own date**, sourced from
  `fx_rate_history` via the shared `convertToBaseUsdPivot` helper (the same
  resolver the daily sweep uses). Single source of truth.
- **Consequences:** Per-scope FX gap independence: a missing 2018 EUR rate
  gaps only inception, not YTD. New method `externalFlowsInBaseAtDateFx`
  used by both YTD and lifetime callers.
- **Rejected:** Today's FX (silently dropped real economic P&L); per-window
  separate resolvers (would have drifted out of sync).

## ADR-05 — FX backfill is preemptive over `SUPPORTED_CURRENCIES \ {USD}`

- **Status:** Accepted (2026-05-22, Phase 6 sub-commit 5b').
- **Context:** First attempt was demand-driven: `FxBackfiller.discoverKeys`
  ran 5 `DISTINCT` scans across Position / Balance / Cashflow / FXConversion
  / RecurringCashflow to find currencies actually in use. Worked for
  established users but left a UX hole: "first cashflow in a never-used
  currency waits up to 6 h before the dashboard un-gaps", and required
  prime-on-create hooks on every cashflow / FX-conversion path to close it.
- **Decision:** Return the full `SUPPORTED_CURRENCIES \ {USD}` set
  unconditionally. Storage cost is trivial (~200 KB compressed per deploy
  for all 7 non-USD currencies × 25 yr); provider load is 7 Frankfurter
  calls (no API key, no rate limit, all 8 supported currencies are
  ECB-published).
- **Consequences:** A brand-new portfolio gets full FX history populated
  after the first `BackfillService` tick. No cashflow-introduced "new
  currency" gap ever exists. Only STOCK tickers and crypto-ids are
  genuinely new-symbol-introducing entities that need per-create priming.
  `SUPPORTED_CURRENCIES` additions must be Frankfurter-supported
  (ECB-published) — else the rate-limited Alpha Vantage fallback fires
  for every history fetch.
- **Rejected:** Demand-driven priming (required hooks on every
  cashflow/FX-conversion path; brittle).

## ADR-06 — Gap-never-fabricate-0 policy for missing facts

- **Status:** Accepted (2026-05-18, Phase 5 / `HISTORICAL_DATA_DESIGN.md` §6.3).
- **Context:** When a held position has no price/FX yet (backfill still
  catching up), or when a past contribution cannot be converted to base
  currency for lack of historical FX, the daily NAV/pnl cannot be
  computed honestly.
- **Decision:** Such days are **omitted** from the history response
  (a "gap") rather than reported as 0. Live point metrics that depend on
  unfillable past data fall back to "0" only when documented (e.g.
  `ytdReturn`'s opening-NAV gap) — never silently. A fabricated number
  must never be shown.
- **Consequences:** Front-end renders gaps as discontinuities or empty
  data; the `pending: [...]` field tells users "building price history
  for X…". Self-corrects once backfill fills the gap (since ADR-38:
  the ingestion event evicts NAV snapshots from the earliest affected
  day, so the next read recomputes the healed tail).
- **Rejected:** Reporting 0 for unknown values (misleads users into
  thinking the portfolio was flat); interpolation (invents data).

## ADR-07 — Cashflow P&L semantics: PROFIT/COST included, DEPOSIT/WITHDRAWAL excluded

- **Status:** Accepted (2026-05-20, codified in Phase 6 sub-commit 4 docs).
- **Context:** Four cashflow types exist (DEPOSIT, WITHDRAWAL, COST,
  PROFIT). The earlier per-event `totalPnl` formula treated them
  inconsistently across scopes.
- **Decision:** `DEPOSIT` / `WITHDRAWAL` are **external capital** (investor
  money in/out) — they change NAV but are **excluded from P&L** (they are
  the contribution baseline). `PROFIT` / `COST` are **realised P&L events**
  — they move NAV and are **included in P&L** (not netted out). This
  is consistent across `totalPnl`, `ytdPnl`, the historical `pnl` curve,
  and the live `xirr` series.
- **Consequences:** PROFIT/COST are absorbed into NAV via the cash-effect
  write-hooks; the P&L formulas don't need an explicit PROFIT/COST term.
  The split is exactly why PROFIT/COST is a distinct cashflow type from
  DEPOSIT/WITHDRAWAL.

## ADR-08 — Decimal end-to-end, no IEEE-754 floats

- **Status:** Accepted (early in project history; cross-cutting convention #9).
- **Context:** Financial calculations on `number` lose precision (0.1 + 0.2
  ≠ 0.3). Every monetary or quantity field must survive arithmetic
  without rounding drift.
- **Decision:** Postgres columns are `numeric(65,30)`; wire format is JSON
  **string**; backend operates on Prisma `Decimal`; frontend operates on
  `decimal.js` `Decimal` (precision 50, ROUND_HALF_UP). Parse-on-ingress at
  the TanStack Query boundary; serialise-on-egress via `.toFixed()`.
  Backend DTOs validate via `@IsDecimalString()`. Form inputs use
  `<DecimalInput>` (type="text", inputMode="decimal"), never
  `<Input type="number">`. `.toNumber()` only at Recharts boundaries.
- **Consequences:** No silent rounding drift anywhere. Slightly more
  verbose at the form layer.

## ADR-09 — Soft-delete only for user-initiated removes

- **Status:** Accepted (early in project history; cross-cutting convention #13).
- **Context:** Audit needs and "restore deleted record" affordances require
  rows survive deletion.
- **Decision:** Every user-facing delete sets `deletedAt = NOW()` instead
  of issuing `DELETE`. Cascading deletes (e.g. Position → Transactions)
  follow the same rule and **must be implemented in app code** — Prisma's
  `onDelete: Cascade` does not fire on soft-delete. Every read filters
  `deletedAt: null` **explicitly** (no Prisma middleware magic — the filter
  must be greppable so AI edits stay correct).
- **Consequences:** Write hooks still run on soft-delete (Balance reversal,
  denormalized-column recompute). Hard `DELETE` is reserved for schema
  migrations, test fixtures, and internal cleanup — anything not initiated
  by an authenticated user.

## ADR-10 — Single-instance backfill claim, atomic-claim deferred

- **Status:** Accepted (2026-05-18, Phase 2 sub-commit 1).
- **Context:** `BackfillService.processBatch` claims via `findMany` then a
  separate `IN_PROGRESS` write — not atomic. Two app instances could
  double-process a key.
- **Decision:** Accept the race at current scale. The deploy is a single
  Droplet (DEPLOY.md), same-instance overlap is blocked by `isProcessing`,
  and all fact writes are idempotent upserts — worst case is wasted
  provider calls, never corruption. The atomic `UPDATE ... WHERE
  status=PENDING RETURNING` upgrade path is documented and deferred to
  the moment we run >1 API instance.
- **Consequences:** Cannot scale horizontally without the atomic-claim
  refactor. TODO.md tracks the upgrade path.
- **Rejected:** Implementing atomic claim now (premature for
  single-instance scale).

## ADR-11 — Best-effort sync warm-up on position-create, never hard-fail

- **Status:** Accepted (2026-05-22, Phase 6 sub-commit 5c).
- **Context:** A new ticker / crypto-id introduces a key whose history
  takes up to one 6-hour `BackfillService` tick to fetch (and *days* for
  STOCK during US market hours behind the off-hours gate). The dashboard
  would render "building history" for hours after a perfectly normal
  position create.
- **Decision:** Three-part design (§6.6 of `HISTORICAL_DATA_DESIGN.md`):
  (1) `BackfillService.primeKey` enqueues + dispatches the fetch
  immediately, bypassing the off-hours gate; (2) `GET /portfolio/nav/history`
  returns `pending: [...]` so the UI can show "building history for X…";
  (3) the create path passes `{ syncTimeoutMs: 3000 }` to await the
  dispatch for up to 3 s — wins render the curve immediately, losses fall
  back silently to the async-in-background path. **Never extends caller
  latency past the budget; never surfaces provider errors on the write
  path; position is already persisted before priming runs.**
- **Consequences:** Healthy provider → instant curve. Degraded provider →
  brief "building history" badge instead of multi-hour wait. The write
  path remains hard-fail-free regardless of provider state.
- **Rejected:** Synchronous hard-fetch on create (provider outage would
  block position-create); pure async only (multi-hour first-curve UX).

## ADR-12 — TimescaleDB extension on the existing Postgres vs a separate TSDB

- **Status:** Accepted (2026-05-17, Phase 0 of historical-data work).
- **Context:** Time-series price/FX history needs partitioning, fast range
  scans, and (eventually) continuous aggregates. Options: TimescaleDB
  extension on the existing Postgres; a dedicated TSDB (InfluxDB /
  QuestDB / ClickHouse); plain Postgres partitioning.
- **Decision:** TimescaleDB on the existing Postgres. Hypertables and
  continuous aggregates handle partitioning and rollups natively; no new
  operational store; same connection pool / migration tooling.
- **Consequences:** Docker image becomes `timescale/timescaledb` (already
  set in `docker-compose.yml`). Local dev DB **must also** be a Timescale
  image — bare `postgres` fails `migrate dev`'s shadow-DB replay of the
  hypertable migration. See ADR-16 for the Prisma↔hypertable index caveat.
- **Rejected:** Separate TSDB (operational overhead, dual-write
  consistency); plain Postgres partitioning (manual, no continuous
  aggregates).

## ADR-13a — Single-pass NAV sweep over a merged event timeline

- **Status:** Accepted (2026-05-18, Phase 5).
- **Context:** The equity curve (`GET /portfolio/nav/history`) and the
  prior-year-end opening NAV used by `ytdReturn` both need the portfolio's
  NAV on a chosen date. Two read paths could each have their own
  implementation, but that risks drift between "today's NAV" and "NAV at
  day D" producing inconsistent numbers across endpoints.
- **Decision:** A single pure function (`calculators/nav-sweep.ts`) walks
  every transaction / cashflow / FX-conversion / split for the portfolio
  in chronological order, applying each event's NAV effect in turn. The
  daily-curve caller emits a point per day; the `getNavOnDate(D)` caller
  stops at day `D`. Same code, same event ordering, same gap rules — by
  construction the two read paths cannot disagree.
- **Consequences:** All windowed-return baselines (ADR-01), date-FX flow
  valuation (ADR-04), gap-never-fabricate-0 (ADR-06), and the
  PROFIT/COST P&L semantics (ADR-07) live in one calculator, not
  duplicated across endpoints. Adding a future window (MTD, 14-day,
  daily delta P&L) is a new caller, not new sweep logic.
- **Rejected:** Per-endpoint NAV computations (drift risk); materialising
  a daily NAV snapshot table (extra write path; cache invalidation is
  harder than per-request recomputation at current scale).

## ADR-13b — Redis cache key embeds mutation + per-key fact watermarks

- **Status:** ~~Accepted (2026-05-18, Phase 5).~~ **SUPERSEDED by ADR-38 (2026-06-10)** — the Redis version-keyed nav cache (and the `mutationVersion`/`factVersion` machinery) was removed in favour of the persistent date-scoped `nav_snapshot` store. Kept for history.
- **Context:** The NAV sweep is the most expensive read path in the app
  (full event timeline per request). Caching it in Redis is necessary at
  the 100-concurrent-user target. But the result depends on **both** the
  portfolio's mutations (a new transaction must invalidate) **and** the
  fact tables (a backfill completing for a held ticker must invalidate
  so the previously-gapped day re-renders correctly).
- **Decision:** Cache keys (`navhist:…` / `navday:…`) embed two version
  components: (1) the portfolio's most recent `updatedAt` across all
  mutating tables (`Transaction`, `Cashflow`, `FXConversion`, `Position`
  — `@updatedAt` columns ensure precision); (2) a fact watermark
  composed from `backfill_state` rows for every key the portfolio
  depends on (positions' canonicalSymbol/ticker, crypto-ids, FX
  currencies). When either component shifts, the key changes, so the
  next read recomputes — no explicit invalidation API needed.
- **Consequences:** §6.3 gap policy is **self-correcting**: a day that
  rendered as a gap (because price/FX was missing) automatically
  re-renders correctly once the backfill watermark advances. No "remember
  what was gapped" state to maintain. Cache hits skip the Postgres
  portfolio read entirely; cache misses pay one sweep. Trade-off: on a
  hot write path the cache turns over fast — acceptable, the sweep is
  fast enough at current scale. The latent gap that `factVersion` does
  not yet include the portfolio's base currency is documented in TODO.md.
- **Rejected:** Write-time invalidation via pub-sub (cache stays in sync
  with one source of truth — `updatedAt` + `backfill_state` — instead of
  fanning invalidation events to every cache shard).

## ADR-13 — Yahoo `chart` API for stock history (bars + splits + tz in one call)

- **Status:** Accepted (2026-05-18, Phase 2 sub-commit 2).
- **Context:** Stock-history backfill needs daily closes, corporate-action
  splits, and exchange-local dates. Multiple providers and endpoints could
  supply these separately.
- **Decision:** `YahooProvider.getDailyHistory` uses a single
  `v8/finance/chart?interval=1d&events=split` call that returns bars,
  splits, and `meta.gmtoffset` (exchange tz) in one response. Reuses the
  same Yahoo concurrency limiter as the live refresh.
- **Consequences:** One provider, one round trip per ticker per backfill
  run. Exchange-local dates via `gmtoffset` (no separate tz lookup).
  Yahoo is keyless — no rate-limit budget to manage.
- **Rejected:** Splitting bars / splits / tz across separate provider
  calls (3× round trips, harder to keep aligned).

## ADR-14 — `@nestjs/event-emitter` decoupling for split→position recompute

- **Status:** Accepted (2026-05-18, Phase 4).
- **Context:** After ingesting a corporate-action split,
  `StockBackfiller` had to trigger `PortfolioService.recomputePositionDenormalized`
  on every affected position. A direct call would force
  `historical-data` to import `portfolio` — the lower-level data layer
  reaching up into a higher-level domain module, the wrong direction.
- **Decision:** `historical-data` emits `historical.split.ingested` via
  `@nestjs/event-emitter`. A new `portfolio/SplitIngestionListener`
  consumes via `@OnEvent`. Event contract lives in
  `historical-data/events.ts`; the listener imports the contract, not the
  reverse.
- **Consequences:** No `historical-data → portfolio` import — the
  module graph stays acyclic. `EventEmitterModule.forRoot()` is now in
  `AppModule`. Listeners must wrap their bodies in try/catch — the
  emitter does not await async `@OnEvent` handlers, so an unguarded
  rejection becomes unhandled. Listener tests pin this.
- **Rejected:** Direct service call (wrong dependency direction);
  injected callback pattern (more boilerplate than events).

## ADR-15 — Provider values carried as decimal strings end-to-end

- **Status:** Accepted (2026-05-18, Phase 2 sub-commit 2).
- **Context:** Upstream price/FX providers return values as JSON numbers
  or strings. Naive ingest would bind them as JS `number` → lose
  precision → break the decimal contract (ADR-08).
- **Decision:** Every provider's price / rate / split-ratio is normalised
  to a **plain decimal string** at the provider boundary (string
  providers pass through verbatim; number providers normalise via
  `Prisma.Decimal.toFixed()`; split ratios via exact `Decimal.div`).
  Raw-SQL upserts cast the bound string `::numeric` (Postgres will not
  implicitly coerce `text → numeric` in `INSERT` context).
- **Consequences:** Zero IEEE-754 in the provider → DB pipeline. The
  cast is **required** — a missing `::numeric` would either fail the
  insert or silently store text. Documented in `MARKET_DATA.md`.

## ADR-16 — Prisma must declare hypertable date indexes to prevent drift-drop

- **Status:** Accepted (2026-05-18, Phase 5).
- **Context:** TimescaleDB's `create_hypertable()` auto-creates a `(date
  DESC)` index on each time-series table. Prisma's introspection does not
  see this index — so `prisma migrate dev` generates a `DROP INDEX` for
  every hypertable on the next schema change, and production
  `migrate deploy` would drop the index Timescale relies on for
  range scans.
- **Decision:** The three `*_history` Prisma models declare
  `@@index([date(sort: Desc)])` explicitly, matching the index Timescale
  creates. This stops the drift-drop.
- **Consequences:** Do **not** remove this `@@index` declaration. Local
  dev DB must be a `timescale/timescaledb` image (e.g. `2.17.2-pg17`) —
  bare `postgres` fails `migrate dev`'s shadow replay of the hypertable
  migration. See ADR-12 for the broader TimescaleDB rationale.
- **Amendment (2026-06-15) — partial indexes can't use the declare-in-schema
  fix, so they get an automated guard instead.** The hypertable `(date DESC)`
  index above is expressible in the schema (`@@index`), so declaring it stops
  the drift-drop. **Partial** indexes (`CREATE [UNIQUE] INDEX ... WHERE ...`)
  are NOT expressible in Prisma at all, so they live only in raw migration SQL
  and stay invisible to the schema — the same `migrate dev` drift-drop risk with
  no declare-it fix available. There is a growing family of them (closed/open
  position sort indexes, one-active-OTP, the single-WIP import guard, the
  pending-name stock backfill index). Rather than rely on a per-index comment +
  human memory, `r_trading_journal_backend/prisma/partial-index-guard.sql` is a
  **bidirectional registry**: it fails (RAISE EXCEPTION → non-zero psql exit) if
  any registered partial index is **missing** (a drift-drop) OR if the DB has a
  partial index **not registered** (forces a newly-added one to be registered,
  so the list can't silently rot). It runs in the parent repo's integration-
  smoke CI against the freshly-`migrate deploy`d stack (the per-repo backend CI
  has no DB), and locally via `npm run verify:partial-indexes`. Adding a partial
  index ⇒ add its name to that file in the same change.
- **Rejected:** Hand-written migration patching after each `migrate dev`
  (brittle, easy to forget); a denormalized nullable "active key" column + plain
  `@@unique` to model the single-WIP rule in Prisma (works for that one index
  but doesn't generalise to the expression/partial indexes, and denormalises a
  status the predicate already derives — the guard covers the whole class).

## ADR-17 — Production-build determinism: drop `tsbuildinfo`, fix `dist/main.js` path

- **Status:** Accepted (2026-05-12; codified in DEPLOY.md).
- **Context:** Docker image builds were intermittently shipping with a
  stale or missing `dist/main.js`, causing the container to crash on boot
  with `Cannot find module dist/main`. Two root causes interacted:
  (1) a developer's local incremental `tsbuildinfo` poisoned the image
  build (Docker layer cached the stale entry); (2) `nest build` /
  `nest start --watch` `deleteOutDir`'s `dist/` first, so any retained
  `tsbuildinfo` made `tsc` emit nothing afterwards.
- **Decision:** (a) `*.tsbuildinfo` is in `.dockerignore` so the image
  build always starts with a clean incremental cache; (b) backend
  `tsconfig.json` **drops `incremental`** entirely so `tsc` always
  re-emits; (c) build output is deterministically `dist/main.js` via
  `tsconfig.build.json` `rootDir` / `include`; (d) `start:prod`, the
  entrypoint, and that config are kept in agreement.
- **Consequences:** Slightly slower incremental dev builds (no
  `tsbuildinfo` reuse — acceptable, full build is ~5 s). The image build
  is now reproducible regardless of host state.
- **Rejected:** Relying on developer hygiene to clean `tsbuildinfo`
  (failed in practice).

## ADR-18 — `UserIdentity` is hard-deleted on unlink (intentional exception to the soft-delete convention)

- **Status:** Accepted (2026-05-25, Google sign-in feature).
- **Context:** `CLAUDE.md` §12 mandates soft-delete for every
  user-owned entity. `UserIdentity` rows (which bind a User to an
  external identity provider such as Google) are hard-deleted via
  `prisma.userIdentity.deleteMany` in
  `GoogleAuthService.unlinkFromUser`. Without this ADR a future reader
  would correctly notice the divergence and either "fix" it by adding
  `deletedAt` (adding speculative complexity) or quietly start
  hard-deleting other entities (silently eroding the convention).
- **Decision:** `UserIdentity` is treated as a credential binding, not
  user content. Hard-delete is the correct semantic — the same way a
  session record would be — because (a) nothing in the schema
  references `UserIdentity` rows historically (unlike Position →
  Transaction where soft-delete preserves resolvability), and (b) the
  recovery path for an accidental unlink is re-linking via
  `POST /auth/google/link`, not "restore the deleted row".
- **Consequences:** No `deletedAt` column on `UserIdentity`; reads do
  not need a `deletedAt: null` filter. Re-link creates a fresh row.
  An unlink leaves no audit trace in the DB; if audit history of
  provider links ever becomes a product requirement, revisit by adding
  `deletedAt` + history-aware reads rather than re-using this row.
- **Rejected:** (a) Adding `deletedAt` to `UserIdentity` for convention
  uniformity — speculative complexity that today serves no user, no
  query, and no recovery path. (b) Silent hard-delete without an ADR —
  the convention divergence has to be discoverable.

## ADR-19 — `POST /auth/login` deliberately leaks "this account uses Google sign-in"

- **Status:** Accepted (2026-05-25, Google sign-in feature).
- **Context:** When the matched user has `password IS NULL` (i.e. they
  signed up via Google and have not set a local password),
  `POST /auth/login` returns 401 with a structured body
  `{ code: 'USE_GOOGLE_LOGIN' }` so the web client can show "Sign in
  with Google" instead of a misleading "wrong password" message. This
  discloses two facts to a probing attacker: (1) the email is
  registered, and (2) the account is federated-only. The asymmetry
  matters because `POST /auth/forgot-password` was *specifically* built
  to avoid enumeration (always returns 204).
- **Decision:** Accept the leak. The UX requirement ("redirect Google
  users to the right flow") is concrete and user-visible; the
  enumeration risk is abstract and low-impact for this app's threat
  model (personal trading-journal data, not money movement). Mitigation
  is the existing throttle (10/min and 30/15min per IP on
  `/auth/login`).
- **Consequences:** Login is asymmetric with forgot-password by
  design. Future endpoints touching the same surface (e.g. an SSO
  discovery probe) should follow the same explicit decision —
  document, don't drift. If the app ever holds higher-value data or
  observes credential-stuffing in logs, revisit and consider
  device-bound hint cookies (see "Rejected" below).
- **Rejected:** (a) Returning generic 401 and surfacing the hint only
  after a successful Google sign-in attempt — user gets stuck on the
  login page with no path forward, much worse UX. (b) Device-bound
  cookie that shows the hint only on browsers that have previously
  succeeded with Google — medium implementation cost, breaks for users
  on a new device, deferred until the threat model justifies it.

## ADR-20 — Historical NAV math is universally UTC; `UserSettings.timezone` only affects schedulers + display

- **Status:** Accepted (2026-05-27, user-timezone feature).
- **Context:** Adding a per-user timezone setting was prompted by a
  concrete pain — a HK user's deposit at HKT 2026-01-01 00:00 falls on
  UTC 2025-12-31 16:00 and gets classified as 2025 P&L, not 2026 P&L.
  Two distinct designs were considered: (a) thread `userTz` into
  `nav-sweep`, `getNavOnDate`, YTD anchors, equity-curve buckets, etc.
  so the calendar boundary is per-user; (b) keep all backend math at
  UTC and recommend users default form inputs to a wall-clock far
  enough from local midnight to avoid the boundary case. Option (a) is
  architecturally consistent but at a real UX cost — cache keys must
  fragment per-TZ, year-end "your Dec 31" can use stale market closes
  (a HK Dec 31 23:59 = UTC 15:59 misses the Dec 31 NY close at UTC
  21:00), and three concerns (flow classification, opening-NAV pricing
  cutoff, recurring scheduler) end up in tension that no single
  instant can resolve.
- **Decision:** All historical NAV math (`nav-sweep`, `getNavOnDate`,
  YTD opening anchor, equity-curve daily bucketing, date-FX flow
  classification) uses a **single universal `UTC 00:00` cutoff**.
  `UserSettings.timezone` affects only (a) the recurring-cashflow /
  recurring-FX-conversion schedulers — so "monthly at 09:00 local"
  honours wall-clock across DST; (b) the `currentYear` value returned
  by `GET /portfolio/nav` so the web UI labels YTD cards in lock-step
  with the boundary the math uses; (c) frontend display / form-input
  rendering (handled in the web bundle). The form picker defaults to a
  local time comfortably after UTC midnight (09:00 local for most TZs,
  and a tooltip on year-end inputs) so the boundary case rarely fires.
- **Invariant:** Should this cutoff ever become user-configurable (a
  future "use NY close as my day cutoff" setting), **chart cutoff +
  YTD year boundary + 'today' boundary all move together** — a single
  parameter, no per-aggregation knob. Diverging them creates an
  irreconcilable UX (the chart's "Dec 31" point would disagree with
  the YTD opening anchor). The seam is isolated to `nav-sweep` and
  `getNavOnDate`; a future refactor is local.
- **Consequences:** No per-user cache fragmentation on
  `GET /portfolio/nav/history`. The dashboard NAV card stays live via
  Redis while the chart is a settled-historical view. A HK user
  inputting "Jan 1 00:00 HKT" still mis-classifies as 2025; the
  documented mitigation is the form default + tooltip ("year/day
  boundaries follow UTC; use the default time or later").
- **Rejected:** Two-axis design (separate flow-classification cutoff
  and price-valuation cutoff) — internally consistent but more code
  for marginal gain that only matters at year-end for asymmetric
  users. Plumbing a `dailyCutoffMinutes` parameter through
  `nav-sweep` / `getNavOnDate` "for future use" — speculative
  abstraction with no consumer or test bite; the future refactor is
  small enough to do at the point of need.

## ADR-21 — Date-FX rule clarification: "flow's own date" = UTC calendar date

- **Status:** Accepted (2026-05-27, clarification of ADR-04 under
  ADR-20).
- **Context:** ADR-04 established that external flows are valued at
  their own-date FX. With `UserSettings.timezone` in the picture, the
  phrase "own date" needed an explicit anchor.
- **Decision:** "Flow's own date" = the **UTC calendar date** of the
  flow's `occurredAt` instant. The FX lookup is `fxRateHistoryAt(USD,
  asOf=<UTC date of flow>)`. This is consistent with ADR-20's "all
  historical math is UTC" invariant.
- **Consequences:** A HK user's HKT 2026-01-01 00:00 deposit (= UTC
  2025-12-31 16:00) is valued at the Dec 31 USD/HKD rate, not the
  Jan 1 rate. For a `09:00 local` form default the flow lands at UTC
  ~01:00 of the local-picked date and uses that local-date's FX —
  matching user intent. The boundary mismatch is the same one ADR-20
  documents for year classification; the mitigation is identical.
- **Rejected:** "Own date" = user-TZ calendar date — would have
  required per-user FX lookups and a divergence between flow
  classification (always user-TZ) and FX rate (which IANA-tz-day
  doesn't even map cleanly to ECB's UTC trading-day FX rates anyway).

## ADR-22 — Benchmark % comparison is currency-agnostic; benchmark prices may lag live by one trading day

- **Status:** Accepted (2026-05-28). **Amended 2026-05-29 by ADR-23:**
  decision point 3 below originally keyed BTC/ETH benchmark history to
  deterministic seeded `CryptoAsset` ids
  (`crypto_benchmark_btc`/`_eth`). Those seeded rows are GONE — crypto
  benchmarks now resolve to the canonical symbol row's UUID at runtime
  (`CryptoAsset.symbol` is unique). Read point 3 as "resolved by symbol,"
  not "seeded id." **Superseded in part 2026-05-30 by ADR-25:** decision
  point 2 ("window-end lags by one trading day") and the matching
  "Rejected: hitting the live Redis cache" no longer hold — the open
  window-end now reads the live benchmark price (historical fallback on
  miss). Point 1 (currency invariance) and point 3 (unconditional
  backfill) stand.
- **Context:** Each position can carry an optional `benchmark` (one of
  the whitelisted tickers in `src/common/benchmarks.ts`). The frontend
  renders a "your position vs benchmark" comparison from
  `benchmarkPriceAtEntry` and `benchmarkPriceAtWindowEnd` returned on
  `GET /positions/open` and `GET /positions/closed`. Two cross-cutting
  questions had to be settled before wiring: how to handle
  benchmark-vs-position currency mismatch, and how fresh the
  "window-end = now" benchmark price needs to be.
- **Decision:**
  1. **Currency invariance.** The frontend always compares as a
     **unit-less % return** — `(priceAtWindowEnd − priceAtEntry) ÷
     priceAtEntry`. That ratio is dimensionless, so a USD-denominated
     SPY benchmark price is directly comparable to an HKD-denominated
     `2828.HK` position price; no FX conversion of benchmark prices
     happens server-side. Benchmark prices are returned in the
     benchmark's native currency (typically USD).
  2. **Window-end staleness.** For open positions the window end is
     "now", but the benchmark price comes from the latest available
     row in `*_price_history` (populated by the daily UTC 00:02
     backfill cron — see ADR-20 for the universal-UTC math
     invariant). The benchmark can therefore lag the user's own live
     position price by up to one trading day. Accepted as a
     reference-data trade-off.
  3. **Backfill is unconditional.** The benchmark whitelist is folded
     into `StockBackfiller.discoverKeys()` and
     `CryptoBackfiller.discoverKeys()` so the daily cron seeds full
     history regardless of holdings. BTC/ETH are keyed by
     deterministic seeded `CryptoAsset` ids
     (`crypto_benchmark_btc`, `crypto_benchmark_eth`).
- **Consequences:** One simple frontend formula; no FX dependency on
  the position-vs-benchmark code path; benchmark price-history grows
  by the per-symbol cost of the daily cron whether or not anyone
  holds the benchmark. The window-end staleness is invisible for
  weekend / off-hours sessions and is at most one trading day
  intra-session.
- **Rejected:** Server-side FX conversion of the benchmark price into
  the position's currency — adds an FX hop and a failure mode
  (`FX_RATES_UNAVAILABLE` on a metric that is intrinsically dimensionless).
  Hitting the live `MarketDataService` Redis cache for benchmark
  current prices — would tie the position-vs-benchmark feature to the
  Finnhub watchlist refresh path, which today only tracks user
  holdings; the daily-close lag is acceptable for a reference
  indicator. Per-user backfill only on the symbols held by that user
  — would force a backfill window every time someone *first* opted a
  position into a benchmark, producing a "building history" gap right
  when the user wants to see the comparison.

## ADR-23 — CryptoAsset identity is the symbol (highest market-cap rank wins)

- **Status:** Accepted (2026-05-29). Supersedes the
  `(network, contractAddress)` uniqueness intent of ADR-12-era schema.
- **Context:** `CryptoAsset` had `@@unique([network, contractAddress])`,
  but the CoinGecko refresh writes both columns NULL for every coin, and
  Postgres treats `(NULL, NULL)` as distinct from another `(NULL, NULL)`
  — so the constraint never fired and nothing enforced one-row-per-asset.
  This let the benchmark feature seed a SECOND "Bitcoin" row
  (`crypto_benchmark_btc`) alongside any user-held BTC, producing two
  parallel BTC price-history series for the same underlying asset. The
  field consultant's framing: what we price is "the agreed market price
  for a token," not a specific chain deployment — tokens can migrate
  contracts while remaining the same tradeable asset. So the natural
  identity is the **symbol**, disambiguated to the single meaningful
  (highest market-cap-rank) asset.
- **Decision:** `CryptoAsset.symbol` is `@unique` — exactly one row per
  symbol, the highest-market-cap-rank coin for that symbol. The daily
  CoinGecko ranked-feed upsert: (a) dedupes the batch by symbol keeping
  the best rank; (b) `ON CONFLICT (symbol) DO UPDATE ... WHERE` only
  overwrites when the stored rank is NULL or the incoming rank is
  `<=` the stored rank — a lower-rank impostor sharing a symbol can never
  clobber the canonical row. `<=` (not `<`) lets the SAME canonical coin
  refresh its data on a steady-state re-sync; a different coin can only
  reach an equal/better rank via a genuine market reshuffle (CoinGecko
  ranks are globally unique within one feed). Benchmarks resolve to the
  canonical symbol row's id at runtime (no seeded ids).
- **Consequences:** One price-history series per symbol. Benchmarks and
  user positions on the same symbol share the canonical row. A user
  cannot track a low-rank token whose symbol collides with a high-rank
  one — they get the canonical; acceptable for a ranked-picker journal.
- **Accepted edge case (rank-flip):** if coin B genuinely overtakes coin
  A in market-cap rank for a shared symbol across syncs, the canonical
  row for that symbol switches from A to B — silently changing what a
  position holding that symbol tracks. Vanishingly rare for the symbols a
  trading journal cares about; the documented mitigation is "rename /
  replacement → user closes and reopens the position." The upsert's
  keep-one-CoinGecko-mapping DELETE reconciles the provider mapping on
  the same sync the flip happens.
- **Rejected:** `(network, symbol)` or `(network, publicKey)` — still
  leaves L1 natives at NULL on the second column (same Postgres
  NULL-distinct problem) and conflates "which chain" with "what price,"
  which contradicts the one-price-per-token model. `UNIQUE NULLS NOT
  DISTINCT` / partial unique index on a network column — solves the NULL
  problem but keeps network in the identity, same conflation. Migrating
  the asset-map source to CoinMarketCap (whose per-(platform,symbol)
  model maps cleanly) — rejected because CMC's 15k-credit/month free cap
  is a launch blocker and its free tier forbids commercial use; CoinGecko's
  one-coin-one-aggregated-price model actually fits the one-price-per-token
  assumption better anyway.

## ADR-24 — Provider ids live only in CryptoProviderMapping.providerAssetId, never in our PKs

- **Status:** Accepted (2026-05-29).
- **Context:** `CryptoAsset.id` was `crypto_${md5(coinGeckoId)}` and
  `CryptoProviderMapping.id` was `coingecko_${md5(coinGeckoId)}`. Both
  baked a CoinGecko slug into our primary keys, so "leave CoinGecko" or
  "add a second provider as the asset-map source" would strand the id
  scheme's meaning, and the PK silently encoded a third-party namespace.
- **Decision:** `CryptoAsset.id` and `CryptoProviderMapping.id` are
  neutral DB-generated UUIDs (`gen_random_uuid()` in the migration,
  `randomUUID()` in the upsert). A provider's own identifier is stored
  ONLY in `CryptoProviderMapping.providerAssetId` (with `@@unique([provider,
  providerAssetId])`). Internal code routes by `CryptoAsset.id`
  (FK from `Position.cryptoAssetId`) and resolves provider calls through
  the mapping table.
- **Consequences:** Swapping or adding a market-data provider is a
  mapping-table change, never a PK/data migration. The one-time migration
  regenerated all existing ids and repointed every FK
  (insert-new-uuid → repoint Position/mappings/price-history/backfill_state
  → delete-old) — verified FK-safe and atomic (single migration
  transaction).
- **Rejected:** Keeping the deterministic `md5(coinGeckoId)` ids "because
  they're stable" — stability isn't the issue; provenance is. A neutral
  surrogate with the provider id confined to the mapping table is the
  textbook surrogate-PK + natural-key-in-its-own-table split.

## ADR-25 — Benchmark resolution overhaul: live open window-end, compute-time split adjustment, shared raw-close cache

- **Status:** Accepted (2026-05-30). Supersedes ADR-22 decision point 2
  (window-end staleness) and its "hitting the live Redis cache" rejection.
- **Context:** The position-benchmark % return (`(atWindowEnd − atEntry)
  ÷ atEntry`) had three latent correctness/efficiency gaps. (a) For OPEN
  positions the window-end benchmark price came from the daily-close
  history table while the position's OWN price is live — an asymmetric
  window that systematically mis-stated the comparison during market
  hours (benchmark frozen at yesterday's close, position moving). (b) The
  raw entry close was compared directly to a later close across any
  corporate split in between, so a benchmark that split N-for-1 showed a
  spurious ≈(1−1/N) "return". (c) The benchmark lookup issued its own
  ad-hoc range query with no caching, and the same immutable closes are
  wanted by other historical-price readers (nav-on-date).
- **Decision:**
  1. **Live open window-end.** For OPEN positions the benchmark
     window-end is the LIVE Redis price (`MarketDataService.getBatchPriceDetails`,
     `timeoutMs=0` so a miss is graceful, never a 503), matching the
     position's own live `currentPrice`. On a live miss it falls back to
     the nearest-prior historical close at "now" — a real value, never a
     fabricated 0. CLOSED positions keep the historical close at
     `lastTransactionDate` (the window genuinely ended in the past). This
     requires the benchmark whitelist to be ALWAYS live-refreshed
     regardless of holdings, so the union is folded into
     `StockRefreshService.rebuildQueue` (bare US tickers, USD, Finnhub)
     and `CryptoRefreshService.getUniqueCryptoAssets` (BTC/ETH resolved to
     the canonical `CryptoAsset` id by symbol, ADR-23; unresolved → null,
     graceful).
  2. **Compute-time split adjustment.** `atEntry` is split-adjusted at
     read time (stocks only): `adjustedAtEntry = rawAtEntry ÷
     cumulativeSplitRatio(benchmark, (entryDay, windowEndDay])`, the ratio
     being the product of `StockSplitHistory.ratio` (forward>1, reverse<1;
     renamed from `CorporateAction` by ADR-48) whose `exDate` lies strictly after the entry day and on or
     before the window-end day. Half-open interval: a split on the entry
     day is already in the entry close (excluded); a split on the
     window-end day is in the window-end close (included). Window-end is
     NOT adjusted — adjusting the older price onto the newer post-split
     basis is the single correction needed. Crypto is never adjusted (no
     splits).
  3. **Shared raw-close cache, never mutated.** A new
     `HistoricalPriceCache` (`historical-data/`) does point lookups of RAW
     immutable closes (nearest-prior ≤ a UTC day), Redis-keyed
     `histpx:{STOCK|CRYPTO}:{key}:{day}`, one batched `MGET` per call +
     one range query per asset class on miss. The RAW close is the cached
     fact; the split adjustment in (2) is applied ONLY when computing the
     %, so the cache stays a pure immutable-fact store (this is the
     load-bearing invariant — never bake the adjustment into the cache).
     TTL is age-tiered: settled days (older than `SETTLE_DAYS=4`, sized to
     the 4×/day backfill cron) 30d, recent days 1h, genuine gaps 5min
     (null sentinel `'__GAP__'`, self-healing). `BenchmarkPriceService`
     (`portfolio/`) replaces the old free `fetchBenchmarkPrices` and is
     the cache's first consumer; nav-on-date is the intended next one.
- **Consequences:** The open-position benchmark now moves intraday in
  lock-step with the position; split-affected benchmarks read correctly
  across the event; immutable closes are cached once and reused. The live
  read is a reference indicator, so a momentary cold-cache miss degrades
  to the historical close rather than failing. Operational caveat: a
  multi-day backfill stall for one key can pin a (still-real) older close
  for up to the 30d settled TTL — recovery is a `histpx:*` Redis flush;
  we deliberately do NOT read `BackfillState` per lookup (that DB hit on
  the hot path would defeat the cache).
- **Rejected:** Baking the split adjustment into the stored/cached close
  (breaks immutability — a later-ingested split would force rewriting
  history, and any reader caching the pre-split value would be wrong).
  Reading `BackfillState.latestFilled` per lookup to bound the stale-pin
  window (defeats the cache's purpose). Adjusting the window-end instead
  of the entry (equivalent math but couples the "current" reference to a
  historical event set). Keeping the open window-end on the daily-close
  table for symmetry with closed (the asymmetry vs the position's live
  price is exactly the bug being fixed).

## ADR-26 — Closed-position lifetime aggregates + client-side closed-positions tab

- **Status:** Accepted (2026-06-01).
- **Context:** The redesigned closed-positions table needs, per row,
  Entry price, Exit price, Days held, Return %, and Return (R). The lean
  closed query (ADR-era read-path split) only carried `realisedPnl`: once
  a position is flat its `averageEntryPrice` denormalized column resets to
  0, and there was no exit price, cost basis, or quantity to recover a
  return from. Recomputing per request would reintroduce a calc layer to
  the deliberately-lean closed endpoint.
- **Decision:**
  1. **Three denormalized lifetime columns on `Position`**, maintained by
     the SAME write-hook replay that keeps the other denormalized columns
     (`recomputePositionDenormalized` → `deriveLifetimeAggregates`):
     `lifetimeAvgEntryPrice` / `lifetimeAvgExitPrice` = **split-adjusted**
     volume-weighted average price of the opening / closing legs (**fees
     excluded** — the per-share price expressed in the final post-split
     basis so entry vs exit are comparable across a mid-position split),
     and `openedQuantity` = signed total opened, post-split basis (magnitude
     = cost-basis shares, sign = first opening direction). All nullable; null is a real
     "no legs yet" gap, **never 0**. Surfaced on `GET /positions/closed`
     as `avgEntryPrice` / `avgExitPrice` / `openedQuantity` (decimal
     strings). A one-off idempotent backfill (`npm run
     positions:backfill-aggregates`) populates pre-migration rows by
     replaying through the same write-hook function (single source of
     truth); soft-deleted positions are skipped on purpose (their delete
     path FREEZES denormalized state, so replaying their archived txns
     would wipe it).
  2. **Return % and Return (R) are derived on the FRONTEND** (raw values
     cross the wire, formatting/derivation is the client's job — convention
     15). **Return %** = `realisedPnl ÷ (avgEntryPrice × |openedQuantity|)`
     = return on invested capital: currency-invariant, INCLUDES
     dividends/fees (so it always agrees in sign with the Realized P&L
     column), and **auto-signed for long AND short** with no direction
     flag (realisedPnl carries the sign; the denominator is a positive
     magnitude). **Return (R)** = `realisedPnl(→base) ÷ rValue` where
     `rValue = NAV × R%/100` (the app's existing 1R definition, current
     live NAV) — "P&L ÷ size-of-R," both in base currency. Both render
     `--` (never 0) when an input is missing.
  3. **The closed tab filters/sorts/paginates SERVER-side.** `GET
     /positions/closed` gained `filter` (all/wins/losses → `realisedPnl`
     >0/<0), `dateFrom`/`dateTo` (inclusive UTC-day bounds on
     `lastTransactionDate`), alongside the existing `search` + `sortBy`
     (`entryDate | lastTransactionDate | realisedPnl`) + pagination. The web
     tab sends all of these as query params (search debounced; the picker
     preset resolved to dates client-side via `presetToDateRange`) and
     renders one page. **Days + Return % are NOT sortable** (client-derived,
     would need the full set). The benchmark column is dropped, so the closed
     query no longer computes per-page benchmark prices.
     **Superseded the original client-side approach (2026-06-01):** the first
     cut loaded the FULL set and filtered/sorted client-side
     (`getAllClosedPositions` paging at the 200 `@Max`). The owner flagged
     this doesn't scale — a heavy user can have >100k closed positions — so
     it moved server-side. A wins/losses **count** was deliberately NOT added
     (low value vs. a count query over a huge set); empty-vs-no-match is
     distinguished by whether any filter is active, needing no extra query.
- **Consequences / accepted caveats:**
  - **No `direction` field.** P&L is already unambiguous via the
    path-dependent signed-quantity calculator; display direction is the
    sign of `openedQuantity`. Avoids a user-facing config that could drift
    out of sync with the actual trades.
  - **Flip / multi-episode positions** (long↔short, or close-then-reopen on
    the same Position row) blend both legs in the lifetime VWAPs and keep the
    first direction in `openedQuantity` — rare; realisedPnl stays correct.
    NOTE: this can't be "fixed" by resetting the aggregates on each close —
    realisedPnl is the lifetime total, so the aggregates must span the same
    episodes or Return % (= realisedPnl ÷ open-notional) would divide lifetime
    P&L by a one-episode cost basis. The blend is the price of keeping a single
    Return % per row.
  - **Splits ARE applied to the aggregate quantities** (`openQty` /
    `closeQty` scale by the ratio in `applySplitToPnl`, like `quantity`),
    so avgEntry / avgExit come out **split-adjusted** to the final share
    basis (entry $100 before a 2:1 split displays as $50, comparable to a
    $52 exit → a clean +4% matching P&L). The dollar notionals are NOT
    scaled, so Return % = realisedPnl ÷ open-notional is **unchanged** by
    the scaling (the quantity cancels: avgEntry × |openedQuantity| =
    openNotional regardless). Updated 2026-06-01 after the owner flagged
    that split-affected positions are not rare; the earlier "don't scale,
    show raw prices" choice produced a misleading non-comparable per-share
    display. Backfill must be re-run after the change to recompute existing
    rows. The aggregate scaling is **gated on holding shares**
    (`!quantity.isZero()`): the replay fetches EVERY split for the ticker (no
    date bound — an open position must apply splits it holds through even with
    no surrounding trade, so date-bounding the query is wrong), so without the
    gate a split ingested AFTER a position closed would retro-scale that closed
    row's prices on the next backfill. Reachable via the backfill / a late
    transaction (the split-ingestion listener itself only touches open rows).
    The one residual: a split held through a RE-OPENED second episode scales the
    blended total incl. the first episode's closed legs — folded into the
    multi-episode caveat above; %/P&L stay correct.
  - **Return (R) uses CURRENT NAV**, so a trade closed long ago is
    measured against today's 1R, not the 1R at the time of the trade —
    consistent with how open positions already report R.
  - **Days / Return % are not server-sortable** (Days needs a date-diff
    expression; Return % a computed-column expression — both unindexed, seq
    scan + sort). Left non-sortable rather than add generated columns +
    indexes now; revisit only if profiling at scale shows it needed.
- **Rejected:** Recomputing entry/exit/return per request on the closed
  endpoint (reintroduces a calc layer to the lean query). Computing
  Return % from prices only (`(avgExit − avgEntry)/avgEntry`) — excludes
  dividends/fees and needs explicit short-direction handling, so it can
  disagree in sign with the P&L column. The classic per-trade R-multiple
  (`P&L ÷ (entry − stop) × qty`) for Return (R) — more "trade-purist" but
  inconsistent with the app's NAV-based 1R and the owner's chosen
  definition. A wins/losses **count** endpoint (low value vs. the cost of a
  count over a potentially huge closed set). Server-side **tag-name** search
  (deferred — the open-positions tag-filter component will be reused on the
  closed tab instead).

## ADR-27 — Asset display name resolved from asset-master tables (`StockAsset` / `CryptoAsset`), not denormalized on `Position`

- **Status:** Accepted (2026-06-02).
- **Context:** The position lists (open + closed, desktop tables + mobile
  cards) showed only the ticker. For tickers that are not self-explanatory —
  numeric exchanges like Taiwan `2330`, Hong Kong `0700`, Japan — the symbol
  alone is unhelpful, so the owner asked to show the human-readable asset name
  under it. The data was unevenly available: **crypto** has `CryptoAsset.name`
  (Position links via `cryptoAssetId`), but **stocks** had **no name stored
  anywhere** — `Position` carries only `ticker` / `canonicalSymbol` /
  `exchangeId` (and `Exchange` is the *venue*, not the company). A first cut
  denormalized a `Position.assetName` column; the owner rejected it as giving
  up single-source-of-truth (the name should live in an asset table the
  position points to, like crypto already does) and that version was reverted.
- **Decision:**
  1. **New `StockAsset` master** `{ id (uuid PK), canonicalSymbol @unique,
     name String?, exchangeId? (FK→Exchange), currency? }` — the per-symbol
     stock instrument a Position points to (by `canonicalSymbol`, ticker
     fallback), mirroring `CryptoAsset`. Identity = `canonicalSymbol`
     (already exchange-qualified, so globally unique per listing — ADR-23
     precedent); neutral UUID PK (ADR-24). Distinct from `Exchange` (the
     venue: one Exchange → many StockAssets — merging would copy venue data
     across every asset). `name` nullable: **`NULL` = not-yet-fetched**, which
     doubles as the backfill pending marker — never an empty string (convention
     14). `exchangeId` + `currency` are a **reference copy** captured from the
     position context (owner's choice for a complete asset record); `Position`
     keeps its OWN `currency` authoritative for the money/FX/NAV pipeline (no
     pipeline refactor; avoids the crypto-has-no-StockAsset asymmetry).
  2. **Name source = Yahoo** (`YahooProvider.getSymbolInfo` →
     `meta.longName ?? shortName`), keyless — no Finnhub rate budget. Finnhub
     stays only for the add-dialog symbol *search*.
  3. **Population is split.** *Synchronous, create-time:* a STOCK create fires
     `StockAssetService.registerFromPosition` (fire-and-forget, never blocks /
     fails the create) — a create-only upsert of the row (seeded with
     exchange/currency) + a Yahoo name fetch when missing. *Background:*
     `StockAssetBackfillService` (modeled on the historical `backfill.service`:
     `onModuleInit` startup trigger + `@Cron` + single-instance `isProcessing`
     guard, but **no market-hours gate** — a name isn't market-dependent).
     **Reconcile is startup-only** (creates rows for pre-feature positions via
     an anti-join over `Position`); the hourly cron **fills only**, so steady
     state never re-scans `Position`. The fill orders `name IS NULL` rows by
     `nameCheckedAt` NULLS-FIRST (never-attempted first) and stamps misses, so
     a symbol Yahoo can't resolve rotates to the back and can't starve newer
     rows; a partial index `WHERE name IS NULL` keeps the steady-state query
     cheap. *Search write-through (added with ADR-41):*
     `MarketDataService.searchStockSymbols` also create-only-bulk-inserts every
     resolved listing into `StockAsset` on a Redis cache miss — so the
     rate-limited Finnhub symbol search becomes a one-time cost per symbol and
     the data-import resolver (which reads `StockAsset` first) rarely needs the
     provider. Same create-only `skipDuplicates` contract: never clobbers a
     filled `name`; the fill sweep names the new rows.
  4. **Read paths resolve the name, never store it.** `PortfolioService.resolveAssetNames`
     batch-resolves per page: STOCK → `StockAsset` by `canonicalSymbol`, CRYPTO
     → `CryptoAsset` by id (two indexed `IN` queries, Map-merge — same pattern
     `loadPortfolioState` uses for first-trades). Surfaced as `assetName` on the
     **open + closed read-view DTOs only** (NOT the base CRUD `PositionResponseDto`),
     and kept off the NAV-only metrics path. Rendered as a truncated, muted
     line under the ticker; null → render nothing. Frontend does NO derivation
     (passthrough string on the `OpenPosition` / `ClosedPosition` types).
- **Consequences / accepted caveats:**
  - **Crypto name can go stale on a rebrand** — same as before, `CryptoAsset`
    is refreshed by its own sync; the read path always reads the live row, so
    crypto is actually never stale here (no copy). Stock `name` is a stored
    snapshot; a company rename won't reflect until a future re-fetch (not
    implemented — names rarely change).
  - **Reused ticker / rename:** a delisted symbol reassigned to a new company
    would show the latest company's name (one row per canonicalSymbol) — same
    edge class as crypto ADR-23. Accepted for a display name.
  - **`StockAsset.exchangeId` + `currency` have no reader yet** (write-only
    reference copy). Conscious owner decision for a complete asset record;
    revisit if it stays unread.
  - **Failed synchronous register** (Yahoo/DB hiccup at create) leaves a row
    missing until the next restart's reconcile — acceptable for a best-effort
    display name.
- **Rejected:** the denormalized `Position.assetName` column (gives up SSOT —
  the name repeated per position; reverted); a per-read provider lookup
  (rate-limited, hot-path latency); Finnhub `/stock/profile2` for names (uses
  the scarce Finnhub budget — Yahoo is keyless); absorbing exchange/currency
  fully onto `StockAsset` so `Position` reads them from it (large money-pipeline
  refactor + crypto asymmetry — only the reference copy was kept).

### Follow-up — search positions by asset name (2026-06-03)

- **Context:** Once the name renders under the symbol, users expect the search
  box to match it (type "Apple" → AAPL). The name lives off `Position`, in the
  masters.
- **Decision:** OPEN tab filters client-side (the full list is already loaded) —
  `matchesSearch` now also tests `assetName`. CLOSED tab is server-side: when
  `search` is present, `getClosedPositions` resolves name-matching
  `StockAsset.canonicalSymbol`s + `CryptoAsset.id`s up front (two indexed ILIKE
  lookups) and folds them into BOTH query paths (the Prisma `OR` and the
  realisedPnl raw-SQL) — parameterized, empty-guarded. The legacy
  null-`canonicalSymbol`→`ticker` fallback clause is **STOCK-gated** so a CRYPTO
  position (null canonicalSymbol, ticker e.g. `ETH`) can't false-match a stock
  whose canonicalSymbol equals that ticker.
- **Consequences:** two extra master lookups per closed search (negligible — the
  master tables are per-symbol, bounded by the symbol universe, not per-user).
  A broad search (e.g. "a") yields a larger `IN (…)` list — acceptable at scale;
  a min-search-length guard is the cheap mitigation if ever needed.

## ADR-28 — Recurring entries are materialized by an hourly scheduler with a watermark-based catch-up; future-only rollout

- **Context:** recurring cashflows / FX conversions had generation *logic*
  (`getNextOccurrence`, occurrence building, TZ-aware advancement) but **nothing
  drove it on a schedule**. Occurrences were only ever created at template
  create time (with the optional backfill checkbox) or via a
  `POST /recurring-*/regenerate` endpoint that **no UI ever called**. So a
  scheduled entry (e.g. a deposit due on the 1st) never appeared on its own —
  the feature was effectively inert in production.
- **Decision:** add an hourly `@Cron('0 * * * *', { timeZone: 'UTC' })` to
  `RecurringCashflowsService` and `RecurringFxConversionsService`. Each tick
  walks **all** active, non-deleted templates across **all** portfolios in
  id-ordered batches (`SCAN_BATCH_SIZE`) and generates due occurrences. Key
  invariants:
  - **Watermark = `lastGeneratedDate`.** Generation anchors the occurrence grid
    on `startDate` and advances by the interval (TZ-aware via `advanceInZone`),
    fast-forwarding past every occurrence `<= watermark` (those are handled),
    then emitting up to `now`. After emitting, the watermark advances to the
    last emitted occurrence. Anchoring on `startDate` (not advancing from the
    watermark directly) keeps the grid aligned even when the watermark is an
    arbitrary boundary instant, not an on-grid occurrence.
  - **Downtime catch-up is free.** A missed tick (server down for maintenance)
    self-heals on the next successful tick: it generates every occurrence from
    the watermark up to now. The watermark only advances on success, so nothing
    is double-generated and nothing is skipped. No durable job queue needed.
  - **Per-template transaction + error isolation.** Each template runs in its
    own `$transaction` (re-read inside the tx; TZ read inside the tx — the same
    snapshot-join guard as the create/regenerate paths). One failing template
    is logged + counted, never rolls back the batch. The global job
    deliberately does **not** wrap everyone in one giant transaction (the
    per-user `regenerate` still does, which is correct for its scope).
  - **Single-runner guard.** An in-process `isGenerating` boolean makes an
    overrun a no-op. Deployment is single-instance (one API container), so no
    distributed/advisory lock is needed; revisit if we run multiple API
    replicas.
  - **Future-only rollout.** A `null` watermark means "generate from `startDate`
    inclusive" (so a *future-dated* template still fires its first occurrence).
    To stop pre-existing **past-dated** no-backfill templates from
    retroactively flooding every missed occurrence on the first tick, two
    pieces work together: (1) a one-time data migration
    (`20260602020000_seed_recurring_watermarks`) sets `lastGeneratedDate = NOW()`
    for every `null` + past-dated + non-deleted template — runs exactly once
    (Prisma history), so it can't race a freshly created future-dated row; and
    (2) the **create path** now seeds the watermark to `now` for a no-backfill,
    past-dated `startDate`, leaving it `null` only for future-dated starts.
    Together these guarantee a `null` + past-dated row can never appear after
    deploy, so the cron's `null` branch only ever fires legitimately-future
    occurrences. (Backfill behavior is unchanged.)
  - **Bounds.** `MAX_TEMPLATES_PER_PORTFOLIO = 100` (enforced at create, a 400
    with `errorCode: RECURRING_LIMIT_REACHED`) caps the scan fan-out and the
    TZ-shift loop instead of an indexed `nextOccurrenceAt` column —
    scan-all-active is fine at our scale once the per-user count is bounded.
    `MAX_GENERATE_PER_RUN = 5000` chunks a pathological catch-up across ticks
    (the watermark advances, so the rest continues next tick — nothing lost).
    `MAX_SKIP_ITERATIONS` defangs an absurd `startDate`/interval combination.
- **Rejected:** an indexed `nextOccurrenceAt` column (more code paths to keep in
  sync + a migration; unnecessary once the per-user count is capped); a
  frontend-triggered `regenerate` on page load (only fires when a user happens
  to visit, and not per-user-fair); a separate boot-time seed pass (ordering /
  idempotency hazards vs. a freshly created future-dated template — the
  run-once migration sidesteps all of it); a horizon-based catch-up window
  (can't distinguish "missed during downtime" from "legacy never-run" without
  re-creating the manually-handled past entries).
- **Known trade-off / follow-ups:** anchoring the walk on `startDate` makes
  `firstOccurrenceAfterWatermark` **O(template-age)** per tick (it re-walks the
  grid from `startDate` to the watermark every run). This is cheap for
  MONTHLY/YEARLY and negligible at current scale, but grows for old DAILY/WEEKLY
  templates — deferred as a P3 optimization (`TODO.md`: resume-from-watermark
  with an on-grid seed, or an arithmetic jump-start). Separately, the
  `MAX_TEMPLATES_PER_PORTFOLIO` cap also **closes** the prior P3 TODO about the
  unbounded `shiftRecurringSchedulesForUser` fan-out — that loop is now bounded
  to ≤100 sequential updates per portfolio.

---

## ADR-29 — Backfill keys forward-fill daily; settled (DONE/EXHAUSTED) keys are re-claimed when their newest stored day falls behind

- **Status:** Accepted (2026-06-03). **Amended 2026-06-12:** a tick now DRAINS the eligible queue in bounded `KEYS_PER_BATCH` rounds (capped at `MAX_BATCHES_PER_TICK`) instead of claiming a single batch. The single 25-key batch silently broke this ADR's own intent once the tracked-key count outgrew it: ~80 keys all need the daily re-claim, but with only ~3 stock-eligible ticks/day (off-hours gate) the rotation fell days behind (observed: QQQ + most holdings stuck at a 3-day-old `latestFilled`, which also staled the equity curve's recent NAV rows). Per-key claims stay once-per-tick via a `updatedAt < tickStart` cutoff (a hard-failing key returns to PENDING with a fresh `updatedAt`, so it cannot retry-loop the drain); the off-hours gate is re-evaluated per round; provider pressure remains bounded by `KEY_CONCURRENCY` + the shared Yahoo limiter, which were always the real rate guards (the batch size only ever bounded per-tick coverage).
- **Context:** the historical backfill worker (`BackfillService.processBatch`,
  `HISTORICAL_DATA_DESIGN.md` §4) only ever claimed rows with status `PENDING`
  or orphaned-`IN_PROGRESS`. But `StockBackfiller.backfillKey` (and the FX /
  crypto equivalents) fetch `[latestFilled − RESUME_OVERLAP_DAYS … today]` on
  every call and **immediately settle the key** to `DONE` / `EXHAUSTED` on its
  first full backfill (a single Yahoo call returns the whole history *including
  the most recent close*). A settled key was therefore **never re-processed** —
  its `latestFilled` froze at the day of the first backfill. The cron header
  claimed "00:02 lands yesterday's close", but no code path realised that for
  already-settled keys. Symptom that surfaced it: a position entered today,
  benchmarked against SPMO, showed **+8.92%** — because the open-position
  benchmark `atEntry` resolves to the nearest-prior stored close (frozen ~2
  weeks back) while `atWindowEnd` uses the **live** price (ADR-25); the % then
  measured "freeze-day → now", not "entry-day → now". Affected **every**
  benchmark and the equity curve's historical closes, not just SPMO.
- **Decision:** add a third `OR` branch to the claim query — re-claim a settled
  key (`status ∈ {DONE, EXHAUSTED}`) once its `latestFilled` is strictly older
  than **yesterday** (UTC midnight), i.e. it is missing the most recent close,
  **but at most once per UTC day** (`updatedAt < startOfTodayUtc`). No
  backfiller change is needed — `backfillKey` already resumes from the watermark
  and merges forward. The resume slice advances `latestFilled`; `earliestFilled`
  never narrows (orchestrator `minDate`/`maxDate` merge).
- **Why the two guards:**
  - `latestFilled < yesterdayUtc` — a key that already holds yesterday's close
    (the freshest *available* daily close, since today's lands after the US
    session) is "current" and skipped.
  - `updatedAt < startOfTodayUtc` (once-per-UTC-day) — a key with nothing new to
    fetch (weekend / market holiday / delisted ticker, where the resume slice
    returns zero bars and `latestFilled` does not advance) re-checks once a day
    instead of on every tick. Worst case is one idempotent provider call per
    such key per day, off-hours, bounded by `KEYS_PER_TICK`.
- **Interaction with existing invariants:** the STOCK off-hours gate (ADR /
  design §5) still applies — forward-fill of STOCK keys runs on the market-closed
  ticks (00:02 / 06:02 / 12:02 UTC), which also satisfies the "00:02 lands
  yesterday's close" intent. `EXHAUSTED` keeps meaning "reached the provider's
  earliest history" (backward completeness); it no longer doubles as "never
  touch again" (forward). A settled key with `latestFilled = null` (a symbol the
  provider has no data for at all) is deliberately **not** re-claimed — it stays
  dead rather than burning a daily provider call forever.
- **Rejected:** a separate daily "mark-stale" cron that resets settled keys to
  `PENDING` (a second write path + an extra cron to keep in sync — the claim-query
  branch is one place and reuses the existing tick); a new `nextRefillAt` column
  (migration + bookkeeping unnecessary when `latestFilled` + `updatedAt` already
  encode it); widening the live price-refresh to also write `*_history` (couples
  the Redis-only live path to the durable store and would write partial-day
  closes — violates the daily-aligned-UTC-close contract, ADR-20).
- **Scale note (convention 11):** at the ~100k-user / dozens-to-hundreds-of-
  distinct-keys target, `KEYS_PER_TICK = 25` across the market-closed ticks
  comfortably drains the daily forward-fill set. If the distinct-key count grows
  past what the off-hours ticks can drain in a day, raise `KEYS_PER_TICK` or add
  a dedicated forward-fill tick — deferred until the key count warrants it.

---

## ADR-30 — Closed-position date-range filter uses journal-tz instant bounds (half-open), not UTC calendar-day bounds

- **Status:** Accepted (2026-06-03). Narrows the convention-12 "inclusive UTC-day bounds" note for `GET /positions/closed` `dateFrom`/`dateTo`.
- **Context:** the closed-position list **displays** `lastTransactionDate` in the user's **journal timezone** (`formatDate(x, tz)`), but the date filter sent bare `yyyy-MM-dd` day strings that the backend interpreted as **UTC** days (`${dateFrom}T00:00:00.000Z` … `T23:59:59.999Z`). For any non-UTC journal user (e.g. UTC+8), a position whose `lastTransactionDate` is `2026-01-01T20:00Z` shows as **Jan 2** but filtered under UTC **Jan 1** — a "Jan 2" filter dropped a row the user sees as Jan 2. Off-by-one at the day boundary, no data corruption, but wrong for the everyday non-UTC user (not just travellers).
- **Decision:** the **frontend** converts the picked/preset calendar days to **UTC instants anchored in the journal timezone** (via the existing `combineLocalDateWithTime(day, '00:00', tz)` / `formatDate(now, tz)` helpers) and sends them as a **half-open** range `[dateFrom, dateTo)`: `dateFrom` = start of the from-day, `dateTo` = start of the day AFTER the to-day, both in the journal tz. The **backend** compares `lastTransactionDate` against these instants directly (`gte` / `lt`) — it does NOT re-derive a UTC calendar day. `@IsDateString()` already accepts full ISO datetimes, so the DTO is unchanged (descriptions updated). Presets set only the lower bound. (`closedDateRange.ts`, `PositionList.tsx`, `portfolio.service.ts getClosedPositions` Prisma + raw-SQL paths.)
- **Why frontend-owns-conversion:** this matches how every other date the app sends is built — transaction / cashflow / FX / position-add all convert a journal-tz wall-clock to a UTC instant on the client (`combineLocalDateWithTime`) and the backend just stores/compares the instant. Keeping the closed filter on the same principle means the backend needs no per-request user-tz read for this query, and there is one consistent rule: **the frontend never sends a browser-tz or bare-calendar value; it sends journal-tz-correct UTC instants.**
- **Relationship to ADR-20 (universal-UTC math):** unchanged. ADR-20 governs historical NAV **math** (equity-curve buckets, `getNavOnDate`, YTD opening anchor, date-FX flow classification) — all still universally UTC. ADR-30 is a deliberate carve-out for a **user-facing list filter**, which belongs with convention-12 point (c) "frontend display / form-input rendering uses the journal tz", not with the NAV math.
- **Rejected:** (a) keep the day-string wire format and convert it to a UTC instant range on the **backend** using `getUserTimezone` — adds a per-request tz read and keeps a non-instant wire format that diverges from every other date the client sends; (b) leave it UTC and accept the boundary mismatch — fails the owner's "no browser-tz / use journal tz" directive for a routine non-UTC user, not just an edge.

---

## ADR-31 — Browser timezone is captured ONLY as a new account's sign-up default; it never overwrites a returning user

- **Status:** Accepted (2026-06-03). The single sanctioned exception to the "never rely on the browser timezone" rule (ADR-20 / convention 12).
- **Context:** every date path in the app uses the user's stored **journal timezone** (`UserSettings.timezone`), never the browser/system tz. But new accounts previously defaulted to `UTC` server-side, so a non-UTC user saw wrong-looking dates until they changed the setting. The browser tz is a reasonable *first guess* for a brand-new user's journal tz.
- **Decision:** at **sign-up only**, the client captures `Intl.DateTimeFormat().resolvedOptions().timeZone` and sends it as an optional `timezone` on `POST /auth/signup` and `POST /auth/google`. The backend canonicalises it (`normalizeIanaTimezone` → canonical IANA or `null`) and seeds `UserSettings.timezone` **on account creation only**; `null`/invalid/absent omits the field so the schema `@default("UTC")` wins (never a fabricated tz). Google sign-in is find-or-create: the tz is applied solely on the new-account branch of `resolveSignIn` — the existing-identity and auto-link branches never touch a returning user's tz.
- **Invariant to protect (do not widen):** the browser tz must **never** overwrite an existing user's stored journal tz — not on login, not on a returning Google sign-in, not on a tz "re-sync". A traveller signing in from another zone keeps the journal tz they deliberately set. Widening this carve-out (e.g. "update tz on every login") silently corrupts a user's setting and breaks the journal-tz invariant.
- **Why client-captured, not server-inferred:** the browser's `Intl` zone is the only reliable signal of the device's wall-clock; server-side IP geolocation is unreliable and a privacy concern. The client already owns tz conversion everywhere else (ADR-30), so capturing it here is consistent.
- **Rejected:** (a) re-sync tz from the browser on every login — clobbers a deliberate setting when travelling; (b) infer tz server-side from IP — unreliable + privacy; (c) keep defaulting everyone to UTC — the owner-rejected status quo that motivated this.

---

## ADR-32 — Historical-NAV cache keys (`navday` / `navhist`) include the portfolio's base currency

- **Status:** Accepted (2026-06-05). Fixes a correctness bug in `NavHistoryService` (`getNavOnDate` / `getNavHistory`). **ADR-38 note (2026-06-10):** the Redis keys this ADR describes are gone; the *invariant* (a NAV value is meaningless without its base currency) now lives as per-`(portfolioId, baseCurrency)` `nav_snapshot` rows — structurally stronger than a cache-key component.
- **Context:** the historical-NAV sweep is Redis-cached under `navday:{portfolioId}:{day}:{mv}:{fv}` and `navhist:{portfolioId}:{from}:{to}:{mv}:{fv}`, where `mv` = mutation version (max `updatedAt`+count over Transaction/Cashflow/FXConversion/Position) and `fv` = fact version (backfill keys + corporate-action count) — see ADR-13b. **Neither component, nor the key, captured the portfolio's base currency.** But the cached value is a base-currency *amount* (`getNavOnDate` returns the opening NAV in base; `getNavHistory` returns per-day NAV/pnl in base). Changing `Portfolio.currency` bumps **none** of `mv`/`fv` (Portfolio is not in either), so the key was unchanged — and a value computed under the old base was served verbatim under the new base, off by the FX factor.
- **Observed symptom:** a user with base HKD warmed the cache (opening NAV @ prior-year-end ≈ HK$3.12M), then switched base to USD. `getPortfolioMetrics` re-read the *same* `navday` key and got `3,118,225` — now treated as **USD**. `ytdPnl = liveNAV(USD) − openingNAV(stale HKD-magnitude) − YTD flows ≈ −US$2.69M`, `ytdReturn ≈ −85.89%`. The mirror case (USD value reused under HKD base) produced a huge **positive** YTD (~+HK$2.9M / +600%). Switching back "fixed" it only because the cached value matched the currency again. The opening-NAV computation itself is correct per currency (verified: HKD→3.12M, USD→400.6K) — the defect was purely the cache key.
- **Decision:** put the base currency in **both** keys → `navday:{portfolioId}:{baseCurrency}:{day}:{mv}:{fv}` and `navhist:{portfolioId}:{baseCurrency}:{from}:{to}:{mv}:{fv}`. `NavHistoryService.getBaseCurrency(portfolioId)` (one indexed PK read) runs in the same `Promise.all` as the version reads and is threaded into `computeSeries` (which dropped its now-redundant internal currency fetch — single source). A base-currency switch now lands on a fresh key → one cold recompute in the new currency. Old currency-less keys simply TTL out (6 h); no migration.
- **Why key it, not invalidate-on-write:** including the input in the key is the same self-versioning principle as `mv`/`fv` (ADR-13b) — no explicit invalidation path to forget. Base currency is a genuine *input* to the cached value, so it belongs in the key (cf. the per-currency FX-rate cache, which is already pair-keyed). Adding `Portfolio.updatedAt` to `mv` would also work but is coarser (any portfolio-row edit busts the curve) and still wouldn't make two *concurrent* base currencies coexist in cache.
- **Scope:** only these two caches were currency-blind. The live metrics path (`getPortfolioMetrics`) recomputes per request and reads FX from the pair-keyed market cache, so it was never stale — it only inherited the wrong opening NAV *from* `getNavOnDate`. This also repairs the (currently unused) equity-curve endpoint for any future multi-currency switch.
- **Note (separate, not this ADR):** a smaller residual gap between YTD and since-inception remains from the Method-A de-annualised XIRR (ADR-02) re-compounding over a window that need not match the flow span. Real but minor; tracked separately, not fixed here.

---

## ADR-33 — Federated-auth (Google) security invariants

- **Status:** Accepted (retroactively documented 2026-06-07 — harvested from the Google sign-in feature + onboarding revamp when `ONBOARDING_REVAMP_PROGRESS.md` was deleted). Complements ADR-18 (`UserIdentity` hard-delete on unlink) + ADR-19 (login enumeration trade-off).
- **Context:** Google sign-in coexisting with local passwords introduced several security/correctness invariants that lived only in `CLAUDE.md`'s auth bullet, the now-deleted onboarding tracker, and code. They are non-obvious and a future change could silently violate one (the watermark exception in particular reads like a bug). Recording them so relaxing any is a conscious decision, not an accident.
- **Decision — the invariants:**
  1. **Server-side ID-token verification, no redirect flow.** `POST /auth/google` verifies a Google Identity Services ID token via `google-auth-library` (we never run the OAuth redirect/code flow, so there is no client secret), then runs find-or-create-or-link against `UserIdentity` (provider-agnostic; identity rules in ADR-18/24).
  2. **Auto-link ONLY when `email_verified=true`.** An incoming Google identity is auto-bound to an existing local account by matching email **only** when Google asserts `email_verified=true`. An unverified Google email must never auto-link — otherwise anyone who creates a Google account claiming a victim's email (without proving it) could absorb the victim's account. This is the load-bearing takeover guard.
  3. **Change-password step-up for password-less accounts.** `POST /auth/change-password` normally checks the current password. When `password IS NULL` (a Google-only user setting an *initial* local password) there is no current password to check, so the endpoint **requires a fresh Google ID token in the body** and re-verifies it against the user's linked Google identity — a sensitive-action step-up standing in for the missing `currentPassword`. Never allow an initial password-set without this proof.
  4. **Initial password-set does NOT bump `passwordChangedAt`.** `passwordChangedAt` is the session-invalidation watermark (auth guard): a normal change/reset bumps it and kills all sessions. The initial-set branch must **not** bump it, because the caller is authenticated by a Google-issued JWT that has to stay alive through the request — bumping it would 401 the very call setting the password. Subsequent real password *changes* do bump it. (Looks like an omission; it is deliberate.)
  5. **Unlink refuses to orphan the account.** `DELETE /auth/google/link` unbinds the Google identity (hard-delete per ADR-18) but refuses if it would leave the user with no way to sign in (no local password AND no other identity). `POST /auth/google/link` re-binds from settings.
  6. **Federated-only sensitive actions accept a Google ID token symmetrically.** Both change-password (3) and `sign-out-other-sessions` accept a fresh, re-verified Google ID token in lieu of the current password for federated-only users — the same step-up pattern applied consistently.
  7. **`GET /auth/profile` returns `hasPassword` + `linkedProviders[]`** so the client can render the correct settings affordances (set-initial-password vs change-password; link/unlink) without guessing.
- **Consequences:** the auth module's federated invariants are now greppable in the ADR index. Relaxing any of (2)–(4) is a security/correctness regression that must be conscious; (4) is the one most likely to be "fixed" wrongly.
- **Rejected:** (a) auto-link on email match regardless of `email_verified` — account-takeover vector; (b) allowing an initial password-set with no proof because "there is no current password to check" — the Google re-verification is that proof; (c) bumping `passwordChangedAt` on initial-set "for uniformity" — self-401s the request.

---

## ADR-34 — Onboarding security model: anti-enumeration email-first flow, trusted-device, OTP, per-account lockout

- **Status:** Accepted (retroactively documented 2026-06-07 — harvested from the onboarding revamp, Phases 1–12, when `ONBOARDING_REVAMP_PROGRESS.md` was deleted). The unified email-first onboarding replaced the tab-based `LoginPage`.
- **Context:** the revamp replaced naive endpoints (e.g. a would-be `/auth/email-exists`) with an email-first flow whose entire value is **anti-enumeration + new-device protection**. Many of these decisions were marked "DO NOT re-litigate without owner" and several *supersede* an earlier behavior. Their security rationale lived only in the progress tracker + code, so a future contributor could see a mechanism and "simplify" away the threat it counters. Harvesting the model + invariants.
- **Decision — the model and its invariants:**
  1. **Unified email-first flow.** One email field decides the path (no signup/login tabs). `POST /auth/email-status` orchestrates: verify Cloudflare Turnstile → user lookup (gated behind CAPTCHA to avoid denial-of-wallet) → trusted-device cookie validation (ALWAYS runs when a cookie is supplied — see 2) → async OTP enqueue → respond with a generic `{ path: 'password' | 'otp' }`.
  2. **Constant-time anti-enumeration is THE core invariant.** User lookup runs in **both** branches so the response wall-clock is constant; the trusted-device validate always runs when a cookie is present (its DB cost would otherwise leak email existence via timing); the OTP send is **fire-and-forget after the response returns**; the UI copy is identical whether or not a code was actually sent. `POST /auth/login` carries the same defence via a **timing-pad** — a dummy bcrypt on the unknown-email and locked branches removes the ~60 ms-vs-1 ms signal. **Any code added to this surface must preserve constant-time behavior** (no early returns that branch on email existence).
  3. **OTP is sent for ANY email, registered or not** (supersedes an earlier user-exists-only gate that broke signup). Anti-enumeration holds via (2), not by withholding the code — a probe on an unknown email still reveals nothing because the attacker doesn't own the inbox. Email-bombing of third-party inboxes is bounded by the CAPTCHA gate + per-email 30 s resend cooldown + per-IP throttle (same posture as Google / Auth0 / Microsoft signup). **OTP mechanics:** 6-digit code, **bcrypt-hashed at rest**, **10-minute TTL**, 30 s resend cooldown, and **5 wrong attempts → 60 s soft-lock on the code itself** — a mechanism distinct from the per-account login lockout in (6).
  4. **OTP proves email control, not identity; the password is still required.** For an existing user on a new device, a correct OTP returns a short-lived `loginToken` but does **not** log them in — they must still enter their password. The trusted-device cookie is minted on **password success, never on OTP success** — defending against an attacker who controls the inbox but not the password.
  5. **Trusted-device cookie + its validation rule.** Cookie `r_tj_td`: HttpOnly, Secure, SameSite=Lax, **90-day sliding TTL** (refreshed on each successful use), one row per device per user in `TrustedDevice`. The cookie carries a 32-byte CSPRNG token; the DB stores only its **SHA-256 hash, not bcrypt** — the token is already high-entropy, and a bcrypt compare on every cookie-bearing `email-status` request (~100 ms) would defeat the constant-time goal in (2); lookup is by hash + `timingSafeEqual` (`TrustedDeviceService`). (The OTP *code* in (3) is low-entropy, so it IS bcrypt-hashed — the opposite choice, deliberately.) The cookie binds a `userId`. "Valid" means: cookie verifies AND its `userId` matches the user looked up by the submitted email AND that user has a local password; otherwise the cookie is **ignored (not deleted)** and the flow falls through to OTP — so typing a different email on the same device cannot unlock the wrong account.
  6. **Per-account login lockout.** 5 failed `/auth/login` attempts → 120 s lock on the account (`User.failedLoginAttempts` + `User.lockedUntil`); the counter resets to 0 on lock so the post-lock window starts fresh, and while locked the endpoint refuses *without running bcrypt*. The 401 body surfaces `ACCOUNT_LOCKED` / `attemptsLeft` / `lockedUntil` for the UI; the per-IP throttle stays in addition. `AuthService.signIn` enforces the device-trust gate (a valid trusted-device cookie OR a valid `loginToken`); without either, login is rejected with `NEW_DEVICE_OTP_REQUIRED`.
  7. **OTP token-class-confusion defence.** OTP-verify issues HS256 short-lived tokens signed with `JWT_SECRET` carrying an audience claim (`onboarding:signup` vs `onboarding:login-step-up`; shared constants in `src/auth/onboarding-tokens.ts`). `JwtStrategy` is hardened to **reject any token carrying an `aud` claim**, so an onboarding token can never be replayed as a session access token. `signup` / `signIn` additionally require the token's `email` claim AND `sub` to match the resolved user (defense-in-depth, symmetric).
  8. **Remediation flows revoke ALL trusted devices.** Password-reset, change-password, and `sign-out-other-sessions` each revoke every `TrustedDevice` row for the user — 90-day device trust must not survive a credential remediation. This is the lost-device recovery path.
  9. **Logout does NOT un-trust the device** (deliberate; supersedes an earlier "logout revokes" behavior). Industry norm (Google/Microsoft/Apple/GitHub): logging out a session doesn't un-trust the device — only the three flows in (8) do. `POST /auth/logout` clears the cookie + revokes the matched device row (HttpOnly means the SPA can't), but does not force OTP on the next sign-in from that browser.
  10. **Google sign-in bypasses the device gate AND lockout — accepted trade-off.** `/auth/google` always mints a trusted-device cookie with no device-trust gate, because the Google ID-token verification IS the proof of email control (distinct from `signIn`, which gates on cookie OR `loginToken`). Trade-off: a stolen-but-still-valid Google ID token used once mints a 90-day trusted device, bypassing the new-device gate for future logins on that browser — bounded by Google's ~1 h ID-token TTL, and a Google-session compromise is already catastrophic. The orphaned `AuthService.login(user)` helper was deleted so no future contributor can grab it and bypass both the gate and the cookie-mint.
  11. **Operational invariant:** with `TURNSTILE_SECRET` unset, `CaptchaService` silently accepts every token — disabling the whole anti-enumeration defence. No-op-when-unset is a **dev convenience only**; it MUST be set in prod (the compose stack wires it). Same class of footgun for `COOKIE_SECRET` (cookie signing).
- **Invariant preserved:** every account has a verified email — `POST /auth/signup` consumes a `signupToken` (the OTP proof); the legacy `POST /users/signup` was deleted; pre-revamp accounts re-verify once via the OTP path on first post-rollout login (no migration script).
- **Consequences:** the flow is more complex than tabbed login but each piece counters a concrete threat (enumeration, inbox-only attacker, new-device, brute force, token replay). The defences are interlocking — removing one (e.g. dropping the timing-pad, or minting the cookie on OTP success) reopens a specific hole documented above.
- **Rejected:** (a) a naive `/auth/email-exists` endpoint — the enumeration oracle this whole design replaces; (b) withholding the OTP for unknown emails — breaks signup and isn't what provides anti-enumeration; (c) minting trust on OTP success — lets an inbox-only attacker in; (d) logout revoking device trust — made the trusted-device affordance feel broken without improving security (the remediation flows already cover lost-device).

## ADR-35 — `includeFXInPerformance` removed: FX is always included by NAV-identity construction

- **Status:** Accepted (2026-06-07). Removes the `UserSettings.includeFXInPerformance` column, its DTO/service plumbing, and the Settings → Performance section. Supersedes the toggle's intent.
- **Context:** UserSettings carried an `includeFXInPerformance` boolean (default `true`) exposed as a Settings → Performance switch. Investigation found it was **never read by any calculator** — not in `portfolio.service.ts`, not in any `portfolio/calculators/*` (`nav-sweep`, `pnl-calculator`, `xirr-calculator`, `r-calculator`). The portfolio module never reads `UserSettings` at all. So the toggle persisted a value with **zero functional effect**, and the only test touching it (`user-settings.service.spec.ts`) merely round-tripped the field — no calculation was guarded.
- **Why a toggle can't work under the current model:** the dashboard P&L metrics (`totalPnl`, `ytdPnl`, `pnlSinceInceptionReturn`) are **NAV-identity** (ADR-03/04/07): `P&L = live NAV (at latest FX) − external capital (DEPOSIT/WITHDRAWAL at each flow's date-FX)`. In that model FX effect is captured **continuously as revaluation** — the gap between latest-FX NAV and date-FX contributions — not as a discrete event. Consequences: (a) a market-rate FX conversion is **value-neutral** on NAV (only its `transactionCost` moves NAV — a real, correctly-counted loss), so "include FX conversions as a kind of trade" is a **no-op**; (b) FX is therefore **always included** by construction — the opposite default the toggle's name implied. For a disciplined user who records real `FXConversion`s and round-trips back to base, `totalPnl` is already **exactly** the true realised base-currency P&L (stock P&L + realised FX + fees), with no estimation, because at measurement time everything is base cash.
- **Decision:** delete the flag everywhere — Prisma column (migration `20260607000000_drop_user_settings_include_fx`), both DTOs, the `getSettings`/`updateSettings` projections, the two account-creation defaults (`users.service`, `google-auth.service`), the web `UserSettings` type, the entire Settings → **Performance** section (route + side-nav entry + `PerformancePanel.tsx`, whose only content was this switch), and the `settings.includeFXInPerformance*` / `navPerformance` / `performancePanelSub` i18n keys (plus the already-orphaned `performanceSettings*` keys). FX-included is the correct, honest default for a personal journal (your real wealth is in base currency; FX gains/losses are real money).
- **Consequences:** no behavior change (the flag was dead); the dashboard numbers are unchanged. The migration only drops a column — no data transform. The Settings → Trading group now holds Base currency + R unit only.
- **If FX attribution is ever wanted:** deliver it as an **additive breakdown** ("of your +$X, +$Y investments / +$Z currency"), NOT a headline-mutating toggle (which is misleading — a forgotten toggle silently changes the reported return). A true FX-excluded ("local-currency return") metric would require a **per-currency cost-basis ledger** on `Balance` (acquisition-rate tracking; realised-FX at outflow/conversion) and would **break the clean NAV-identity** (introducing a cumulative-translation-adjustment reconciling item between NAV and P&L). That is a separate, deliberately-deferred subsystem — pin its methodology in a new ADR before building.
- **Rejected:** (a) keeping the dead toggle "for later" — it persisted a lie (a setting that does nothing) and confused the Settings UI; (b) wiring the toggle to the no-op "FX-conversion-as-trade" mechanism — mathematically a no-op under NAV-identity; (c) keeping an empty Performance panel after removing the switch — dead UI.

## ADR-36 — Off-hours live-price reconciliation: heal a stale Redis price to the settled close

- **Status:** Accepted (2026-06-07).
- **Context:** The live Redis price (`price:STOCK:<ticker>`) is whatever `StockRefreshService` last fetched. If that loop stops before the official close settles — a server restart mid-afternoon, a deploy around the close, a provider that froze on an intraday print — Redis keeps a **mid-session** price, not the settled close. Every reader of the live price then sees a wrong value: a position's `currentPrice` / NAV, and a benchmark's window-end. The benchmark case is the **loudest** symptom: for an open position the benchmark `atEntry` comes from the settled `stock_price_history` while `atWindowEnd` comes from the live cache (`benchmark-price.service.ts`), so a stale live price produces a spurious benchmark % return out of thin air (observed: a Sunday-opened position showed SPMO `+1.73%` = stale live `146.78` ÷ settled Friday close `144.28`, when the correct off-hours value is `0%` because entry and window-end should both be Friday's settled close). In production the 2h post-close grace (ADR market-hours, `CLOSE_GRACE_MIN`) + continuous uptime usually let the refresh capture the settled close, so this is rare — but nothing *heals* the cache when it does drift, and the failure is silent.
- **Decision:** the historical backfill is the authority for settled closes, so make it the healer. `StockBackfiller` emits a new decoupled domain event `historical.close.ingested` (`{ ticker, currency }`) after `upsertBars` (only when bars were written). Market-data's `LivePriceReconcileListener` consumes it and overwrites the live cache with the latest settled close, under **two guards**: (1) **market closed** — `isStockMarketOpen(currency)` must be false, so a fresh intraday quote during a session + grace is never clobbered; (2) **no regress** — the latest settled-close date must be ≥ the live price's own trading day (`isoDay(updatedAt)`), so the gap "market closed but today's close not yet backfilled" never rolls today's grace-captured price back to yesterday's close. Only an **existing** live key is touched (never materialise a key for an unheld ticker); the write is idempotent (skip when the live price already equals the settled close); `change`/`previousClose` are recomputed from the prior settled close (**null, never a fabricated 0**, when there is no prior day — ADR-06); intraday-only `open`/`high`/`low` are dropped to `null` (a settled-close heal knows only the close); `updatedAt` is anchored to the settled-close day so the trading-day comparison stays meaningful and a "last refreshed" display reflects the real basis, not the heal time.
- **Consequences:** the live cache self-corrects to the settled close on the next backfill tick (4×/day) off-hours, fixing **every** live-price reader at the source — benchmark window-end, position `currentPrice`, NAV — not just the benchmark display. Dependency direction stays correct (market-data → historical-data event *contract* only, file-level import, no DI/module cycle — same pattern as `portfolio/SplitIngestionListener`). The heal lands after a backfill tick, not instantly; during a session the live refresh remains authoritative (guard 1). The benchmark service itself is **unchanged** — it was already correct; the defect was purely live-price staleness.
- **Rejected:** (a) a **read-side** staleness guard in `benchmark-price.service` (prefer the settled close for `atWindowEnd` when the market is closed) — fixes only the benchmark, not the position's own `currentPrice`/NAV, and reintroduces benchmark currency-awareness that ADR-22 deliberately removed; (b) a pure **time-since-`updatedAt`** threshold — false-positives every weekend (Friday's *correct* settled close is ~2 days old by Sunday); the real discriminator is "did a market close occur after `updatedAt`", which needs the market schedule anyway; (c) **doing nothing** (accept as a dev-only artifact) — leaves a silent integrity gap with no self-heal for the residual production cases (deploy at close, provider lag, Redis flush).

## ADR-37 — Time-weighted return (TWRR) added alongside money-weighted; daily-linked, lenient-NAV-gap / strict-flow, reset-on-zero-crossing

- **Status:** Accepted (2026-06-08).
- **Context:** `GET /portfolio/nav` already exposes two **money-weighted** (de-annualised XIRR, Method A — ADR-02) return rates: `ytdReturn` and `pnlSinceInceptionReturn`. Money-weighted returns are sensitive to the size and timing of the investor's deposits/withdrawals (a large late deposit before a good month flatters the number). The owner wanted the complementary **time-weighted** view (TWRR) — pure investment performance with cash-flow timing/size neutralised — selectable from the dashboard. The frontend is being redesigned, so this lands **backend-only**: two new always-on fields, no new UI yet.
- **Decision — what TWRR is here:** non-annualised, geometrically-linked: `1 + TWR = Π (NAV_b − ΔC)/NAV_a` over consecutive **known daily** NAV points, where `ΔC` is the net external DEPOSIT/WITHDRAWAL on days `(a, b]`, signed (DEPOSIT +, WITHDRAWAL −), valued in base at **own-date FX**. This is the canonical "valued-after-flow" form (Wikipedia / CFA); subtracting `ΔC` isolates the period's investment return because the sweep's `NAV_b` already includes that period's deposited cash. The result is the raw cumulative period return (NOT annualised), directly comparable to the existing de-annualised money-weighted rates. Pure calculator `portfolio/calculators/twrr-calculator.ts` (sibling of `xirr-calculator.ts`).
- **Decision — windows + one sweep:** two windows. **YTD** anchors on the prior-year-end close (`getNavOnDate(prior 31 Dec)`, the same opening anchor `ytdReturn` uses — windowed-return baseline rule); **since-inception** anchors on the first day NAV > 0. Both use the **live** NAV as the terminal (so all four return rates end at the same "now" the dashboard shows). One inception-spanning daily sweep (`NavHistoryService.getNavHistory(earliestEventDay … today)`, since ADR-38 served through the persistent `nav_snapshot` store) serves both windows; the marginal cost over the existing `getNavOnDate` call is the in-memory day-loop, not new DB I/O. `earliestEventDay` is a new min-date aggregate over the portfolio's Transaction/Cashflow/FXConversion.
- **Decision — gap policy (asymmetric, deliberate):** **lenient** on NAV price/FX gaps — the sweep already omits unknown days, so the chain links the surviving neighbours across the hole (a missing mid-window close does not void the metric). **Strict** on flow valuation — if any window's external flows cannot be valued at own-date FX (`externalFlowsInBaseAtDateFx → null`), that window returns **`null`** (we must never fabricate a flow's base amount; a wrong flow is a bigger lie than a chained-over price gap). YTD additionally needs a known opening anchor.
- **Decision — zero-crossing = RESET ANCHOR (owner's explicit, informed choice):** a "return" has no meaning across a zero/negative base (division by ≤ 0). When NAV passes **through ≤ 0 and later recovers** to > 0, the chain **discards the running product and restarts the story at the recovery point** — so the displayed TWR reflects only post-recovery performance. This **knowingly hides the pre-recovery wipeout.** The owner was shown the alternatives and the trade-off twice and chose reset deliberately. A terminal NAV ≤ 0 reached by **losses** reads **−100%** (floored); a terminal 0 reached by a **withdrawal** correctly reads ~0% (the `(NAV−ΔC)/NAV` form distinguishes them). No measurable sub-period (e.g. a recovery landing exactly on the terminal, or a single point) → `null`.
- **Decision — `null` (not "0") on a gap, for ALL FOUR return rates:** the two new TWRR fields **and** the two existing money-weighted rates now return `null` (`Decimal | null` end-to-end, `string | null` on the wire) when they cannot be computed honestly — a §6.3 data gap or no measurable basis. This **fixes a pre-existing violation** of the never-fabricate-`0` rule (convention #14 / ADR-06): the old `"0"` gap fallback read as a real flat-year result. A genuinely flat / undefined-solver result is still a real `"0"`. Scope note: the **value** fields `ytdPnl` / `totalPnl` still use `"0"` on a gap (left out of this change's scope — same latent issue, tracked for a later pass), and the undefined-solver/same-day cases inside the shared `deannualise` still resolve to `"0"` (changing them would ripple into the out-of-scope annualised `xirr` / `projectedAnnualReturn`).
- **Consequences:** dashboards can show a time-weighted vs money-weighted toggle once the redesign lands. The four return rates are nullable on the wire, so the frontend must null-guard them (`--`); a minimal guard ships in the same web commit so the pre-redesign app does not break. `/portfolio/nav` pays one extra inception-spanning sweep per cold (post-write) call, cached thereafter — acceptable at the ~100-concurrent target (CLAUDE.md rule 11); a future consolidation could derive the YTD opening anchor from the same sweep and drop the separate `getNavOnDate` call (currently kept to avoid disturbing the well-tested money-weighted path).
- **Rejected:** (a) **strict geometric linking through a zero** (TWR pegged at −100% forever after any wipeout) — mathematically pure but hides all subsequent recovery; rejected in favour of reset. (b) **`null` through a zero-crossing** (most "honest", surfaces "not measurable") — recommended by the implementer but the owner preferred reset. (c) **separate on-demand endpoint / compute-only-when-selected** — considered (TWRR is heavier than the 2-anchor XIRR path), but rejected because the marginal cost is just the day-loop over already-loaded data and an always-on field keeps the client trivial. (d) **expanding the `null` fix to `ytdPnl`/`totalPnl` and the shared `deannualise`** — deferred to avoid scope creep into the out-of-scope annualised XIRR fields.

## ADR-38 — Persistent date-scoped NAV snapshot store replaces the Redis version-keyed nav cache (supersedes ADR-13b; updates ADR-32 / ADR-37 / design §6.5)

- **Status:** Accepted (2026-06-10). Supersedes **ADR-13b** (the `navhist:`/`navday:` Redis version-keyed cache — removed) and the §6.5 "incremental recompute is a deferred optimization / zero write-path edits" decision (now implemented, and the zero-write-path-edits property deliberately reversed). The ADR-32 *invariant* (a NAV value is meaningless without its base currency) survives in a stronger form: snapshot rows are keyed per `(portfolioId, baseCurrency)`, so one base's values can never be served under another; the `navday:`/`navhist:` key mechanics it describes are gone. ADR-37's "reusing the version-keyed equity-curve cache" wording now reads "served through this store".
- **Context:** the Redis cache was all-or-nothing: ANY portfolio write (mutation version) or ANY backfill tick touching a dependent key (fact version) shifted the key, so the next `/portfolio/nav*` read recomputed the **whole inception span** — O(events + days × positions) — even when only today changed. With the always-on TWRR inception sweep (ADR-37) every dashboard load rides this path; a daily-active user pays a full cold sweep after every write and 4×/day after backfill ticks. §6.5 had already recorded the correct trigger for something better: *the earliest affected event date*.
- **Decision — store:** `nav_snapshot` (TimescaleDB hypertable; PK `(portfolioId, baseCurrency, date)`, one row per KNOWN-valued day — a §6.3 gap day has NO row, never a fabricated 0) + `nav_snapshot_meta.computedThrough` (per `(portfolioId, baseCurrency)` contiguous frontier: rows are authoritative for known days `≤ computedThrough`; a no-row day `≤` it IS a gap, a day `>` it is not-yet-computed). Read-through `NavHistoryService.getDailyPoints`: serve present rows as lookups, recompute ONLY the missing contiguous suffix `[frontier+1, to]`, persist (idempotent `createMany(skipDuplicates)` + `GREATEST` watermark), re-read. Pre-inception days are computed-not-memoized real 0s; a no-events portfolio bypasses the store entirely. Both production readers (`getNavHistory` — equity curve + TWRR; `getNavOnDate` — YTD opening anchor) serve through it.
- **Decision — invalidation = date-scoped eviction, never a version bump:** `evictNavSnapshotsFrom(tx, portfolioId, day)` deletes rows `≥ day` (all bases) and lowers the watermark to `day − 1`. Wired (a) into every NAV-affecting mutation's own `$transaction` via the write hooks — insert/delete evict from the entity date, edits from `min(oldDate, newDate)`, bulk/cascade from the earliest affected (`earliestAffectedDay`); (b) into backfill fact ingestion via `NavFactEvictionListener` — the historical-data events now carry the earliest affected UTC day (`CloseIngestedEvent.earliestDay`, `SplitIngestedEvent.earliestExDate`, new `FX_INGESTED_EVENT` / `CRYPTO_INGESTED_EVENT`), and the listener reverse-maps key→holders (stock: `canonicalSymbol ?? ticker` INCLUDING now-flat positions; crypto: `cryptoAssetId`; FX: the BROAD union of base ∪ position ∪ cashflow ∪ fx-conversion from/to/transactionCost currencies). This reverses §6.5's "zero write-path edits": eviction is an active write-path DELETE — the explicit cost of date-scoped invalidation.
- **Decision — concurrency (owner's Option B):** a per-portfolio Postgres advisory lock (`pg_advisory_xact_lock(hashtext(portfolioId)::bigint)`, SSOT in `acquirePortfolioSnapshotLock`) serializes the read-path recompute (lock + re-read earliest/watermark UNDER the lock + compute + persist in ONE tx, 30s timeout, all reads on the lock-holding connection) against eviction (which takes the same lock first). Either ordering is safe: evict-first → recompute sees fresh state; recompute-first → the later evict deletes whatever it wrote. Hash collisions only cause a rare harmless wait.
- **Decision — sweep loads:** the suffix recompute lower-bounds the stock/crypto PRICE loads to the tail plus one `DISTINCT ON` carry-forward seed row `< start` per key. **FX history is loaded FULL, deliberately** — the `pnl` baseline converts every external flow at ITS OWN date's FX, which can predate the tail by years; a single seed row would mis-rate or gap it. FX is the small table (≈0 rows for a USD-only portfolio), so full-load is cheap and removes the hazard; a persisted contrib carry-in + FX tail is the recorded future optimisation if ever profiled hot (rule 11).
- **Consequences / accepted residuals:**
  - **Cost shift:** a warm read is an indexed `(portfolioId, baseCurrency, date)` range scan + Decimal hydration instead of one Redis blob GET; the first read of each new calendar day extends the frontier by one day inside the locked tx; the first read after a mutation/eviction recomputes only the evicted tail. Live smoke on the dev DB: cold inception build 3.7 s → warm 8 ms, byte-identical series across cold / warm / post-eviction reads.
  - **Over-eviction on no-op re-ingest (accepted):** backfill upserts are blind `ON CONFLICT` rewrites with a 14-day resume overlap, so a routine daily append re-emits `earliestDay ≈ latestFilled − 14d` and holders get a ~14-day tail evicted ~1×/day per settled key. Indistinguishable from a genuine provider correction without read-compare; the tail recompute is lazy and cheap; still strictly better than the old global version bump (full-window invalidation on ANY tick).
  - **Fact eviction is fire-and-forget (accepted):** the listener runs after the backfill commit; a crash in the gap leaves snapshots stale until the next backfill tick re-ingests the overlap and re-emits (≤ ~6 h). Mutation eviction, by contrast, is atomic with its write.
  - **Transient single-request shortness (accepted):** `earliest` is read once outside the lock for the pre-inception slice; a rare inception-shifting edit committing in the sub-ms gap can make ONE in-flight response transiently short — never a fabricated 0, never a stored hole, exact on the next read.
  - **Footprint:** daily rows × users × years (~10⁸ at the 100k target) is real but lazily populated (only read windows of active users); Timescale handles it; add a retention/prune policy only if it ever matters. A base-currency switch also leaves the OLD base's rows in place by design (lazy per-base recompute, no cross-base reuse) — repeated flips accumulate one row-set per base ever used, never garbage-collected; fold into the same future prune policy.
  - `collectBackfillKeys` (ex-`collectFactKeys`) survives ONLY for the informational `getPendingBackfills` UI hint; its position-derived scope is intentionally narrower than the eviction listener's broad FX map (correctness no longer depends on it, and FX is preemptively backfilled for all supported currencies anyway). The `@updatedAt` versioning columns (migration 20260518) stay — harmless, no longer read for nav caching.
- **Rejected:** (a) layering the store UNDER the Redis cache — the version key only changes on a bump we no longer perform, so it would serve stale full-window blobs; (b) incremental splice inside the Redis blob (§6.5's original rejection stands — the store memoizes per-day rows instead, which composes with the path-dependent sweep); (c) read-compare / changed-row detection in the backfill upserts to suppress no-op evictions — complexity not yet justified; (d) holding the advisory lock across the whole read (single-call exactness) — not worth the serialization at the ~100-concurrent target.

## ADR-39 — Performance-chart methodology (daily-linked TWRR client-side) + benchmark-history read endpoint replaces the live-Finnhub legacy route

- **Status:** Accepted (2026-06-11).
- **Context:** the dashboard performance chart (approved design) overlays the portfolio's % return on up to 3 benchmark % returns, every series re-based to 0% at the window start. Two readiness gaps: (1) the design mock computed the portfolio line as raw NAV re-base (`nav/navStart − 1`) — flow-naive, a mid-window DEPOSIT would read as performance, contradicting the TWRR framing the KPI cards adopted in ADR-37 (the mock data simply had no external flows, hiding the issue); (2) there was no usable endpoint for benchmark close *series*: the legacy `GET /market/benchmark/:symbol` called Finnhub `stock/candle` live (403 on the free tier), returned float OHLCV (violates convention 9), swallowed every error into `[]` (violates ADR-06), did no split adjustment, could not serve BTC/ETH, ignored the backfilled store entirely, and had zero web callers.
- **Decision — portfolio % line is daily-linked TWRR, derived client-side from `GET /portfolio/nav/history`:** the endpoint's `pnl` field is NAV-identity (`NAV − Σ net external contributions to date`, ADR-03), so the day-level net external flow is `ΔC = ΔNAV − Δpnl` and the ADR-37 TWRR sub-period factor collapses algebraically: `(NAV_b − ΔC)/NAV_a = (NAV_a + Δpnl)/NAV_a = 1 + Δpnl/NAV_a`. Chaining `1 + Δpnl/prevNav` over the window IS the exact daily-subperiod TWRR — no new backend series, no approximation. The chart tooltip's window P&L is `Δpnl` (flow-correct), never `ΔNAV`. Zero-crossing (prevNav ≤ 0) resets the anchor, the window anchor is the first NAV > 0 point, and each plotted value is **floored at −100%** (a same-day loss exceeding the opening NAV — debt/leverage — makes the raw factor negative; the server TWRR floors its result the same way), all mirroring ADR-37's owner-chosen semantics; gap days (absent rows) link across (lenient), also per ADR-37. **The YTD window anchors at the prior-year 31 Dec close** (`resolveChartWindow`), the same ADR-01 windowed-return baseline `ytdPnl`/`ytdReturn(Twr)` use — anchoring at 1 Jan absorbed 1 Jan's own P&L (crypto/FX trade that day) into the baseline, making the chart's terminal YTD P&L disagree with the YTD KPI card by exactly that amount (observed: HK$10.9k). With the shared anchor the chart's terminal window P&L ≡ `ytdPnl` identically; when leading rows are trimmed (mid-window inception), the windowPnl baseline is the last TRIMMED row's pnl — the ADR-01 prior close — so an inception day's own realised P&L is measured, not absorbed. **Today's chart point is the live NAV** — the client substitutes `metrics.nav` into the stored today row (`pnl_live = pnl_stored + Δnav`, exact since the contribution baseline is identical) just as `computeTwrReturns` drops the sweep's last day for the live terminal; the stored row is settled-facts only and duplicates yesterday until today's closes land (the snapshot store's design, ADR-38 — NOT a store bug). Replace-only: a gap today stays a gap, and live-unavailable falls back to the settled view. Benchmark lines END at their last settled close (owner's choice, 2026-06-12): carry-forward applies only WITHIN a series' known span (a weekend row shows Friday's close because a later close proves the gap), but rows past the last close are `null` — a session that hasn't closed yet is the future, not a fact, so the benchmark line is up to a day shorter than the portfolio's (whose today-point is a genuine live NAV). The legend reads each line's endpoint %, not the last axis row. Rejected: carrying the last close onto today's row (rendered as a fabricated flat duplicate) and suppressing the portfolio's today point too (the live NAV is real data; hiding it helps nobody). XIRR was rejected for the chart line: it is not comparable to flow-free benchmark price lines (money-weighted vs price return), and a per-day XIRR series needs a root-solve per point with unstable early-window values — it remains the KPI-card scalar only.
- **Decision — `GET /market/benchmark-history?symbols=&from=&to=`:** serves daily closes for `SUPPORTED_BENCHMARKS` exclusively from `stock_price_history` / `crypto_price_history` (the whitelist is always-backfilled regardless of holdings), decimal-string closes, request-order series, gap days absent. Stock closes are split-adjusted onto the `to`-day basis at compute time via the shared `common/splits.ts#cumulativeSplitRatio` (extracted from `BenchmarkPriceService` — one invariant, two readers); raw stored closes stay immutable (ADR-25/26). Crypto resolves symbol → canonical `CryptoAsset` id (ADR-23); an unresolved symbol yields an empty series (honest gap). Range semantics mirror `/portfolio/nav/history` (strict `YYYY-MM-DD` via the extracted `common/day-param.ts#parseDayParam`, `from ≤ to`, future `to` rejected, ~100y span guard) because the chart consumes the two endpoints as one joined dataset. Controller + service live in `historical-data/` — `HistoricalDataModule` already imports `MarketDataModule` (Yahoo limiter reuse), so hosting the route on the market controller would create a module cycle; the `/market` URL prefix is kept for API-surface grouping.
- **Consequences:** the legacy route, `MarketDataService.getBenchmarkData` + its in-memory cache, and the now-orphaned `MarketDataProvider.getHistoricalData` (+ Finnhub/Yahoo implementations and `OHLCVData`) are deleted. Benchmark % lines are unit-less price returns in each benchmark's own quote currency (ADR-22 — currency mismatch vs the base-currency portfolio line is benign for % comparison). The chart's % numbers can differ from a KPI card showing XIRR for the same window — intentional, methodology is labelled in the UI. Client-side chaining means the % line is only as complete as the NAV series: a NAV gap day contributes no sub-period, exactly like the server-side TWRR.
- **Rejected:** (a) raw NAV re-base for the portfolio line (mock's math — misreads external flows as performance); (b) a per-day XIRR series (solver per point, methodologically mismatched vs price-return benchmarks); (c) a server-computed TWRR-index series on `/portfolio/nav/history` (redundant — the client derivation is exact from existing fields; revisit only if a second consumer needs it); (d) keeping/retrofitting the legacy `benchmark/:symbol` route (wrong source, wrong types, wrong error semantics — cheaper to replace than fix); (e) serving benchmark names/kinds from `StockAsset`/`CryptoAsset` (listing names like "SPDR S&P 500 ETF Trust" are not the wanted display names, and the "US Equity / Crypto" grouping is pure presentation taxonomy → hardcoded translatable catalog on the frontend, mirroring the existing whitelist mirror).
- **Amendment (2026-06-28) — benchmark lines carry a live intraday today-point; reverses "lines end at their last settled close":** the original choice left a benchmark line up to a day shorter than the portfolio line (whose today-point is the live NAV), so **during market hours the user compared a live portfolio against yesterday's benchmark close** — the owner wanted the intraday comparison (the common case: "how am I doing vs SPY right now"), especially for mixed crypto+stock portfolios whose NAV already moves on weekends via live crypto. **Decision:** `GET /market/benchmark-history` now composes a **live terminal point server-side** — when `to == today`, `BenchmarkHistoryService.spliceLiveTerminal` reads the live Redis price (via the shared `MarketDataService.getLiveBenchmarkPricesByKey`, which calls `getBatchPriceDetails` with `timeoutMs=0` → non-blocking, missing ⇒ absent) and appends it as the series' today-point (replacing an already-landed settled today row, mirroring the portfolio line's `withLiveTerminal`). **No market-hours branch:** market open → the live price moves intraday; market closed → the live cache has been healed to the last settled close (ADR-36), so the line carries **flat through the weekend/holiday** to today. This retires the original "fabricated flat duplicate" objection: carrying a *real* prior close forward is the same nearest-prior rule used everywhere (mid-window holidays already render flat; the per-position benchmark uses it), not a fabricated value (convention 14 distinguishes carry-forward of a real fact from inventing a number). **Guards (objectives, never fabricate):** (a) only series with ≥1 settled close in the queried range get a live point — a lone today-point has no re-base base, so a still-cold series stays a gap; (b) **the last settled close must be recent** (≤ `LIVE_TERMINAL_MAX_STALE_DAYS = 7`, headroom over the longest regular market closure ~4 trading days) — a stale last close means the backfill is behind, and splicing today's live price would draw a misleading flat line with a *jump across the data gap* (this also closes the corner case where the frontend's 7-day pre-window baseline buffer is the only settled data, since the backend sees the buffered `from` and cannot otherwise tell buffer days from visible-window days); (c) a missing live price leaves the line ending at its last close. **No split adjustment** for the live point — `to == today` so the live quote already shares the `to`-day basis the historical closes are adjusted onto. **Same-endpoint composition** (not a separate frontend live-price fetch) deliberately removes the cross-request partial-failure mode (history loads but the live call fails, or vice versa) and keeps the basis/gap logic server-side in one place. Strictly this is a **Redis read of an already-fetched price, not a live *provider* call** — the "never a live provider call" property holds; only "serves *exclusively* from the settled fact tables" is relaxed. The live-price read is extracted to `MarketDataService.getLiveBenchmarkPricesByKey` (one invariant — the `getBatchPriceDetails` result keying + float→Decimal boundary — two readers: this and the per-position window-end `BenchmarkPriceService`, same "one invariant, two readers" rule that extracted `cumulativeSplitRatio`). Frontend `overlayBenchmark` needs no logic change — the appended point makes `lastKnownDate == today`, so its existing carry-forward fills the weekend rows flat and the today row takes the live value. **Freshness caveat:** the live point is only as fresh as the TanStack query (no `refetchInterval`; refetch on mount/focus, 5-min global staleTime) — identical cadence to the portfolio line (`usePortfolioMetrics` liveNav) and the KPI cards; no polling was added (out of scope). Wiring: `HistoricalDataModule` already imports `MarketDataModule` (which exports `MarketDataService`), so the injection adds no cycle.

## ADR-40 — Notification center v1: raw-string content, mark-all-read-on-open, page-load-only freshness, no producers yet

- **Status:** Accepted (2026-06-12).
- **Context:** the approved header design (Header.html) adds a notification
  bell between the "+ New" CTA and the avatar — red dot for unseen events,
  340px popup with timestamped items. The design demo tracked "seen" with a
  client-side localStorage last-seen timestamp; the real feature needs server
  state so the read status survives devices/sessions. Notification object is
  deliberately minimal: optional `title`, required `body`, optional `url`,
  `isRead`, `createdAt`.
- **Decision — server-side `isRead`, mark-all-read-on-open:**
  `GET /notifications` returns the latest 50 (plain array, newest first);
  `POST /notifications/mark-all-read` fires when the popup opens. The client
  snapshots the unread ids at open so the per-item "fresh" markers and the
  "N new" pill stay visible while reading, even though the cache (and the
  bell dot) clears immediately. The mark-all call is **optimistic and
  fire-and-forget** — owner-accepted simplification: on failure the user just
  sees the red dot again on the next page load. No scroll-to-read, no
  per-item read endpoints.
- **Decision — raw-string content, rendered at creation time:** `title`/`body`
  are stored as plain strings in the recipient's
  `UserSettings.preferredLanguage` at creation time; already-created rows keep
  their original language after a language switch. This consciously deviates
  from the "all copy in en + zh-TW" rule for *stored* content.
- **Decision — freshness is page-load only:** the header query does no polling
  and no focus refetch (the app-wide QueryClient already sets
  `refetchOnWindowFocus: false`); a notification created while the tab is open
  surfaces on the next load.
- **Decision — infrastructure only, no producers:**
  `NotificationsService.createForUser` is the internal producer API (the
  module exports the service); there is **no production create endpoint**.
  For local testing, `POST /notifications` (create addressed to yourself,
  validated DTO) exists **in development only** behind the Developer Tools
  "fire a notification" widget — the controller returns 404 when
  `NODE_ENV=production` (same anything-but-production convention as
  `DebugAdminService`, and 404 rather than 403 so the endpoint is
  indistinguishable from absent). First real producer candidate
  (recurring-entry generation) is tracked in `TODO.md`.
- **Consequences:** the `Notification` model carries `deletedAt`
  (convention 13 uniformity) although no delete API exists yet. `url` is an
  app-internal route path (in-app navigate; protocol-relative `//` excluded)
  or an absolute http(s) URL (new tab) — enforced at the dev endpoint's DTO
  (`NOTIFICATION_URL_PATTERN`) and mirrored by the web `classifyUrl` guard,
  which renders any out-of-contract `url` as a read-only item so a future
  producer can never turn `url` into an unvalidated navigation sink
  (javascript:/data:/bare-host strings get no click affordance). The unread dot derives from the latest-50 window, but mark-all-read
  clears **all** unread rows server-side, so an older-than-window unread row
  cannot wedge the dot on. The web type is named `AppNotification` — the DOM
  lib already declares a global `Notification`, and a missing import would
  silently bind to the browser type instead of failing to compile.
- **Rejected:** (a) localStorage last-seen timestamp (design demo's model —
  read state wouldn't survive a second device, and per-item `isRead` is what
  the owner specified); (b) i18n key + params content (retroactive language
  switching wasn't worth the indirection while no producers exist; revisit if
  system notifications multiply); (c) polling / SSE / WebSocket freshness
  (scope without a producer to justify it); (d) wiring the recurring-entry
  producer now (owner chose infrastructure-only v1).

**Amendment (admin announcements, 2026-07-04).** The **second** real producer (after ADR-41's
import-completion): `POST /admin/announcements` (AdminGuard) sends an admin-composed notification
to one user or ALL users via a new batch `NotificationsService.createForUsers` (one `createMany`
per 1000-recipient chunk, id-cursor paging). The render-at-creation-time contract drove the
compose shape: the admin supplies **both language variants** (`en` required, `zhTW` optional) and
the fan-out picks per recipient's `preferredLanguage`, falling back to `en` — content stays raw
strings, no i18n-key indirection added. The `url` (shared across variants) enforces the SAME
`NOTIFICATION_URL_PATTERN` contract as the dev endpoint, so the producer can't become the
navigation-sink exception. Fan-out is synchronous in the request (~100 statements at the 100k
target, rare owner-initiated action — async job deferred until it's slow in practice); it is also
**non-atomic across chunks** — a mid-fan-out DB error leaves earlier chunks delivered, and an
admin retry re-sends to those recipients (duplicate notifications, not data corruption). Both
residuals are owned by the deferred async-job design. No announcement audit trail (accepted at
owner scale; the admin-actions audit log is a TODO.md P3). Recipient rendering XSS-checked: the
web bell renders `title`/`body` via React text interpolation, never `dangerouslySetInnerHTML`.

## ADR-41 — Data import: server-side ImportSession convergence, canonical rows (never AI-generated CSV), sync preview / async exactly-once commit through the write hooks

- **Status:** Accepted (2026-06-13). Full design: `IMPORT_DESIGN.md`.
- **Context:** users migrating from Excel/Google Sheets need to bulk-import
  their transaction history. Two product routes: plain CSV upload, and an AI
  route for messy files (csv/xlsx + a prompt, chatbot-style). Most users do
  not share the app's position/transaction separation — they upload a flat
  transaction list and expect same-symbol rows to form a position.
- **Decision — one pipeline, converging on canonical rows:** both routes
  produce the same canonical staged row shape (`IMPORT_DESIGN.md` §4) inside a
  server-side `ImportSession`, then share one validator → preview → commit
  path. The AI route (later) emits canonical rows via structured output; it
  does NOT emit a CSV that gets re-parsed (re-parsing AI-generated CSV text
  reintroduces quoting/escaping failures for zero benefit), and its output
  can never bypass the validator (file content is untrusted → prompt-injection
  containment).
- **Decision — session-based preview/commit, not stateless:** the server
  stages what the user previews (rows + per-symbol resolution outcomes as
  JSONB on the session; ≤5,000-row cap keeps that small). Guarantees
  preview ≡ commit, survives tab close (the AI route's "never lose progress"
  requirement), and gives the async status a home. Commit is **exactly-once**:
  the `AWAITING_CONFIRMATION → COMMITTING` edge is a conditional `updateMany`
  — the atomic claim, same spirit as ADR-15; a repeat call gets 409.
- **Decision — sync preview, async commit:** parse+validate+resolve is
  synchronous (in-memory, user is waiting). Commit returns 202 and runs in an
  in-process fire-and-forget worker (no queue at ~100-user scale): one
  `$transaction` (raised timeout — Prisma's 5s default is too small) composing
  the EXISTING write hooks — `applyTransactionToBalance` per row,
  `recomputePositionDenormalized` once per position (per-row replay would be
  O(n²)), `evictNavSnapshotsFrom(earliest row date)` once — then post-commit
  best-effort primes (live price, StockAsset registration, backfill
  `primeKey`) mirroring `PositionsService.create`, then a completion
  notification (ADR-40 producer, rendered in the user's language at creation).
  Crash residual accepted for v1: process death mid-commit strands the session
  in `COMMITTING` (data itself rolls back); a boot-time stale-sweep is the
  designated hardening follow-up.
- **Decision — date semantics:** dates are `YYYY-MM-DD[ HH:mm[:ss]]` only
  (ambiguous `03/04/2025` forms rejected), interpreted in a per-import
  user-selected IANA timezone; **date-only rows anchor at 12:00 in that zone**
  — noon keeps the local and UTC calendar dates identical for every offset
  within ±12 (only +13/+14 shift — accepted), so rows land on the intended
  NAV/date-FX day (ADR-20/21). Future-dated rows are rejected per-row.
- **Decision — position matching is a per-import option** (`MERGE` |
  `CREATE_NEW`): groups form on `(symbol, assetType, currency)`; MERGE targets
  the newest live open position with the same resolved identity (STOCK:
  `canonicalSymbol` via exact-match `searchStockSymbols` resolution; CRYPTO:
  symbol-canonical `CryptoAsset` + required coingecko mapping) **and the same
  currency** (position currency is immutable). Commit re-verifies staged merge
  targets and fails loudly if one vanished — never silently re-resolves what
  the user previewed.
- **Consequences:** imported BUYs reduce cash like any transaction — v1
  deliberately allows negative balances (user adds historical deposits
  afterwards; frontend copy warns). v1 scope is BUY/SELL only;
  DIVIDEND/OTHERS stay manual. Sessions are workflow state, not user content:
  no `deletedAt`; expired (7d) uncommitted sessions are hard-deleted by a
  daily cron (documented internal-cleanup exception to convention 13);
  COMMITTED/FAILED kept for audit. CSV text arrives as `csvText` in a JSON
  body (≤5,000 rows under Fastify's 1 MiB default) — multipart enters only
  with the AI route's xlsx upload.
- **Rejected:** (a) AI outputs a CSV re-fed through the CSV parser (the
  original sketch — see convergence decision); (b) stateless preview/commit
  (client re-submits rows on confirm: preview≠commit possible, no natural
  idempotency, incompatible with async commit, AI route can't be stateless);
  (c) synchronous commit (proxy/HTTP timeout exposure, and the notification
  UX was wanted anyway); (d) raw-row inserts bypassing write hooks (balances/
  denormalized columns/NAV snapshots would silently diverge); (e) midnight
  date anchoring (shifts the UTC calendar day for eastern zones — a Tokyo
  midnight is 15:00 the PRIOR day UTC).
- **Amendment (2026-06-14, W2) — async validation + single server-state page,
  superseding the "sync preview" decision above:** symbol resolution (the slow
  Finnhub part) moved OFF the upload request. New lifecycle: `none → VALIDATING
  → (VALIDATION_FAILED | AWAITING_CONFIRMATION) → COMMITTING → (COMMITTED |
  FAILED)`; `DISCARDED` = manual escape. `POST /import/csv` now persists the raw
  CSV, creates the session in `VALIDATING`, fires a fire-and-forget validate
  worker (parse → row-validate → resolve), and returns **202** immediately; the
  client polls and renders Validating → preview / failed. Request-malformed
  problems (bad timezone / not-multipart / oversized) still 4xx-no-session;
  **CONTENT** problems (missing column, malformed, too many rows) now become a
  `VALIDATION_FAILED` session (failureReason carries the file code), not a 4xx.
  (1) **Single-WIP, DB-guarded:** at most one non-terminal session per user
  (terminal = `COMMITTED`/`DISCARDED`), enforced by a Postgres **partial unique
  index** `ON import_sessions(userId) WHERE status NOT IN ('COMMITTED',
  'DISCARDED')` (raw SQL in the migration — Prisma can't express it, so it is
  invisible to the schema, same caveat class as ADR-16; a future `migrate dev`
  must re-add it). A two-tab upload race → P2002 → 409 `IMPORT_SESSION_EXISTS`.
  `getLatest` returns ANY non-terminal session (so the single-state page renders
  the matching screen); a `FAILED`/`VALIDATION_FAILED` is sticky-until-discarded
  (Discard is the only reset — it sets `DISCARDED` and deletes the stored CSV).
  (2) **Raw CSV persisted** in a side 1:1 table `ImportSessionUpload` (FK
  cascade) so the hot session reads stay lean; deleted when validation leaves
  `VALIDATING` / on discard / on boot-sweep / by daily GC. RAM-safe vs holding
  many 10 MB buffers in memory; survives restart (worker decoupled from the
  request). (3) **Rate-limit-aware resolution:** the validate worker resolves
  via the Finnhub limiter's **`background` lane** (ADR-42),
  which WAITS for capacity up to a 24h budget rather than failing on a rate
  limit (never fabricates "invalid symbol" — `INVALID_STOCK_SYMBOL` only on a
  SUCCESSFUL search with no exact match). Budget exhausted → retryable
  `VALIDATION_TIMED_OUT`. Discard mid-run aborts (status re-checked before each
  symbol group + a conditional `updateMany WHERE status=VALIDATING` before the
  final write); an in-flight `acquire` is not interrupted (bounded waste: one
  symbol). (4) **Boot sweep (the designated hardening above, now built):**
  `OnApplicationBootstrap` flips orphaned `VALIDATING → VALIDATION_FAILED`
  (`VALIDATION_INTERRUPTED`) and `COMMITTING → FAILED` (`COMMIT_INTERRUPTED`) —
  runs before the HTTP server listens, so nothing is in flight; flip (not
  auto-resume) for simplicity. The daily GC also reclaims expired (7d)
  `VALIDATING`/`COMMITTING` as a backstop (their work is bounded ≪ 7d). (5)
  `totalRows`/`errorCount` are now **nullable** (null until validation completes
  — convention 14; never a fabricated 0).

## ADR-42 — Finnhub rate limiter: two-lane priority limiter (non-blocking `live` + waiting `background`) over the one global window

- **Status:** Accepted (2026-06-14). Code: `src/market-data/finnhub-rate-limiter.service.ts`.
- **Context:** Finnhub's quota is a single global 60 calls/60s (the app caps at
  58, a 2-call buffer). Before, ONE non-blocking sliding-window limiter served
  every caller; on a full window it just returned false. That was fine while all
  callers were latency-sensitive, but CSV-import symbol resolution (ADR-41 W2)
  needs to WAIT for capacity instead of failing — and during market hours the
  held-ticker price-refresh cron can saturate the window, starving resolution.
- **Decision — two priority lanes over the one shared window, counted per-lane:**
  - **`live`** (default — on-demand quote / symbol-info / user-typed search /
    the refresh cron) stays **non-blocking**: `tryConsume('live')` returns false
    on a full window (caller throws 503 or skips-and-retries, unchanged). Every
    existing call site is untouched (default lane).
  - **`background`** (deferrable bulk work — currently only import resolution)
    uses `acquire(deadlineMs)` which **WAITS** for a free slot, polling until the
    oldest in-window call expires, up to a caller deadline; on deadline it
    resolves false (caller maps that to a retryable failure, never a fabricated
    value).
  - **Demand-gated reserve:** while ≥1 background acquirer is waiting, `live` is
    additionally capped at its OWN window usage reaching `MAX − BG_RESERVE`,
    leaving the reserve free for background. `BG_RESERVE = floor(MAX/2) = 29`
    (owner's choice — half). No background demand → live uses the full 58
    (untouched); both contend → the split settles ~29/29; live idle → background
    bursts to 58. The reserve uses live's ACTUAL slack (never assumes off-hours).
- **Scalability:** the lane model is general — a new background consumer just
  calls `acquire`; multiple background consumers share the lane by independent
  polling (rough FIFO, adequate at ~100-user scale; a strict queue is a future
  change). Historical backfill could fold into `background` too, but today it
  uses other providers (CryptoCompare/Binance/Yahoo), not Finnhub — so import
  resolution is the only current `background` consumer.
- **Rejected:** (a) a separate limiter per job (the Finnhub quota is global —
  separate windows would over- or under-subscribe it); (b) capping `background`
  at a fixed share (it should burst to the full window when live is idle); (c) a
  fixed off-hours schedule for the reserve (market hours differ per exchange and
  Finnhub serves more than US prices — gate on actual live demand instead).

## ADR-43 — First LLM/AI infrastructure: provider-neutral `llm/` module over OpenRouter (OpenAI-compatible seam), live-free-models, per-user caps deferred to a pre-alpha gate

- **Status:** Accepted (2026-06-17). Milestone 1 of the AI-import feature (ADR-41)
  and the FIRST AI infrastructure in the backend. Plain chat only — no import
  context yet (`GET /llm/models` + `POST /llm/chat`).
- **Context:** the AI-import route needs an LLM. Owner requirements: (a) do not
  hard-couple to one vendor, (b) owner controls the selectable model set, (c) the
  user picks a model, (d) free models for dev. Provider chosen: **OpenRouter**, an
  aggregator exposing an OpenAI-Chat-Completions-compatible API.
- **Decision:**
  - New `src/llm/` module. `LlmService` is a provider-NEUTRAL facade (speaks
    `LlmChatMessage` / `LlmChatResult` / `LlmModel`; never names OpenRouter). All
    OpenRouter + `openai`-SDK specifics live in `providers/openrouter.provider.ts`.
    The decoupling seam is the OpenAI chat message shape (the de-facto standard), so
    a provider swap re-implements ONE file — not the controller, DTOs, or HTTP
    contract. Mild coupling accepted; no DI-token multi-provider registry (avoid
    over-engineering for one provider).
  - Transport = the official **`openai`** npm package with `baseURL` →
    `https://openrouter.ai/api/v1` (NOT `@openrouter/sdk`, whose `chat.send` shape
    would recouple). **Non-streaming** for v1 (streaming deferred). App-side 60s
    timeout (OpenRouter documents no default).
  - **Free-model predicate** = id ends `:free` AND `pricing.prompt === "0" &&
    pricing.completion === "0"`, applied to the live public `GET /api/v1/models`
    catalog (cached in-process ~1h). NEVER a hardcoded list — free ids drift (proven
    live: `deepseek/deepseek-chat-v3-0324:free` is no longer free). The predicate is
    ONE exported function (`isFreeModel`) so widening the selectable set later (e.g.
    a paid "DeepseekV4-Flash") is a one-line change.
  - `POST /llm/chat` is **permissive** — accepts any model id the client sends (no
    free-only server guard; owner will switch to a paid model soon). Defensive
    payload bounds only (≤50 messages, ≤16k chars each).
  - **Unset `OPENROUTER_API_KEY` → 503** on both endpoints (optional-provider
    convention, mirrors `google-auth.service.ts`); CSV import unaffected.
  - Error mapping: 429 → 429; 400 (bad model/params) → 400; everything else (401 bad
    key, 402 credits, 5xx provider) → 502. A null/empty model reply raises 502 — never
    a fabricated `""` (convention 14). `usage` is `null` when absent, never a fake 0.
  - A sha256-hashed, truncated `userId` is sent as OpenRouter's `user` field for
    upstream abuse attribution (never raw PII).
- **Deferred — pre-closed-alpha GATE (`TODO.md` P1):** per-user cost + rate caps. All
  users share ONE key, hence one free-tier daily quota (~50–1000 req/day) and one paid
  balance — a single user can exhaust AI for everyone / burn real credits. Owner
  accepted this for solo testing and will cap before alpha. Also deferred: streaming;
  the import-specific structured-output canonical-row extraction + prompt-injection
  containment (those are the AI-import A1 milestone, not plain chat).
- **Smell on record:** free models 429 frequently (provider-side throttling — observed
  live: 2–3 free models 429'd before one replied). The chat surfaces a clean 429; the UI
  must show a "retry / try another model" state, not a generic error.
- **Rejected:** (a) `@openrouter/sdk` (recouples via `chat.send`); (b) a hardcoded
  free-model list (drifts); (c) a free-only server guard (owner wants a paid model
  soon); (d) building caps now (owner explicitly deferred for solo dev); (e) streaming
  in v1 (more Fastify/SSE plumbing; non-streaming proves the pipe first).
- **Amendment (Milestone 2, 2026-06-18) — paid single model + the converter foundation.**
  The owner funded the account and chose **only DeepSeek V4 Flash**
  (`deepseek/deepseek-v4-flash`). So the free-model decisions above are SUPERSEDED:
  the live free-catalog fetch + `isFreeModel` + the cache are **removed**; the selectable
  set is now a **decoupled config allow-list** (`src/llm/llm.config.ts`,
  `LLM_ALLOWED_MODELS` — one entry today; adding/swapping is a one-line edit). The
  provider seam shrank — `listFreeModels` dropped from `LlmProvider` (the provider just
  executes a given model); `LlmService` owns the allow-list + `listModels()`.
  `POST /llm/chat` is **no longer permissive** — it rejects (400) any model not in the
  allow-list (a cost guard, real money now). `GET /llm/models` returns the config (no
  network). The plain-chat endpoints/UI are KEPT for now (the earlier "remove, go
  session-scoped" was premised on building persistence now — deferred). Also added a
  standalone, tested **csv/xlsx→plaintext converter** (`src/import/ai/file-to-text.ts` +
  the `npm run import:convert` dev CLI; `exceljs` for xlsx — chosen over the stale
  `xlsx`/SheetJS npm pkg with CVE-2023-30533/CVE-2024-22363) as the foundation for the
  DEFERRED AI file-import: the real flow is **file-first** (first message = a csv/xlsx +
  optional instruction → convert to text → LLM → structured rows that converge at the
  canonical row shape (IMPORT_DESIGN §4), NOT a re-parsed CSV string → the existing
  preview/commit; chat-to-modify). The converter is CLI-only (trusted input) for now —
  its untrusted-upload hardening (decompression/"zip bomb" + malformed-XML bounds) is a
  `TODO.md` item for when it's wired to the upload path.
- **Amendment (Milestone 3, 2026-06-18) — the file-read verification endpoint.** To prove
  the model can actually read & understand an uploaded file BEFORE building the full
  persisted file-first session, added an interim **stateless** endpoint `POST /import/ai/chat`
  (in the import module, not `llm/` — it's an import concern that depends on `LlmModule`).
  multipart `files[]` (csv/xlsx, **combined ≤ 2 MB**, ≤ 10 files) + a `payload` JSON
  `{ message, history }`; the server converts the files to text, composes a **system-framed**
  prompt (`buildFileChatMessages` — the file text goes in a server-owned SYSTEM message so a
  caller can't inject system instructions; the client only sends user/assistant history),
  runs the configured model via `LlmService.getDefaultModelId()` + the existing allow-list
  guard, and returns the model's **free-text answer** about the files. Decisions: (a) NOT a
  tweak to `/llm/chat` — that DTO caps content at 16k chars/message, which a file's text
  blows past, and the import endpoint needs multipart + server-side composition; (b) the
  model is **server-chosen** (the user doesn't pick), single-source-of-truth via the
  allow-list; (c) **stateless / ephemeral** — no persistence, no `ImportSession`, no
  structured extraction (those stay the deferred file-first milestone); each turn re-sends
  the files (VOICED cost: a near-2 MB file is re-sent + re-converted + re-prompted every
  turn — fine for a personal verification, the real flow will persist + convert once);
  (d) since this is the converter's FIRST untrusted (auth-gated) caller, the **cheap
  hardening landed now** — combined-byte cap, file-count cap, and a converted-output char
  cap (`AI_IMPORT_MAX_CONVERTED_CHARS`) as a decompression backstop. RESIDUAL (still on
  `TODO.md`): exceljs parses the whole workbook into memory before the output cap can
  measure it, so a true zip-bomb OOM is only mitigated (compressed cap + owner-only), not
  eliminated — the deeper streaming/timeout hardening is still required before non-owner
  alpha users. The M3 free-text answer is **replaced** (not extended) by structured-row
  extraction in the deferred milestone.
- **Amendment (Milestone 3 revised, 2026-06-19) — server-side persistence + the design split
  view; SUPERSEDES decision (c) above (stateless) and the `POST /import/ai/chat` endpoint.** The
  owner flagged resumable persistence as critical (it had been *designed* earlier then deferred,
  never built) and pointed to the claude.ai design (split view: chat left + preview pane right).
  So the AI chat is now **server-side & resumable**, REUSING `ImportSession(source=AI)` with a new
  non-terminal status **`AI_CHATTING`** (auto-covered by the single-WIP partial unique index — no
  index change) + two child tables: `ImportChatMessage` (the conversation) and `ImportChatFile`
  (each file's CONVERTED text — a cold column, never on display reads). Endpoints replace the
  stateless one: `POST /import/ai/sessions` (first message, multipart), `POST /import/ai/sessions/
  :id/messages` (follow-up, JSON — no re-upload, the server holds the files+history), `GET
  /import/ai/sessions/:id` (resume); **resume** rides the shared `GET /import/sessions/latest`
  (branch on `source`) and **discard** the shared `POST /import/sessions/:id/discard` (now also
  frees the chat files' text). Decisions: (a) REUSE `ImportSession` not a dedicated table — the
  `ImportSource` enum + single-WIP "shared with CSV" were pre-designed for this (ADR-41), and it
  inherits the cleanup cron, TTL, getLatest, discard; AI rows carry empty `rows`/`symbols` + a
  placeholder `positionMatching` until extraction (A1). (b) **Persist a turn only TOGETHER with
  its model reply** — the model is called BEFORE any write, so a failure leaves no dangling
  half-turn and stored history always alternates; retry re-sends the same message. (c) **Single-WIP
  pre-check before the paid model call** (avoid wasted spend when a WIP session exists); the DB
  partial index is the race-safe guard (P2002 → 409). VOICED residual: in a true double-submit
  race both turns may call the model before one create 409s — rare wasted spend, accepted. (d)
  Concurrent appends to the same session compute `seq` from a non-transactional count → a rare seq
  collision under simultaneous sends (single-user verification — accepted; ordering also falls back
  to `createdAt`). (e) **Timezone**: the owner flagged the design's tz select; for Q&A nothing
  interprets dates, so the VISIBLE control is omitted and the user's journal-default tz is captured
  on the session for when extraction lands. The UI is rebuilt to the design's split view; the right
  preview pane is an honest **"Nothing parsed yet"** placeholder (the slot the shared `ImportReview`
  fills in A1). Still NO structured extraction / preview / commit.
- **Amendment (A1, 2026-06-21) — structured CSV extraction → preview → commit.** The M3 Q&A probe
  becomes the real import: the model turns messy uploaded csv/xlsx into ONE canonical CSV that flows
  through the EXISTING CSV validate pipeline and stages a preview the user confirms. Owner-settled
  design choices:
  - (a) **Output = raw CSV + an `ERROR:` sentinel** (NOT `response_format: json_schema`). The model
    returns only the canonical CSV (header interpolated from `IMPORT_FIELDS`), or a single
    `ERROR: <reason>` line to refuse (prompt injection / no usable data). Chosen over strict JSON
    structured-output because a flash model's `json_schema` adherence over OpenRouter is unreliable,
    and the raw CSV plugs straight into the proven `parseImportCsv` path with the least new plumbing.
    The raw CSV is **never** shown in chat (owner's rule) — the assistant bubble is a short localized
    summary; the data appears only in the right preview pane.
  - (b) **Single validation source of truth.** The shared `ImportValidateService.validateCsvText`
    core (CSV-text → staged rows+symbols+counts) is extracted and run by BOTH routes, so the AI
    output is re-parsed, re-validated, and **re-resolved** server-side exactly like a human CSV — the
    real prompt-injection containment (a fabricated row can't smuggle an unresolvable ticker or a bad
    number past commit; the human Confirm is the last gate).
  - (c) **ASYNC turn + new `AI_EXTRACTING` status** (mirrors CSV async validate). The request
    persists the instruction, claims `AI_EXTRACTING`, returns; a fire-and-forget worker calls the
    model → validates → stages the preview. The user can LEAVE the page mid-turn. **Every user
    message re-extracts and REPLACES the preview** (no Q&A mode). Refusal/truncation/parse-failure
    revert to `AWAITING_CONFIRMATION` (keep the prior good preview) or `AI_CHATTING`.
  - (d) **Truncation is loud:** a `finishReason==='length'` reply (the output-token cap is 300k, a
    requested ceiling against DeepSeek's unverified real max) is NEVER parsed — it surfaces a "too
    large" bubble (convention 14). AI extraction targets small/messy files; bulk clean data stays the
    CSV importer (20k-row cap).
  - (e) **Commit + discard + latest reuse the existing source-blind endpoints** — Confirm =
    `POST /import/sessions/:id/commit` (claims `AWAITING_CONFIRMATION → COMMITTING`, same commit
    worker); the AI session DTO is a **superset** of `ImportSessionResponseDto` (+ files + messages)
    so the right pane reuses the same `ImportReview`. First-message screen carries timezone +
    MERGE/CREATE_NEW (drive the commit, mirroring the CSV upload step).
  - (f) **Hardening:** `seq` got a DB `@@unique([sessionId, seq])` backstop (the single-flight
    invariant was runtime-only); the untrusted `ERROR:` reason is sanitized + length-capped before
    storage. Standalone prompt file `prompts/csv-extraction.prompt.ts`. Per-user cost/rate cap stays
    the deferred pre-alpha gate — this endpoint (full file text re-sent every turn + up to 300k
    output) is its worst case.
- **Amendment (converter hardening, 2026-06-21) — make the xlsx→text path safe for untrusted uploads.**
  Until now the converter only had the cheap M3 guards (compressed-byte cap, file-count cap, converted-
  output char cap measured AFTER parse); `exceljs.xlsx.load` fully decompresses a workbook into memory
  BEFORE any cap can measure it, so a zip-bomb (an xlsx is a zip that can inflate to GBs) could OOM the
  request thread. `file-to-text.ts`'s xlsx path now defends in **three layers**:
  - (1) **Pre-parse ZIP central-directory scan** (`src/import/ai/zip-inspect.ts`, hand-rolled, ~no deps):
    reads ONLY the EOCD + central-directory headers (no decompression) and sums each entry's **declared**
    uncompressed size, rejecting (`XLSX_TOO_LARGE`) before exceljs touches the bytes. This is the primary
    bomb defence: a single-layer xlsx must declare honest uncompressed sizes for any unzipper, so an
    honest-metadata bomb is rejected with ZERO decompression. ZIP64 + too-many-entries also rejected; the
    CD walk is bounded by the buffer (no OOB read / unbounded loop).
  - (2) **During-parse caps** — row / cell / output-char counters inside the iteration bail early
    (`XLSX_TOO_COMPLEX`), bounding complexity + the materialised text.
  - (3) **Parse timeout** — `Promise.race` against `parseTimeoutMs`. Caps are converter-local `XlsxLimits`
    (injectable so tests trip them with tiny values, not slow many-row fixtures). New codes map to
    localized lines (`import.ai.fileError.tooLarge`/`tooComplex`, en+zh-TW).
  - **Chosen over** (a) the **streaming reader** (`ExcelJS.stream.xlsx.WorkbookReader`): with `styles:
    'ignore'` date cells come back as serial numbers, CHANGING the converted text the model reads, and
    `styles:'cache'` re-adds a memory sink — the declared-size pre-check fixes the OOM at lower
    behavioural risk and keeps the tested in-memory output. (b) **Adding a zip dep** (yauzl): a small,
    thoroughly-unit-tested hand-rolled CD scan keeps the dep surface small (the during-parse caps +
    timeout are the backstop if the scan ever mis-parses → graceful degradation, not a bypass).
  - **Accepted residuals** (documented, sized to owner scale): conversion runs on the **request thread**
    and a `Promise.race` timeout cannot CANCEL exceljs's in-flight `load`; a **lying-metadata** bomb
    (declares small, inflates huge) slips past layer 1 and is bounded only by layers 2–3 + the upstream
    ≤2 MB compressed fuel cap. A hard decompressed-byte cap at the inflate layer (custom unzip / streaming)
    + moving conversion into the async worker stay deeper follow-ups, only material if the 2 MB compressed
    cap is raised or the threat model widens.

## ADR-44 — User roles (RBAC-lite) + per-user monthly AI USD cost cap: DB-driven role→entitlement values over a code catalog, env-seeded owner admin, soft-ceiling spend gate

**Context.** Three needs surfaced together: (1) the owner account must have the highest privilege;
(2) friends should get premium-for-free; (3) the deferred pre-alpha AI cost gate (ADR-43 / `TODO.md`
P1) must actually cap per-user monthly AI spend (default ~\$0.20/mo). A fixed `UserSettings.subscriptionTier`
enum (FREE/PREMIUM — dormant, gating nothing) is too rigid for "add a new comped cohort with its own
ability set" without a schema/enum change each time.

**Decision — model abilities as roles, not a tier.**
- **`Role` + `UserRole` (RBAC-lite).** A user holds 0..N named roles (`admin`, `vip`, `beta`, `paid`
  seeded; `beta`/`paid` are no-op today). Deliberately named **role**, NOT "tag" — the user-facing
  `Tag` entity (position/transaction labels) already owns that word. `UserRole.expiresAt` null = never
  expires; a past expiry is ignored by the resolver (so comped access can auto-lapse).
- **Role→ability VALUES live in the DB (`Role.entitlements` JSON), runtime-editable** via the admin
  API. **Which KEYS exist + their type + compose-rule + default floor live in a CODE catalog**
  (`src/entitlements/entitlements.catalog.ts`). The catalog (a) keeps enforcement type-safe and (b)
  **validates every admin write** (`validateEntitlements` rejects unknown keys / wrong-typed values),
  so a typo can never silently disable a cap. This is the reconciliation of the owner's "I want to
  edit limits at runtime" with "enforcement must stay safe": values are data, the schema of values is
  code. Initial keys: `ai.monthlyUsdCap` (decimal, compose **max**, floor `"0.20"`), `access.admin`
  (boolean, **OR**, default false — gates the AdminGuard), `features.premium` (boolean, OR, reserved,
  not gating anything yet). Decimal entitlements are decimal STRINGS (convention-9 contract).
- **Composition across a user's roles** (`composeEntitlements`, pure/tested): numeric → **max** (most
  generous), boolean → **OR**, both anchored at the catalog floor; malformed/below-floor values can
  only ever RAISE, never lower. Effective entitlements resolved per-request (`EntitlementsService`,
  no cache yet — admin checks are rare, the AI check is one per turn).
- **AI cost metering = `AiUsageLedger` (one row per `userId` + UTC `"YYYY-MM"`).** Real USD cost is
  captured from OpenRouter (`usage: { include: true }`) and **atomically** accumulated via a raw
  `INSERT … ON CONFLICT DO UPDATE SET costUsd = costUsd + EXCLUDED.costUsd` (Prisma `upsert()` is
  SELECT-then-INSERT/UPDATE and would race the first-call-of-the-month insert → lost increment; the
  raw statement mirrors the write-hooks' atomic `{ increment }` convention). The cap is enforced at
  the single chokepoint `LlmService.chat()` (both `/llm/chat` and the AI-import extraction funnel
  through it) plus a synchronous pre-check at the AI-import entry (the extraction worker is async).
- **`reachedAiUsageCap: boolean` on `GET /user/settings`** is the ONLY budget signal exposed to the
  client (UI pre-blocks the AI send; the API still rejects with 429 as defence-in-depth). The cap
  value and running spend stay **server-internal** — owner's explicit non-transparency choice.
- **Owner bootstrap = env `ADMIN_EMAILS`** (comma-separated): promoted to the `admin` role at boot
  for existing users AND in the signup / Google-sign-in user-creation paths for new ones. The dev
  `admin@admin.com` account (`DebugAdminService`) + the local password-login shortcut are **removed**
  — locally the owner signs in via Google, which then carries admin.
- **`subscriptionTier` column dropped outright** (dead/dormant — roles supersede it).

**Soft ceiling (accepted).** The gate blocks the NEXT call once accrued spend ≥ cap; a single
in-flight call can overshoot because cost is only known after the provider responds. With a paid
flash model and an AI-import turn capped at 300k output tokens, a single large extraction is a
meaningful fraction of \$0.20, so the default cap permits only a couple of large extractions and may
overshoot once — owner's chosen number, flagged for awareness.

**Alternatives considered.** (a) Keep/extend the `subscriptionTier` enum — rejected: a new cohort
needs a new enum value + code each time. (b) A code-only entitlement map (assignment in DB, values in
code) — rejected by the owner in favour of runtime-editable DB values (this ADR's hybrid keeps it
safe via the catalog). (c) A full DB permission system where the KEY SET itself is data + an admin UI
to define new ability types — deferred as overkill at solo/owner scale; the code catalog is the
type-safe seam and a new key is a one-line code add.

**Deferred / residuals.** Per-user **rate** cap (req/hour, req/day — the other half of the ADR-43 P1
gate; the cost cap here handles the money risk, rate/abuse of the shared free-tier quota remains a
smaller follow-up). The admin **frontend panel** (assignment is via the admin API for now). Role
seeding is **create-if-missing** (re-seed never overwrites an admin's runtime edits → a changed seed
default won't propagate to an already-seeded DB; acceptable). `EntitlementsService` does one DB read
per admin/AI check (no cache). OpenRouter `cost` is an untyped provider extension read via a boundary
cast — a missing cost under-counts (logged), it does not corrupt the ledger.

**Amendment (trial period, 2026-06-22).** A new seeded `trial` role (`ai.monthlyUsdCap` = `$1`) is
**auto-granted to every new user on signup** (both the email and Google paths, inside the same
creation `$transaction`, via `RolesService.grantSignupRoles` which also does the owner-admin grant) —
the default `$0.20` floor is too tight for a new user finding their feet. The trial lasts **14 days**,
then **auto-removes itself AND resets the user's usage to 0**, so they step straight from `$1` down to
a fresh `$0.20` with **no capped window**. The two end-actions (drop the cap, zero the spend) must be
**atomic**, which drove the key design choice: the trial grant deliberately carries **no
`UserRole.expiresAt`** — the resolver drops an expired role's effect the *instant* `expiresAt` passes,
which would re-introduce a capped gap (cap already `$0.20`, but the accrued trial spend not yet reset
→ immediately re-capped). Instead `TrialExpiryService` (a daily `@Cron` at 03:30 UTC) is the **sole
actor**: it finds trial assignments whose `UserRole.createdAt` is older than 14 days and, per user in
one `$transaction`, **deletes the `UserRole` row + deletes the current-month `AiUsageLedger` row**. So
the `$1` cap keeps applying until the sweep runs (the trial may last up to ~1 day past 14 — generous,
intended), and removal + reset land together. Idempotent (`deleteMany`, so a concurrent/repeat run is
harmless) and catch-up-safe (a missed day's trials are found next run; per-row failures are logged,
never crash the sweep). **Chosen over** (a) reusing `expiresAt` + a separate reset cron — rejected:
the resolver-instant-lapse vs cron-lag reset is exactly the capped gap; (b) a dedicated
`trialEndsAt`/`removeAt` schema column — deferred: `createdAt + 14d` needs **no migration** and one
fixed-length trial doesn't justify a per-row field (add it only if variable-length trials are ever
needed). **Residuals:** the trial is granted to the owner too (admin `$100` dominates — harmless); a
`trial`+`vip` user's usage is also zeroed at trial end (harmless over-generosity); the sweep zeros the
**current** month at run time, so a cron down across BOTH trial-end and a month boundary would target
the wrong month (normal daily operation runs same-month — accepted); **only new signups** get the
trial (no retroactive backfill); not abuse-hardened against delete-and-re-signup (accepted at owner
scale).

**Amendment (admin-panel read surface, 2026-07-04).** The deferred admin panel started landing; its
read side reshaped this ADR's API surface:
- **`GET /admin/users` became a paginated, searchable list** (`page`/`pageSize`≤200/`search` —
  case-insensitive substring on email OR name, newest signup first), **replacing** the exact-email
  lookup (`?email=`). A breaking contract change made freely: no UI consumed the old endpoint (only
  the owner's raw HTTP calls) and search subsumes it. Role assignments now carry `grantedAt`
  (`UserRole.createdAt`) everywhere they are returned.
- **`GET /admin/users/:id`** (new, `AdminUsersService`) — "account + usage" detail: `hasPassword`,
  `identityProviders`, raw `lockedUntil`, roles, server-computed `trialEndsAt` (grant + 14d,
  mirroring `TrialExpiryService` — the client never learns the constant), and
  `aiUsage { periodMonth, spentUsd, capUsd }`. **This narrows the non-transparency choice
  deliberately**: "cap and spend stay server-internal" holds at the USER boundary; the ADMIN
  boundary is the bill-payer, who could already read the ledger via SQL. Scope guard: no portfolio
  content, never any security material (the password column is read solely to derive
  `hasPassword`).
- **`GET /admin/entitlement-catalog`** (new) — read-only projection of the code catalog
  (`[{ key, type, compose, default }]`) so the panel's role editor is GENERATED from the catalog: a
  new entitlement key added in code appears in the UI with no web change, and the UI can never
  offer a key the validator would reject.
- **`isAdmin: boolean` on `GET /user/settings`** — gates only the admin nav entry. Cosmetic by
  design: the AdminGuard (404 for non-admins) stays the real gate, and the flag reveals nothing
  about other users. On the settings-UPDATE response it is computed best-effort post-transaction
  (same degrade-to-false principle as `reachedAiUsageCap` there — a read blip must not fail a
  committed write; a transient `false` merely hides the nav entry until the next read).
- **Residual (accepted):** the list's `search` runs an unindexed leading-wildcard ILIKE over
  `User.email`/`User.name` (+ an unindexed `createdAt` sort) — a table scan at the ~100k-user
  target. Accepted because the admin surface has a single low-concurrency actor (the owner);
  revisit (pg_trgm GIN like `stock_assets.name`, ADR-49) only if admin access ever widens.
- **`GET /admin/ai-usage`** (month spend report) + three **remediation actions** (unlock /
  sign-out-sessions / reset-ai-usage). Notable choices: (a) a past month's `capUsd` is **null**,
  never today's cap against yesterday's spend (historical caps aren't stored — ADR-06 spirit:
  don't fabricate a comparison); (b) page caps resolve via a new
  `EntitlementsService.resolveEffectiveBatch` (ONE query per page; `resolveEffective` now
  delegates to it so the expiry rule stays single-sourced); (c) the admin sign-out performs the
  SAME two writes as the user-facing `/auth/sign-out-other-sessions` (watermark bump +
  trusted-device revoke, ADR-34) but **directly on Prisma inside AdminUsersService** — AdminModule
  must not import AuthModule (documented one-way dependency: AuthModule imports AdminModule for
  signup grants), so the tiny write pair is duplicated with a cross-reference comment rather than
  forcing a module cycle; and there is NO fresh-JWT reissue (the target isn't the caller — an
  admin targeting themselves signs themselves out, UI warns); (d) reset-ai-usage deletes the
  current-month ledger row (identical to the trial-expiry reset; same benign in-flight-call
  residual class). Second accepted-scan residual: `AiUsageLedger` has no `periodMonth`-leading
  index (the unique is `(userId, periodMonth)`), so the month report scans a table that grows
  ~users×months — same single-admin-actor acceptance as above, but the more likely future revisit
  since it grows monthly.

## ADR-45 — Symbol search resilience: a reserved Finnhub `search` lane + local-DB fallback + cold-start cache hydration

- **Status:** Accepted (2026-06-27). Extends ADR-42 (Finnhub limiter); refines
  ADR-27 (StockAsset name source). (ADR-49 later made the DB **fallback** complete
  for US via off-hours enumeration, but keeps this Finnhub-first ORDER — a DB-first
  flip was tried and reverted, see ADR-49.) Code:
  `src/market-data/finnhub-rate-limiter.service.ts`,
  `src/market-data/market-data.service.ts`, `src/market-data/market-data.controller.ts`,
  `src/redis/redis.service.ts`.
- **Context:** Users frequently saw "Symbol lookup failed. Please retry in a
  moment." when typing a ticker. Interactive symbol search shared the `live`
  Finnhub lane with on-demand quotes and the 60s price-refresh cron, which can
  drain the 58/60s window — and on a full window search just threw 503. There was
  no local fallback: `searchStockSymbols` only ever read Redis then Finnhub, and
  the StockAsset write-through left `name` null (Yahoo-only, ADR-27), so the DB
  held no usable search source. A cold restart left Redis empty, so every search
  re-hit Finnhub until the cache re-warmed.
- **Decision — three independent, composable measures:**
  1. **A third `search` lane with a HARD reserve.** `SEARCH_RESERVE = 3` slots are
     held back from BOTH non-search lanes UNCONDITIONALLY (not demand-gated like
     `BG_RESERVE`) — search is non-blocking, so by the time it asks for a slot it
     is too late to free one. The lane is the EXPLICIT interactive discriminant:
     the `/market/stock-search` controller passes `{ lane: 'search' }`; the import
     resolver's lanes (`live` no-deadline default / `background` with deadline) are
     unchanged. This also fixed a latent bug where the import live-default was
     consuming the search reserve. Background's worst-case floor under full
     three-way contention drops from `BG_RESERVE` (29) to 26 — accepted.
  2. **Resolution order Redis → Finnhub → local DB → error, INTERACTIVE-only.** On
     the `search` lane, a missing slot OR a thrown Finnhub call degrades to the
     local `StockAsset` master instead of failing the user. The DB fallback mirrors
     Finnhub by matching symbol-prefix AND company-name, as a TWO-STEP query
     (symbol matches fetched in their own budget first, then name matches fill the
     remainder) so an exact/prefix hit is never crowded out by name noise. It is
     **not** cached in Redis (a degraded snapshot must not block a fresh Finnhub
     result for the 24h TTL), and an empty DB result RE-RAISES the rate-limit error
     rather than fabricating an empty "no matches" (gap policy, ADR-06). The
     `live`/`background` lanes keep provider-only behavior — an import must never
     resolve a symbol from a possibly-stale local row.
  3. **Eager name at write-through + cold-start hydration.** The Finnhub
     write-through now seeds `StockAsset.name` from the search `description` as a
     PROVISIONAL name (empty → null, never ""; refines ADR-27 — Yahoo remains the
     canonical refresh source, this just fills it immediately), and fills the name
     on pre-existing pending rows (skipped when every row was newly inserted). On a
     cold boot `MarketDataService.onApplicationBootstrap` warms the query-keyed
     cache from the DB (exact-symbol entries only — `stock_search:{SYMBOL}` →
     single-match — since the cache is query-keyed but the DB symbol-keyed),
     guarded to cold-start (`RedisService.hasKeyMatching` SCAN) and written with
     `NX` so it never clobbers a live result.
- **Scalability:** the DB fallback + hydration queries hit `stock_assets`, a
  bounded GLOBAL listing master (not per-user); the name-substring match is an
  accepted unindexed scan on the rare degraded path; hydration is capped (5000,
  logged) and pipelined, off the request path. Fits the ~100k-user target.
- **Rejected:** (a) a demand-gated search reserve (impossible for a non-blocking
  lane — nothing waits to gate on); (b) inferring "interactive" from `lane !==
  'background'` (the import live-default is also non-background — the lane must be
  the explicit signal); (c) caching the DB-fallback result in Redis (would poison
  the cache until the TTL once Finnhub recovers); (d) leaking "rate limited" to the
  user (kept the generic "retry in a moment" copy — owner's choice; the planned
  off-hours StockAsset hydration should make the degraded path rare in production).

## ADR-46 — Compare-by-tag on the performance chart: a tag-basket time-weighted return, recomputed per request, sharing the portfolio chart's chaining

- **Status:** Accepted (2026-06-29). Backend: `src/portfolio/calculators/basket-sweep.ts`
  (`sweepBasketSeries`), `src/portfolio/nav-history.service.ts`
  (`getBasketNavHistory` + the shared `loadHistoryResolvers` extraction),
  `src/portfolio/portfolio.controller.ts` (`?tag=` branch). Frontend:
  `src/components/dashboard/performance/` (`TagPicker.tsx`, `PerformanceChartCard.tsx`,
  `performanceSeries.ts` `dropEmptyBasketDays`, `ChartTooltip.tsx` `navLabel`),
  `useNavHistory`/`getNavHistory` tag param. Builds on ADR-37 (TWRR), ADR-38
  (nav_snapshot store), ADR-39 (client-side TWRR chart line).
- **Amended 2026-06-29 (total return):** decision point 2 below ("price + FX,
  dividends excluded") is **superseded**. The basket now includes the user's
  **journaled DIVIDEND/OTHERS income** (an `INCOME` event in `basket-sweep.ts` →
  added to `pnl`, never to the gross-exposure `nav`), so the basket line is
  **total return** (price + FX + journaled income, net of fees). Benchmarks became
  total return in the same release (**ADR-47**), so basket-vs-benchmark stays
  apples-to-apples — the original "exclude dividends to match price-return
  benchmarks" trade-off is no longer needed. The basket and the whole-portfolio
  line agree on income in *absolute* base amount (both fold the same
  `transactionCashEffect = +amount`) but NOT on the per-day *%* — the basket
  chains income over gross exposure (no cash), the portfolio over total NAV (cash
  included). Limitations (honest gaps, never fabricated): (a) **unjournaled**
  dividends are missed (manual-journal; positions are NOT auto-dividend-ingested);
  (b) income realised on a day the **whole basket holds nothing** (gross exposure
  0) has no exposure base — it lands on a `nav:0` row the client's
  `dropEmptyBasketDays` drops; it survives an exit→re-enter (lumped into the next
  held day) but a dividend journaled after a *final* exit is not charted (see
  `TODO.md`).
- **Context:** Users wanted to compare a *subset* of positions (those carrying one
  tag) against the benchmarks — "how is my defensive basket doing vs SPY?". NAV is
  meaningless for a sub-basket; only the rebased % return is. The chart already
  plots everything as % rebased to 0% (ADR-39), so a basket slots onto the same
  axis. The design study (Claude Design) reasoned against a *mock* and concluded
  the only blocker was data; but our real infra HAS daily per-position history
  (TimescaleDB hypertables) and the `nav-sweep` engine already revalues every
  position daily — so a synthesized series was never an option (it would violate
  convention 14, never-fabricate). The feature is real backend computation.
- **Decision:**
  1. **Same `{date, nav, pnl}` DTO as the portfolio series**, served through the
     SAME `GET /portfolio/nav/history` with an optional `?tag=<id>`. For a basket
     `nav` = **gross exposure** = Σ |tagged position value| in base (NO cash term;
     always ≥ 0), and `pnl` = (signed Σ value) − net contribution (a BUY funds the
     basket +cost, a SELL/short-open drains it −proceeds, each at its own-date FX).
     Because the shape is identical, the frontend's existing daily-linked TWRR
     chaining (`cum *= 1 + Δpnl/prevNav`, rebased) plots it with no new chart math.
     **Gross exposure (not signed net value) is the chart's denominator on purpose**
     — a net-SHORT basket has a negative net value, which would INVERT the chained
     return sign; the absolute sum keeps the base positive and sign-stable for long /
     short / mixed baskets (a short is a negative `pnl`-value that gains as price
     falls). For a long-only basket gross == net, so that common case is unchanged
     and still reconciles with the Exposure-by-tag card (on settled days; the card
     uses live intraday prices). A return on gross exposure dilutes a market-neutral
     pair (long +10% / short +10% on equal legs reads +10%, not +20%) — the only
     consistent base without modelling margin. The tooltip headline reads
     "Basket · exposure" to match. (Added with the short-basket support; the
     original cut emitted signed net value and did not chart shorts.)
  2. **Return is total return: price + FX + journaled income, net of trading fees.**
     *(Superseded the original "dividends excluded" cut — see the 2026-06-29
     amendment above.)* A tagged position's journaled DIVIDEND/OTHERS transactions
     are summed into a `cumulativeIncome` accumulator (`transactionCashEffect` =
     +amount, the same internal-gain treatment the portfolio sweep gives them) and
     added to `pnl` — NOT to `nav` (the gross-exposure denominator), because a
     dividend pays cash that LEAVES the basket (no cash bucket). On a dividend day
     `Δpnl = ΔbasketValue + dividend` over the unchanged prior gross exposure, so
     that day's chained return is the TOTAL return. Fees ARE folded into the
     contribution (a real cost), so the basket carries a small fee drag. The basket
     matches the whole-portfolio line on *absolute* income but not the per-day %
     (gross-exposure vs total-NAV denominator), and is comparable to the (now
     total-return, ADR-47) benchmark lines. A missing dividend FX gaps the day the
     same sticky way a broken contribution does (ADR-06 — never fabricate); income
     realised while the basket holds nothing is an honest gap (see the amendment
     above).
  3. **Include positions closed within/before the window (no survivorship bias).**
     The `tags` filter ignores `currentQuantity`; the sweep replays each position's
     full transaction history. A position closed mid-window contributes its return
     up to its sale; a position closed BEFORE the window is a harmless constant pnl
     offset that cancels in the chart's `Δpnl` chaining + `windowPnl` rebasing.
  4. **A separate `basket-sweep` calculator, not a flagged `sweepNavSeries`.** The
     portfolio sweep bundles cash / deposits-withdrawals / FX-conversions /
     PROFIT-COST into NAV; a basket has none of that. Forcing both through one
     function would mean a cash/no-cash flag on the hot path (the wrong-abstraction
     smell, technical-best-practises). Only the genuinely-invariant leaves are
     shared: `convertToBaseUsdPivot` (FX) and a NEW `loadHistoryResolvers` helper
     (the suffix-load-with-seed price/FX load, extracted from `computeSeries` so the
     two sweeps can't drift).
  5. **No persistent memoization for the basket series** — the `nav_snapshot` store
     (ADR-38) is keyed per `(portfolio, base)`, not per tag, so a basket is
     recomputed on every request. Acceptable at the ~100-concurrent target for a
     deliberate user action; the browser's TanStack cache covers repeat views. A
     persistent per-tag store is a documented future optimisation (TODO.md).
  6. **Tag ownership 404.** `getBasketNavHistory(userId, …)` validates the tag is
     the caller's (security through obscurity); a valid tag with no positions → an
     empty (honest) series, never 404.
  7. **Zero-NAV display is handled CLIENT-side, the backend stays honest.** A basket
     can legitimately reach nav=0 (all positions closed, or fully sold then
     re-bought). The backend emits real-0 days (never fabricated); the chart's
     `dropEmptyBasketDays` (basket-only) drops EVERY held-nothing day
     (leading/interior/trailing) so the chain links across a cash gap (≈0% return
     there) instead of hitting the ADR-37 zero-crossing RESET — which is a
     whole-portfolio total-loss semantic, wrong for a deliberate basket exit (and
     would flatten the line while `windowPnl` stayed continuous, so the line would
     disagree with its own tooltip). An all-empty basket → `[]` → a basket-specific
     empty state. The whole-portfolio line is NEVER passed through this (its ≤0 NAV
     is a genuine wipe the reset is meant to show). The basket also skips
     `withLiveTerminal` (that splices the PORTFOLIO's live NAV, meaningless for a
     basket — the basket's last point is the settled close).
  8. **A delayed-fade loading overlay** (spinner + "Computing tag basket…") covers
     the heavy recompute. `keepPreviousData` means a tag/range switch never hits the
     first-load skeleton, so without it the multi-second wait looks frozen; the
     overlay shows on `isFetching && !isPending && !isError` over the stale chart OR
     the empty state, and its CSS fade-in is delayed ~240ms so a fast refetch never
     flashes.
- **Reconciliation anchor:** the basket's "today" nav equals the existing
  "Exposure by tag" card value for that tag (verified locally: HK$608,905). Two
  independent code paths agree → confidence the basket valuation is correct.
- **Rejected:** (a) synthesizing a plausible daily series (Claude Design's
  mock-era plan — violates never-fabricate, and unnecessary: the data exists);
  (b) a value-weighted-constituent-return formulation (mathematically equivalent
  but needs a different frontend code path + tooltip; the nav/pnl shape reuses the
  battle-tested chaining verbatim); (c) flagging `sweepNavSeries` with a no-cash
  mode (wrong abstraction); (d) trimming only the TRAILING empty tail (misses the
  interior exit→re-entry case, which would still reset); (e) a per-tag snapshot
  store (deferred — premature at MVP scale).

## ADR-47 — Total-return benchmarks: auto-ingested dividends reinvested at read time, stored in a separate `dividend_history` table

- **Status:** Accepted (2026-06-29). Backend: `prisma/schema.prisma`
  (`DividendHistory` model + `20260629000000_add_dividend_history` migration),
  `src/market-data/providers/yahoo.provider.ts` (`getDailyHistory` now requests
  `events=div|split` + parses `events.dividends`; new `DividendEvent` +
  `DailyHistory.dividends`), `src/historical-data/stock-backfiller.ts`
  (`upsertDividends`), `src/common/total-return.ts` (`buildTotalReturnFactor`,
  the read-time reinvestment calculator), `src/historical-data/benchmark-history.service.ts`
  (loads dividends + a pre-window close buffer, serves a total-return close,
  scales the live terminal by the factor). Frontend: no code change — the chart
  re-bases whatever `close` the server sends (the `{date,close}` DTO is
  unchanged), so a total-return close yields a total return. Ships together with
  the ADR-46 amendment (tag-basket journaled-dividend income) as one "total
  return on both sides" feature. Un-defers `HISTORICAL_DATA_DESIGN.md` §9.3 for
  benchmarks.
- **Context:** The performance chart's benchmark lines were split-adjusted RAW
  closes (price return), while the portfolio line (and, after ADR-46's amendment,
  the tag-basket line) include journaled dividends. Comparing a dividend-inclusive
  portfolio against price-return benchmarks understates the benchmark — unfair for
  a dividend strategy (e.g. an SCHD bucket vs SPY). The owner wanted the fairest
  comparison: total return on BOTH sides. The dividend data is already available
  from Yahoo's chart API (`events=div|split` returns `events.dividends`) — no new
  provider.
- **Decision:**
  1. **Separate `dividend_history` table, NOT a column on the splits table.**
     (The splits table was named `corporate_actions` at the time; it was renamed
     `stock_split_history` immediately after — ADR-48. The handoff brief leaned
     toward a nullable `amount` column + a `DIVIDEND` enum value on it; the owner
     deferred to the recommendation.) A dividend is a different shape (an `amount`
     in a `currency`, not a `ratio`), and co-locating would (a) force the splits
     table's `ratio` nullable — rippling `Decimal | null` through all five SPLIT
     readers on the HOT NAV-sweep / position-recompute path (the exact critical
     path this change must not destabilise) — and (b) relax a NOT NULL constraint
     on a hot, well-tested table. A separate table touches ZERO existing read
     code. PK `(ticker, exDate)`, regular table (like `stock_split_history`, not a
     hypertable — dividends are sparse). **Load-bearing isolation invariant:**
     dividends live OUTSIDE `stock_split_history`, so the NAV sweep + position
     recompute (which read splits only) never see them — a benchmark dividend can
     never enter NAV/pnl or double-count a user's journaled `DIVIDEND` transaction.
  2. **Reinvest at the ex-date prior close (standard methodology).** The displayed
     close is `splitAdjClose(t) × trFactor(t)`, where `trFactor(t) = Π` over
     dividend ex-dates `e` in `(fromDay, t]` of `(1 + amount_e / priorClose(e))`,
     `priorClose(e)` = nearest RAW close strictly before `e`. Half-open
     `(fromDay, …]` mirrors `cumulativeSplitRatio`: a dividend on the chart's
     re-base anchor day is baseline (excluded); earlier dividends cancel in the
     re-base. Raw close stays immutable (ADR-25) — both the split adjustment and
     the dividend reinvestment are read-time only.
  3. **The TR calculator takes NO split input.** The yield `amount_e /
     priorClose(e)` is dimensionless and split-basis-invariant whenever no split
     falls strictly between the prior close and `e` (the normal case — adjacent
     trading days; an earlier-in-window split leaves both values on the same
     contemporaneous basis). The ONLY edge is a split sharing the EXACT ex-date,
     which stays correct as long as the provider reports the dividend on the same
     (pre-split) basis as the prior close — a negligible documented approximation
     (HISTORICAL_DATA_DESIGN §9). So splits adjust only the displayed close; the TR
     factor is split-free, and the two compose correctly (verified: across a normal
     ex-date the daily factor is `priceReturn × (1 + div/prevClose)`).
  4. **Pre-window close buffer.** The benchmark read loads stock closes from
     `TR_PRIOR_CLOSE_BUFFER_DAYS = 10` before `from`, so a dividend whose ex-date
     is the first in-window trading day can resolve its prior close (which may fall
     before `from` across a weekend/holiday). Buffer rows feed the resolver only —
     never emitted as points.
  5. **Live terminal scaled by the factor.** When `to == today`, the live today-
     point is multiplied by `factorAt(today)` so it lands on the same TR series as
     the settled closes (which are already × their factor). Split adjustment is
     still skipped for the live point (today's basis); the TR scaling is the new
     part. Crypto benchmarks have no dividends (factor 1).
  6. **Never fabricate (ADR-06).** A dividend whose prior close is missing or `≤ 0`
     is SKIPPED from the factor (honest under-count, logged) — never given a
     fabricated yield. Expected-rare given the deep benchmark backfill + the buffer.
  7. **Benchmarks-only.** Positions are NOT auto-dividend-ingested — they keep using
     the user's journaled `DIVIDEND` transactions (consistent with the rest of the
     app; unjournaled position dividends remain a documented limitation,
     HISTORICAL_DATA_DESIGN §9.3).
- **Bonus / consequence:** making benchmarks total return also makes the EXISTING
  whole-portfolio line's benchmark comparison fairer (the portfolio line already
  includes journaled dividends), not just the tag-basket comparison.
- **Rejected:** (a) a column on the splits table (the type ripple + hot-table
  constraint relaxation in decision 1); (b) a new provider for dividends (Yahoo's
  chart API already returns them); (c) split-adjusting the dividend amount inside
  the TR calculator (unnecessary — the yield is basis-invariant in the normal
  case, decision 3); (d) baking the reinvestment into the stored/cached close
  (breaks the raw-close immutability invariant, ADR-25 — a later-ingested dividend
  would force rewriting history); (e) auto-ingesting position dividends (decision 7).

- **Amendment (per-position benchmark → total return, both sides):** the per-position
  benchmark comparison (`benchmarkPriceAtEntry`/`benchmarkPriceAtWindowEnd` on
  `GET /positions/open|closed`, the open-tab "Performance" column) was extended to
  total return on BOTH sides so the Δ (alpha) stays apples-to-apples.
  1. **Benchmark side** — `BenchmarkPriceService.fetchBenchmarkPrices` now folds the
     same `buildTotalReturnFactor` into `atEntry` (divide), exactly as the existing
     split adjustment does, so `(atWindowEnd − atEntry)/atEntry` becomes a total
     return. The per-position path stays on the cached `HistoricalPriceCache.getCloses`
     route: each in-window dividend's `prevDay(exDate)` prior close is **pre-requested
     into the same batched lookup** (those days are ≤ window-end, already inside the
     existing range query → zero extra DB round-trips); `prevDay` was exported from
     `common/total-return.ts` so the pre-requested day matches what the factor queries.
     `loadDividends` mirrors `loadSplits` one-for-one (one batched query).
  2. **Position side** — the position's own displayed return adds its journaled income.
     New `OpenPositionResponseDto.journaledIncome` (Σ DIVIDEND + OTHERS `amount` —
     exactly the income component the pnl-calculator folds into `realisedPnl`, summed
     in `loadPortfolioState` by broadening the existing first-trade query to all types;
     it can't be read off `realisedPnl`, which also holds realised TRADING gains). The
     client computes `priceReturn + journaledIncome ÷ lifetimeCostBasis`. Note the income
     term includes `OTHERS` (matching `realisedPnl`'s books), which has no benchmark
     analog — so for a position with large `OTHERS` adjustments the Δ is income-vs-dividend,
     not strictly dividend-vs-dividend (accepted: consistent with the position's own P&L,
     and the field is honestly labelled "DIVIDEND + OTHERS").
  3. **Income denominator = `lifetimeCostBasis`** (`lifetimeAvgEntryPrice × |openedQuantity|`,
     also new on the open DTO), NOT the current-lot `avgEntry × |quantity|`: income is
     LIFETIME, so the current lot over-states the yield after a partial sell-down
     (sold 90% → ~10×). Exact for an un-scaled buy-and-hold; `null` (income term
     omitted, never a fabricated denominator) until the opening-leg aggregates exist.
  - **Accepted residuals (TODO P3, all rare / self-healing):** (i) a window-end-day
    dividend over-count + a symmetric entry-side under-count when the resolved
    close's date falls outside the calendar `(entryDay, endDay]` span (a precise fix
    needs `getCloses` to return the resolved date, not just the value); (ii) for a
    heavily-scaled position, the income yield (lifetime basis) is summed with a
    current-lot price return — a mild mixed-basis approximation; the fully-correct
    metric is a per-position money-weighted return (deferred).

## ADR-48 — Rename `corporate_actions` → `stock_split_history`; drop the dead `type`/enum/id generality

- **Status:** Accepted (2026-06-30). Backend: `prisma/schema.prisma`
  (`CorporateAction` model → `StockSplitHistory`, `@@map("stock_split_history")`;
  `CorporateActionType` enum removed), migration
  `20260630000000_rename_corporate_actions_to_stock_split_history`, and every
  reader/writer (`stock-backfiller`, `benchmark-history.service`,
  `benchmark-price.service`, `nav-history.service` ×2, `position-hooks`,
  `prisma-to-calc`). Follows ADR-47 (which put dividends in their own
  `dividend_history` table). No frontend impact.
- **Context:** The `corporate_actions` table was named for a category but shaped
  for one member: it had a `ratio` (`NOT NULL`) column, a `type` discriminator
  whose enum (`CorporateActionType`) only ever held `SPLIT`, and a surrogate `id`
  nothing referenced. It only ever stored splits. ADR-47 established that a
  different-shaped corporate action (a dividend = `amount` + `currency`, not a
  `ratio`) gets its OWN table rather than nullable columns crammed in — i.e. one
  entity per shape, not a generic table with mutually-exclusive nullable columns.
  That makes the generic name + `type`/enum/`id` dead generality on the splits
  table, and a generic name pointing at a split-only shape is actively
  misleading.
- **Decision:** Rename the table to `stock_split_history` (parallel to
  `stock_price_history` / `dividend_history`) and strip the dead generality:
  drop the `type` column + the `CorporateActionType` enum, drop the surrogate
  `id`, and adopt the natural composite primary key `(ticker, exDate)` (same
  shape as `dividend_history`). Every reader drops its now-pointless
  `type: 'SPLIT'` filter. The migration is a pure `ALTER`/`RENAME` (no data
  movement — splits stay put). Note the `@@unique([ticker, exDate, type])` was a
  Prisma-created unique INDEX (not a constraint), so the migration `DROP INDEX`es
  it (a `DROP CONSTRAINT` errors).
- **Consequences:** The schema name now matches its contents; future corporate
  actions (spin-offs, M&A, ticker changes — all deferred, all different shapes)
  each get their own table by the ADR-47 precedent rather than a revived generic
  table. The load-bearing isolation invariant from ADR-47 is unchanged and now
  reads literally: the NAV sweep + position recompute read `stock_split_history`,
  the benchmark TR reads `dividend_history`, and neither crosses.
- **Rejected:** Keeping the generic `corporate_actions` name over a split-only
  shape (the misleading status quo); a polymorphic single table for all corporate
  actions (contradicts the ADR-47 per-shape-entity decision and would re-introduce
  nullable-column generality).

---

## ADR-49 — Daily off-hours bulk enumeration of the US stock universe → a complete US fallback for Finnhub-first search (a lowest-priority Finnhub `bulk` lane)

- **Status:** Accepted (2026-07-01). Extends ADR-42 (Finnhub limiter) + ADR-45
  (search resilience — **keeps its Finnhub-first order**). Refines ADR-27
  (StockAsset name is nullable-pending). Rolled out as: the `bulk` lane + provider
  `listSymbols` + shared type whitelist, the daily enumeration cron, and a
  `pg_trgm` index. **A DB-first search flip was implemented then REVERTED** — see
  the Decision/Rejected notes below. Code:
  `src/market-data/finnhub-rate-limiter.service.ts`,
  `src/market-data/providers/finnhub.provider.ts`,
  `src/market-data/stock-symbol-types.ts`,
  `src/market-data/stock-asset-backfill.service.ts`, a `pg_trgm` Prisma migration.
- **Context:** `StockAsset` rows were created on-demand only (interactive-search
  write-through, position create, import commit). Each brand-new symbol a user
  searched cost a Finnhub `/search` call. Beyond a single user this drains the
  shared 58/60s Finnhub window (the pain ADR-45 mitigated but did not remove), and
  when the window IS exhausted ADR-45 degrades to a **sparse** DB (only
  already-touched symbols). Finnhub's `/stock/symbol?exchange=US` returns the WHOLE
  US universe (symbol/description/currency/mic/type) in ONE free-tier call.
- **Decision — pre-populate the universe off-hours to make the search FALLBACK
  complete for US, WITHOUT changing the Finnhub-first order:**
  1. **Daily bulk enumeration.** A daily job (`22:00 UTC` — US cash session
     closed, HK ~06:00 asleep, clear of the 03:00–04:33 UTC cron cluster + the
     backfill `:02` slots) calls `/stock/symbol?exchange=US`, filters to
     stock-like types via the shared `STOCK_LIKE_TYPES` whitelist (the SAME set
     interactive search uses — extracted to `stock-symbol-types.ts` so the two
     paths never drift), maps to the seeded `US` Exchange row (currency `USD`),
     and is **insert-only** via `createMany({ skipDuplicates: true })` — existing
     rows untouched, so the daily Yahoo name-refresh cron keeps refining names.
     **US-only** (Finnhub free-tier bulk-lists US only; non-US needs a paid plan —
     HK deferred to a TODO, HKEX securities list). Home:
     `StockAssetBackfillService` (already owns StockAsset reconcile + name refresh).
  2. **A new lowest-priority `bulk` lane.** The enumeration's Finnhub call runs on
     a 4th limiter lane UNDER live/background/search: non-blocking, it takes only
     the non-reserved pool it shares with live (`MAX − SEARCH_RESERVE − BG_RESERVE`
     = 26) and stands down entirely while a background (import) consumer waits
     (`bgWaiters > 0`). So the ~1 call/day can never delay a live quote, an import
     resolution, or an interactive search. `nonSearch()` now counts `bulk` so the
     search floor and the live/background caps account for it.
  3. **Search stays Finnhub-first (ADR-45 unchanged); the enumerated DB is now a
     COMPLETE US fallback.** `search` still resolves Redis → Finnhub → local DB →
     error. The enumeration's payoff is the DEGRADED path: when Finnhub is
     unavailable (rate-limited/down — the high-load "more users → we hit the limit"
     case), the DB fallback now resolves **any US symbol** instead of only
     previously-searched ones. **A DB-first flip (Redis → DB → Finnhub) was built
     and reverted** — a US-only DB cannot be trusted as complete, so a DB hit would
     short-circuit and hide the non-US home listing that Finnhub would surface
     (e.g. name-searching "tencent" → the US ADR `TCEHY` masks `0700.HK`). There is
     no reliable way to batch the FULL global universe the app supports (Finnhub
     free = US only; global = a paid vendor or a fragile per-exchange patchwork),
     which is exactly why real-time Finnhub search was the original design.
  4. **`pg_trgm` GIN index on `StockAsset.name`.** The DB fallback's
     case-insensitive name substring match (`name ILIKE '%term%'`) now runs over
     ~10k US rows, so a trigram GIN index keeps that degraded path fast (schema-
     declared `type: Gin` + `gin_trgm_ops`, Prisma-managed — no ADR-16 drift).
- **Consequences:** the **degraded** fallback (Finnhub unavailable) now returns any
  US symbol instead of a sparse set — graceful survival under rate-limit pressure;
  the normal path is unchanged (Finnhub-first, so full global coverage + no
  shadowing). Non-US symbols during a Finnhub outage still won't resolve (the DB
  holds only US) — acceptable, degraded path only. The `bulk` lane makes the
  enumeration invisible to every user-facing path. **Accepted residuals:** (a) a
  bulk slot consumed just before an import waiter arrives lingers ≤60s, transiently
  lowering background's floor by ≤1 (bulk is ~1 call/day; the sliding window can't
  retro-evict) — revisit only if `bulk` ever becomes multi-call; (b) delisted
  symbols are never removed (insert-only) — harmless, they just stop pricing;
  (c) enumeration makes the `StockAsset` table ~10-12k rows on day one, so the daily
  Yahoo name-refresh sweep (`refreshAll`, 500/day) now rotates the WHOLE universe
  over ~3-4 weeks instead of a tiny held-set over days — enumerated rows carry a
  Finnhub `description` name immediately (never blank), so this is only **cosmetic
  name latency** (the ALL-CAPS Finnhub form upgrades to Yahoo's display form, and a
  company rename propagates, over ~weeks). PRE-EXISTING for search-seeded symbols
  (the write-through already seeds the Finnhub name and `registerFromPosition` won't
  re-fetch a non-null name); enumeration only widens the rotation. Accepted as
  cosmetic; a held-symbol-priority name refresh is a possible future refinement.
- **Rejected:** per-symbol enrichment throttled over many windows (thousands of
  calls, weeks to populate — the bulk endpoint returns everything in one call);
  weekly cadence + a `>5-day` staleness gate (daily is cheap and removes both the
  gate AND the "every Friday everything falls back to Finnhub" cliff a per-row age
  gate would cause); **DB-first search** (built in an earlier phase, then reverted —
  a US-only DB isn't authoritative-complete, so DB-first shadows non-US listings on
  name/prefix collisions; revisit ONLY if a complete global symbol source is ever
  adopted); sourcing HK from Finnhub (paid-tier only).

## ADR-50 — Daily off-hours enumeration of the HKEX universe from HKEX's own `ListOfSecurities.xlsx` + CNY as a supported currency

- **Context:** ADR-49 made the DB search fallback complete for **US** only (Finnhub's
  free tier bulk-lists US only). Most early users hold **HK + US**, so the natural
  next step is to extend the complete fallback to HK. Finnhub can't provide it for
  free, but **HKEX publishes the whole securities universe itself** — a free, daily,
  no-auth `ListOfSecurities.xlsx` at hkex.com.hk. This is the authoritative, complete
  HK source; using it also side-steps the "US-only DB shadows non-US" reason ADR-49
  reverted DB-first (search stays Finnhub-first — this only enriches the fallback).
- **Decision:** a NEW `HkexEnumerationService` (`market-data/hkex/`), the HK sibling of
  ADR-49's US job, running `@Cron('0 9 * * *', UTC)` = **17:00 HKT** (after the HK close
  + closing auction, clear of the other market-data crons). It **downloads → parses →
  INSERT-ONLY** (`createMany skipDuplicates`, chunked 5000) into `StockAsset`. Crucially
  it uses **NO Finnhub / no rate-limiter / no `bulk` lane** — those are Finnhub-specific;
  HK is a plain HTTPS `fetch` (bounded by a timeout + a size cap), so it can't affect
  any Finnhub lane. HK stocks **price via Yahoo** (any dot-suffix symbol routes to Yahoo),
  so the enumeration only fills the master — BUT with a caveat this ADR's whole-task review
  caught: Yahoo's chart API resolves ONLY the **4-digit zero-padded** HK form (`0700.HK`),
  NOT the stored stripped form (`700.HK` / `5.HK` / `1.HK` **404**, verified live), so the
  sub-1000 blue-chips (Tencent 700, HSBC 5, HKEX 388, CK Hutchison 1) were unpriceable. This
  was a **pre-existing latent bug** (import + manual + search-add all store the stripped form)
  that the enumeration would have amplified to the whole HK universe. Fixed at the correct
  layer — the `YahooProvider` now translates the canonical key at query time via
  `toYahooSymbol` (pad the numeric part to ≥4 digits for `.HK`; every other symbol unchanged),
  applied to all three Yahoo URL builds (quote, symbol-info/name-refresh, daily-history). The
  stored canonical form stays STRIPPED (Finnhub/import/manual agree → no duplicate assets);
  each provider owns its own ticker convention (the `MarketDataProvider` contract).
- **Parsing — a bespoke, dependency-free path (exceljs can't read this file):** HKEX's
  sheet XML uses an `x:` namespace PREFIX on every element + a stale `<dimension>`, which
  makes **both** `exceljs` code paths throw (`reading 'sheets'`). So: `hkex-zip.ts`
  extracts one entry with Node's `zlib.inflateRawSync` + a hand-rolled central-directory
  walk; `hkex-list.parser.ts` parses the sheet by **header-driven** (label-mapped, NOT
  positional) regex scanning and **throws loudly on format drift** (missing header/column,
  or a shared-string cell in a read column — never a silent-wrong value; the real file
  uses shared strings only for the junk title rows above the header, which are tolerated).
- **Shared ZIP invariant (single source of truth):** the safety-critical EOCD location
  (comment-validated) + ZIP64 detection are extracted to `common/zip-central-directory.ts`
  and used by **both** ZIP readers — `import/ai/zip-inspect.ts` (the untrusted-upload
  bomb-guard) and `hkex-zip.ts` — so they cannot drift. Only that fixed-by-spec slice is
  shared; the per-entry WALK stays per-reader because the actions differ (sum-declared-size
  vs find-by-name-then-inflate) and DECOMPRESSION stays out of the bomb-guard (its
  never-inflate invariant). `zip-inspect` was refactored to delegate — behaviour-preserving,
  its 12 security tests unchanged.
- **Scope + massage:** keep Category ∈ {Equity, ETP, REIT} (~3,224 rows: 2801 + 412 + 11);
  drop warrants/CBBCs/debt. **Keep BOTH counters of a dual-listed stock** (the 86 RMB
  counters `80xxx` alongside the HKD primary) — they are separate single-currency symbols
  sharing one underlying, exactly like an ADR vs local listing (`BABA`/`9988.HK`), which
  the app already treats as distinct assets. Canonical symbol via the SHARED
  `normalizeNumericTicker` (MOVED `import/parsing/symbol.ts` → `common/symbol.ts` so import
  + enumeration agree): `00700` → `700.HK`, `80700` → `80700.HK` — matches import /
  manual-entry forms so no duplicate assets. Currency from the file's "Trading Currency"
  column (`HKD`/`USD`/`RMB`→`CNY`); English `name` from the file (`null` if blank).
- **CNY (linked task):** the ~86 RMB counters need **CNY**, which the app didn't support.
  Added to `SUPPORTED_CURRENCIES` (the single list that cascades to every `@IsIn` DTO, the
  preemptive FX backfill set, portfolio-creation balance seeding, and the frontend
  `CURRENCY_CODES` + i18n). CNY is ECB-published → Frankfurter covers both live + historical
  FX with no new provider. A data migration backfills a zero-amount CNY `Balance` row for
  every EXISTING portfolio (the write-hooks do a bare `update({increment})` assuming the row
  exists; new portfolios get it automatically). Also added the previously-missing
  `@IsIn(SUPPORTED_CURRENCIES)` on the base-currency PATCH field (was Swagger-doc-only).
- **Consequences / accepted residuals:** (a) enumerated HK rows carry the file's English
  name IMMEDIATELY (better than the US path's `null`) — a PROVISIONAL name exactly like
  ADR-49's Finnhub `description`: the daily `refreshAll` name-refresh sweep (shared with US,
  `where:{}` over ALL rows, `fetchAndStoreName` overwrites with any non-empty Yahoo name)
  then replaces the HKEX ALL-CAPS short form with Yahoo's display form (e.g. "TENCENT" →
  "Tencent Holdings Limited"). Fresh HK rows carry `nameCheckedAt=null` so they sort
  NULLS-FIRST and, at `REFRESH_BATCH=500/day` over ~3,224 rows, ALL are Yahoo-refreshed
  within ⌈3224÷500⌉ ≈ 7 days — so names are never blank (latency, not blankness) and
  steady-state names are Yahoo's, NOT the file's. ONE-TIME cost: on the first run those
  ~3,224 null-`nameCheckedAt` rows jump to the front of the 500/day rotation, briefly
  delaying the US universe's rename-rotation by ~a week — accepted (renames are rare +
  cosmetic; a one-time blip, then HK rotates normally alongside US). (b) The same company
  appears twice in the master (`700.HK` + `80700.HK`), so a "Tencent" search returns both —
  intended (ADR-like). (c) Delisted symbols are never removed (insert-only) — harmless. (d)
  The download size cap is a post-hoc guard (a trusted source is already buffered by fetch);
  acceptable for HKEX-over-HTTPS. (e) Any bespoke xlsx/XML parse is fragile if HKEX changes
  the format — mitigated by header-driven mapping + loud throws (a drift logs an error and
  skips the day, never ingests garbage).
- **Rejected:** exceljs (can't read the file); a third-party xlsx/zip dependency (Node
  built-ins suffice for a trusted file); a global throw on any shared-string cell (breaks
  the real file's junk rows); sharing the whole ZIP walk across both readers (the per-entry
  actions differ + decompression must stay out of the bomb-guard); dropping the RMB counters
  (they're legitimate separate instruments); DB-first search (unchanged from ADR-49 — still
  reverted; US-only-plus-HK is still not the full global universe).
- **Extends** ADR-49 (US enumeration), ADR-45 (search resilience / Finnhub-first order,
  unchanged), ADR-27 (`StockAsset.name`), ADR-42 (limiter — untouched by HK). Backend-only
  except the CNY frontend catalog + i18n. US-only bulk lane unchanged; HK adds no lane.

## ADR-51 — CUSTOM asset type: manually-priced positions with a single manual price + piecewise txn-anchored historical interpolation

- **Context:** some holdings have no market-data provider at all (private funds, physical
  assets, unlisted shares, collectibles). The journal previously supported only STOCK and
  CRYPTO, both of which hard-depend on a provider for live + historical prices. Users need
  to track such holdings even if pricing must be manual.
- **Decision — identity:** a third `AssetType` value `CUSTOM`. Identity is the **free-text
  `ticker`** plus an optional free-text **`customName`** column on `Position` (no asset
  master exists — `StockAsset`/`CryptoAsset` are provider-backed concepts; a per-user
  free-text master would add a table for zero sharing value). `canonicalSymbol` /
  `exchangeId` / `cryptoAssetId` are all null and **rejected** by create/update validation.
  `resolveAssetNames` returns `customName` directly and **never consults the StockAsset
  master for a CUSTOM ticker** — a free-text ticker like "AAPL" must not pick up the real
  AAPL's name (or, in the sweep, its closes/splits — see the priceKey rule below).
  Currency stays restricted to `SUPPORTED_CURRENCIES` (FX bridging into base is unchanged).
- **Decision — single manual price, NOT dated price points:** `Position.manualPrice`
  (nullable Decimal) + `Position.manualPriceUpdatedAt` (server-set to `now()` on every
  update, not user-editable). A dated-price-points table (piecewise through user-entered
  historical points) was CONSIDERED AND REJECTED by the owner: without a full
  view/edit/delete management UI, one typo'd backdated point would silently corrupt
  history with no way to fix it. Trade-off accepted: updating the manual price rewrites
  the historical segment since the last transaction anchor (below).
- **Decision — current price resolution (read path):** the **latest-day real
  observation** — the manual price, unless a BUY/SELL trade is dated on a LATER UTC day
  (a trade logged after the last manual re-price is newer information); the manual price
  wins a same-day tie; the plain last-trade price when no manual price was ever set;
  `null` only when the position has neither. This is exactly the historical series' final
  anchor under flat carry-forward, so live NAV and the stored today `nav_snapshot` row
  can never disagree. The trade fallback is a REAL observation (the user actually traded
  at that price), so a fresh CUSTOM position values at its entry price immediately — not
  a fabricated sentinel (ADR-06 compliant). DIVIDEND/OTHERS are amount-based, never price
  observations. `change`/`changePercent` are **always null** (no daily-close concept) —
  the UI renders `--` exactly like crypto's null absolute change. CUSTOM positions are
  **excluded from the market-data batch** (no Redis key, no provider, no self-heal, no
  backfill priming, no StockAsset registration).
  **Amendment — trade write-through (owner request, 2026-07-03):** the stored
  `manualPrice` is not only user-set: a BUY/SELL **written** to a CUSTOM position that is
  its LATEST observation auto-updates `manualPrice`/`manualPriceUpdatedAt`
  (`write-hooks/custom-price-sync.ts`, wired into the txn create + update paths), so the
  stored "last known price" is always the value the read paths resolve — the user never
  sees a current price out of step with the trade they just logged. "Latest" is checked
  against BOTH every other surviving BUY/SELL (a **backdated insert is skipped**) AND the
  current manual anchor (a trade older than an explicit re-price never clobbers it); ties
  go to the new write; the anchor is stamped with the TRANSACTION's date (the observation
  instant — the manual endpoint still stamps "now"; consequently the anchor can sit in
  the FUTURE for a future-dated trade, so the manual endpoint's eviction reference is
  the EARLIER of the old anchor and "now"). **Editing the anchor-source trade** (its
  pre-edit date equals the anchor instant — the sync's stamp, so an exact match means
  the anchor came from that trade) instead RE-DERIVES the anchor from the now-latest
  observation: without this, backdating that trade would orphan its old synced price
  (the skip-if-older guard would misfire and the user would see a price no observation
  supports). A sync that moves the anchor also folds the OLD anchor day's reach-back
  into the eviction (moving off the old day un-masks any same-day trade there — the
  standing masked-trade rule). Deliberately NOT run on delete: removing a trade record
  does not un-know the last known price (the synced value survives as the standing
  anchor; a wrong one is one click away in the price editor). With the write-through in
  place, the latest-day read rule above degenerates to "manualPrice" — it stays as the
  self-consistent fallback for rows written before this amendment.
- **Decision — historical price = piecewise-linear through the position's own
  observations:** anchors are every BUY/SELL transaction `(UTC day, price)` plus, if set,
  `(manualPriceUpdatedAt UTC day, manualPrice)`; same-day tie → the manual price wins
  (later intent). Between anchors: linear interpolation per day; after the last anchor:
  flat carry-forward (a month-old manual price does NOT keep drifting); before the first
  anchor the position holds nothing anyway. Knowingly inaccurate for volatile assets —
  accepted as the honest best-effort for a provider-less asset (the alternative, gapping
  the whole NAV history, is strictly worse for the portfolio-level series). Implemented as
  a synthetic per-position resolver fed to the NAV sweep + basket sweep; **nothing is
  written to the `*_history` tables**. The sweep `priceKey` for CUSTOM is the **position
  id** (unique, collision-proof against real tickers in the shared price/split resolver
  maps); `valueCurrency` is the position's own currency (like STOCK). The interpolation
  math is the pure calculator `calculators/custom-price.ts` (`buildCustomPriceSeries`);
  the adapter (`buildCustomPriceResolvers` + `withCustomPrices` in
  `nav-history.service.ts`) shapes each CUSTOM position's trades + manual anchor into a
  per-position-id series and routes the sweep's `priceAt` lookups to it, falling through
  to the history-table resolver for every other key.
- **Decision — manual price update is a NAV-affecting mutation:** a dedicated
  `PATCH /positions/:id/manual-price` endpoint (404 on non-owned/missing, 400
  `MANUAL_PRICE_NOT_ALLOWED` on an owned non-CUSTOM — the caller can already see the
  position, so 404-obscurity buys nothing and 400 is honest; price ≥ 0, a genuine "0" is
  a real value), running in a `$transaction` with `evictNavSnapshotsFrom(day of the last
  BUY/SELL **strictly before the PREVIOUS manual anchor's UTC day** (`manualPriceUpdatedAt`,
  "now" when none), else the position's entryDate)`. Why that day and not simply "the last
  trade": removing the old anchor reshapes the segment that led INTO it — which starts
  at the trade anchor before the old anchor's day — while adding the new anchor at
  "now" only reshapes after the last trade (never earlier than that bound). And why
  strictly-before-the-DAY, not before-the-instant: interpolation is day-granular and a
  same-day tie is won by the manual anchor, so a trade sharing the old anchor's UTC day
  was MASKED by it — bounding by the instant would stop at that masked trade and leave
  the truly reshaped earlier days un-evicted (stale NAV). **The same reach-back applies
  to TRANSACTION mutations on a CUSTOM position** (`customAnchorReachBackDate` in
  `write-hooks/nav-snapshot-evict.ts`, folded into all four txn write paths): a BUY/SELL
  is an interpolation BEND POINT, so creating/editing/deleting one at day T also reshapes
  the preceding segment `(prevAnchor, T)` — days BEFORE the txn date that the generic
  evict-from-txn-date rule (correct for market-priced assets) would miss, leaving
  non-self-healing stale snapshot rows (CUSTOM has no backfill facts to re-evict them).
  Uniformly applied to every txn mutation on a CUSTOM position (a DIVIDEND/OTHERS
  mutation over-evicts by a few days — harmless, and one rule beats a type-branched
  one). Deliberately
  NOT part of the generic position PATCH: the eviction
  side-effect must be impossible to skip. `manualPrice` is NOT settable at create (the
  entry transaction already supplies the first observed price).
- **Deferred (TODO.md):** CSV/AI import of CUSTOM rows (import REJECTS `assetType=custom`
  with a row error rather than silently defaulting it to STOCK); a manual-price staleness
  indicator ("as of {date}") in the UI; a price-history management UI (would reopen the
  dated-price-points decision above with the safety rail it lacked).
- **Consequences:** benchmark comparison stays available for CUSTOM (unit-less % return,
  type-independent). Split ingestion, off-hours close reconciliation, asset-sync crons,
  and the search/enumeration jobs all ignore CUSTOM (no provider key ever matches).
  Closed CUSTOM positions need nothing special (realisedPnl is txn-derived).

## ADR-52 — Admin console as a separate same-repo SPA on its own origin, behind a Caddy secret-cookie knock-gate

- **Context:** the admin panel (ADR-44 amendment) first shipped as a hidden `/admin`
  route inside the user SPA. Server-side access was already correct (`AdminGuard`,
  404 for non-admins), but the packaging failed the owner's "completely invisible"
  goal: the admin components, endpoint strings, and all `admin.*` i18n strings shipped
  in every user's JS bundle — free reconnaissance for anyone reading the source. The
  owner's requirements: only the owner can access; decoupled from the user app; a
  guesser of the admin URL sees a 404.
- **Decision — packaging:** a **second Vite app in the same `r_trading_journal_web`
  repo**: own root (`admin/` — `index.html` + `admin/src/`), own config
  (`vite.admin.config.ts`: `root: 'admin'`, separate `cacheDir`, `outDir:
  'build-admin'`, dev port 3002, `envDir` = repo root), own module graph. Shared code
  (design system, api client, auth flow, i18n infra, formatters) is imported from
  `src/` via the `@` alias — no package extraction, no component duplication. Admin-
  only api/hooks/types/parsers/queryKeys MOVED out of the shared barrels into
  `admin/src/` so the user app's module graph structurally cannot reference them.
  Rejected alternatives: **lazy-chunking inside the user SPA** (the "admin never
  enters the main chunk" invariant is invisible and regresses silently under ordinary
  refactoring; the chunk URL is still referenced from the main bundle) and a **fully
  separate repo/backend/auth** (duplicates the data layer and creates a second, less-
  hardened credential system for a one-admin app).
- **Decision — isolation is guarded, not remembered:** `npm run
  verify:bundle-isolation` (CI step after both builds) greps canary strings —
  admin endpoint paths + an admin i18n key — and fails if any appears in `build/`
  (user app) or is MISSING from `build-admin/` (bidirectional, like the partial-index
  guard: the present-check stops canary rot). An accidental future
  `import ... from '../../admin/src/...'` in user code becomes a loud CI failure.
- **Decision — same JWT auth, no second credential system:** the admin app reuses the
  shared `OnboardingCard` + `useAuth` flow against the same API; the token lives in
  the admin origin's own localStorage. The existing auth stack (lockout,
  anti-enumeration, trusted devices, watermarks — ADR-33/34) is the most hardened
  door in the app; a bespoke admin login would start from zero. Consequence accepted:
  the signup path is technically reachable on the admin origin (it creates a normal
  no-role user who then hits the dead-end screen; the knock-gate hides the origin
  from everyone else anyway).
- **Decision — production serving (knock-gate):** `admin.<domain>` (one DNS A record,
  same droplet) → a Caddy site block that returns **404 for every request unless a
  secret cookie is present**; the owner bookmarks a secret knock URL
  (`/gate/<ADMIN_GATE_SECRET>`) that sets the cookie and redirects to `/`. Requests
  failing the gate never reach the admin HTML/JS — invisibility is structural, and
  unlike basic-auth there is no 401 challenge advertising that something exists. The
  admin bundle ships as its own nginx container (`Dockerfile.admin`); default
  `ADMIN_SITE_ADDRESS=:81` (an unpublished container port) keeps the whole surface
  OFF until explicitly configured.
- **i18n split:** the `admin` subtree moved out of the shared locale JSONs into
  `admin/src/locales/`; the admin app calls `addResourceBundle` on the SHARED i18n
  singleton (same language detection + storage key), so shared namespaces
  (`common.*`) keep working and the user bundle never ships admin strings.
- **Tailwind caveat (load-bearing):** Tailwind v4 auto-detects sources from the Vite
  root, so the admin build only scanned `admin/` and silently dropped utilities used
  solely by shared components (the login card rendered unstyled-wide). Fix:
  `admin/src/styles.css` imports the shared `globals.css` and explicitly registers
  `@source '../../src'`. Any future second-app-in-repo must repeat this.
- **Known residuals:** (1) the Let's Encrypt certificate for `admin.<domain>` lands in
  public Certificate Transparency logs, so the subdomain's *existence* is
  discoverable — the knock-gate still 404s everyone; a wildcard cert via DNS-challenge
  is the documented future hardening if that bothers the owner. (2) The knock cookie
  is a static shared secret — rotate `ADMIN_GATE_SECRET` in `.env` to revoke. Both
  acceptable: the gate is defense-in-depth on top of JWT + `AdminGuard`, not the
  primary lock.

## ADR-53 — Migration squash: 55 incremental migrations replaced by one hand-assembled baseline

- **Status:** Accepted (2026-07-05, closed-alpha launch prep).
- **Context:** ~55 Prisma migrations had accumulated (2026-04-10 → 2026-07-02),
  many carrying hand-written SQL invisible to `schema.prisma`. The squash had a
  narrow safe window: while the owner is the only user, a fresh database can be
  built from a clean baseline; after the first alpha user lands, prod can never
  be wiped and any history rewrite forces live-DB reconciliation. Done now,
  deliberately before the first production deploy (TODO.md P1).
- **Decision — hand-assembled baseline, not a naive regen:** every migration was
  grepped for hand-written SQL (`INSERT`/`UPDATE`/`DELETE`/`create_hypertable`/
  `EXTENSION`/partial `CREATE INDEX ... WHERE`) and classified. The baseline
  (`prisma/migrations/20260705000000_squashed_baseline/`) = the
  `prisma migrate diff --from-empty --to-schema-datamodel` DDL, plus a
  hand-written head/tail carrying everything Prisma cannot express (ADR-16):
  - **Extensions** `timescaledb`, `pg_trgm` (needed by the generated
    `idx_stock_asset_name_trgm` GIN index, so extensions precede the DDL),
    `pgcrypto` (kept for environment parity; PG17 has `gen_random_uuid()`).
  - **Hypertable conversions** for `stock_price_history`, `crypto_price_history`,
    `fx_rate_history`, `nav_snapshot`.
  - **The 7 partial indexes** (unchanged names — `prisma/partial-index-guard.sql`
    needed no edit).
  - **The BTC/ETH benchmark `crypto_assets` seed**, re-expressed as its *net
    effect* after ADR-23/24 (neutral UUID ids, one row per symbol,
    `ON CONFLICT ("symbol") DO NOTHING`) rather than the historical
    `crypto_benchmark_*` fixed-id rows that the symbol-identity migration later
    rewrote. It is a warm-start, not a correctness requirement — the crypto
    backfiller already tolerates absent benchmark rows (skip-and-retry).
- **Decision — data migrations dropped, not carried:** backfills over
  pre-existing rows (`portfolio_balance_redesign` derives Portfolio/Balance from
  Users, provider-agnostic/symbol-identity crypto repoints, `passwordChangedAt`
  backfill, recurring watermark seeds, CNY balance backfill) are no-ops on an
  empty database and were deliberately excluded. Base roles are seeded in code
  at boot (`AdminBootstrapService`, ADR-44), so no role seed belongs in SQL.
- **Verification (fresh-replay equivalence):** the baseline was deployed to a
  scratch database on the same PG17/TimescaleDB server, then proven equivalent
  to the real dev DB: `prisma migrate diff` between the two URLs → empty;
  `pg_indexes` name sets identical (covers the partial indexes Prisma
  introspection ignores); same 4 hypertables; partial-index guard green; seed
  rows present.
- **Dev-DB reconciliation (real data, never wiped):** pg_dump backup →
  `DELETE FROM "_prisma_migrations"` → `prisma migrate resolve --applied
  20260705000000_squashed_baseline` → `migrate status` clean →
  `verify:migration-checksums` green. A fresh prod DB simply deploys the
  baseline; the go-live dev-dump restore (DEPLOY.md §4b) also restores the
  now-single-row `_prisma_migrations`, so both paths stay consistent.
- **Consequences:** the pre-squash history survives only in git (pre-squash
  commits). ADR-16 behavior is unchanged: a future `prisma migrate dev` will
  still propose DROPs for the 7 partial indexes — the bidirectional guard still
  catches that. The "never edit an applied migration" rule now applies to the
  baseline file itself.
- **Rejected:** naive `rm -rf migrations && prisma migrate dev` regen (silently
  loses hypertables + seeds); carrying the historical seed/data migrations
  verbatim (fixed-id benchmark rows no longer match the post-ADR-23 model, and
  data backfills are dead weight on an empty DB); `prisma/seed.ts` for the
  benchmark rows (two seeds — boot code + prisma seed — for two rows wasn't
  worth a new mechanism; revisit if reference seeds multiply).

## ADR-54 — Lowercase `User.email` invariant: normalize at every layer + a DB CHECK constraint

- **Status:** Accepted (2026-07-05, closed-alpha launch prep — closes the former TODO.md P1).
- **Context:** Phase 9 added `@Transform` trim+lowercase on every email-carrying
  auth DTO, but pre-Phase-8 accounts (legacy `/users/signup`) could hold a
  mixed-case `User.email`. Such a row is unreachable by the lowercased login
  lookup — the user silently fails to sign in. The dev DB (the seed for prod,
  DEPLOY.md §4b) was verified clean (0 mixed-case rows, no `LOWER(email)`
  collisions), but the invariant needed automation, not a go-live checklist step.
- **Decision — enforce at three layers:**
  1. **Ingress (already present):** DTO `@Transform` trim+lowercase on login /
     signup / forgot-password / email-status / OTP verify+resend;
     `GoogleAuthService` lowercases the ID-token email itself.
  2. **Service defense-in-depth:** `UsersService.create` normalizes on write
     (duplicate check, stored row, and the derived display name all use the
     normalized value); `UsersService.findByEmail` and
     `PasswordResetService.requestReset` trim+lowercase the lookup key. A
     future caller that skips the DTO layer can neither store a mixed-case
     row nor miss an existing one.
  3. **DB backstop:** migration `20260705120000_lowercase_user_email` runs the
     backfill `UPDATE` (no-op on the clean dev DB; a hypothetical restored
     snapshot with a post-lowercase collision fails loudly on the `email`
     UNIQUE index instead of silently merging accounts) and adds
     `CONSTRAINT "User_email_lowercase_check" CHECK (email = LOWER(email))` —
     a bugged write path fails loudly rather than storing a row that silently
     breaks that user's sign-in.
- **Prisma-visibility note + the guard it earned:** CHECK constraints, like
  partial indexes, cannot be declared in `schema.prisma` — but unlike partial
  indexes they are **ignored by Prisma's differ entirely**: verified
  empirically (`prisma migrate diff --from-url <dev DB> --to-schema-datamodel`
  → empty diff with the constraint in place), so a future `prisma migrate dev`
  will NOT propose a `DROP` (no ADR-16 drift-drop vector). The differ
  blindness cuts the other way, though: an ADR-53-style **migration squash
  would omit the constraint silently** — a `migrate diff` equivalence proof
  between two databases cannot see check constraints at all. So the
  bidirectional guard file (`prisma/partial-index-guard.sql`, run by
  `npm run verify:partial-indexes` + integration-smoke CI) gained a second DO
  block registering raw-SQL CHECK constraints by name — same
  missing/unregistered two-way check as the partial indexes.
- **Accepted residual (Unicode case-fold divergence):** the app normalizes
  with JS `.toLowerCase()` while the constraint asserts Postgres
  `email = LOWER(email)` — two different case-folding implementations.
  `@IsEmail()` permits UTF-8 local parts, so a rare Unicode character whose JS
  fold differs from libc `LOWER()` (Turkish dotted-I family) could pass the
  app layer yet fail the constraint → a loud 500 on signup instead of a
  stored row. Accepted: real-world email local parts are ASCII, and the
  failure mode is loud-and-early, never silent corruption (ADR-06 spirit).
- **Rejected:** `citext` / a functional unique index on `LOWER(email)` (allows
  mixed-case storage and pushes normalization to every reader — the app-level
  contract is simpler: the column IS lowercase); convert-at-login rehash-style
  lazy backfill (leaves the broken-login window open until touched); keeping it
  a manual go-live SQL step (violates "automate invariants, don't rely on
  memory").

## ADR-55 — Market hours keyed by the listing's exchange (symbol suffix), not its quote currency; wrap-aware live trading-day

- **Status:** Accepted (2026-07-06 — closes the former TODO.md P2 market-hours
  item and subsumes the former P4 midnight-wrapping no-regress edge).
- **Context:** `market-hours.ts` mapped a position's **quote currency** to a
  trading session (USD → US hours, HKD → HK hours). But currency does not
  identify the venue: LSE hosts USD- and EUR-quoted listings, HKEX has
  USD-quoted listings and CNY dual-counters (`80700.HK`). Every such listing
  got the WRONG session — the live refresh ran while its real market was
  closed and slept while it was open, and `LivePriceReconcileListener`'s
  Guard 1 inherited the same wrong window. A systematic mismatch for whole
  listing classes (the shipped GBp/London support made USD/EUR-quoted LSE
  tickers reachable), not an edge case.
- **Decision — exchange-first, currency as the legacy fallback:**
  1. **The canonical symbol's suffix is the venue identity** — new shared
     `exchangeCodeFromSymbol` in `common/symbol.ts` ("AAPL" → `US`,
     "700.HK" → `HK`; extracted from `MarketDataService.parseSuffix`, which now
     delegates by deletion). The symbol search derives `StockAsset.exchangeId`
     from this suffix and the ADR-49/50 enumerations write venues that agree
     with it, so a DB lookup through `StockAsset → Exchange` would be a
     round-trip returning the suffix already in hand; `market-hours.ts` stays a
     pure function with no DB dependency. **Known divergence:** dotted US
     class-share symbols (`BRK.B` → `B`, `MKC.V` → `V`) — the dot is a share
     class, not a venue, and the US enumeration stores the authoritative
     `exchangeId = US` for them. Harmless here (the class letters in real use
     hit the currency fallback or the identical-hours `V`/TSX-Venture window);
     end-to-end support for these listings landed the same day as **ADR-56**,
     which makes the stored venue authoritative everywhere the distinction
     matters — market-hours deliberately keeps the pure suffix+currency
     resolution since both readings yield the correct window.
  2. `isStockMarketOpen(canonicalSymbol, currency, now)` resolves
     `EXCHANGE_WINDOWS[suffix]` first — **every seeded `Exchange.exchangeCode`
     (~60) has a window**, grouped into shared regional session constants
     (US_ET, EUROPE_CET/EET, LONDON_WET, GERMAN_REGIONAL, TOKYO, …) — and
     falls back to the old `CURRENCY_WINDOWS` only for legacy rows with no
     canonical symbol (or an unseeded suffix). Unresolvable → err OPEN, as
     before. `MarketWindow` gained `weekend: 'FRI_SAT'` for the
     Sunday–Thursday venues (Tadawul, Qatar, Tel Aviv), which the old model
     wrongly closed on their trading Sunday. The weekend gate is judged on the
     UTC day the **session belongs to** (the same `belongsToNextUtcDay`
     attribution rule as `liveTradingDayUtc` in point 4), not the raw clock
     day — a wrapping market's Monday session starting Sunday ~22:00 UTC is
     OPEN (prices no longer resume 1–2h late every Monday), and its
     Friday-23:00-UTC pre-midnight arm (already Saturday locally) is CLOSED.
  3. `isExchangeOpen(exchangeCode, now)` for callers gating on a venue
     directly — the backfill's "defer STOCK pulls during the US session"
     check (`isStockMarketOpen('USD')` → `isExchangeOpen('US')`).
  4. **Wrap-aware live trading-day (the former P4):** Guard 2 of the reconcile
     heal compared the live snapshot's raw UTC day against the settled bar's
     trading day, which under-counts by one for a price captured in the
     pre-midnight arm of a midnight-wrapping session (summer ASX, NZX) — in
     the window before that session's bar lands, the heal could roll a fresh
     intraday price back to the PRIOR session's settled close. New
     `liveTradingDayUtc(updatedAt, canonicalSymbol, currency)`: for a wrapping
     window, a stamp with `minutes ≥ openMin` belongs to the NEXT UTC day's
     bar. Deliberately conservative for pad-only wraps (Tokyo/Korea, whose
     real sessions start after 00:00 UTC): a pre-midnight stamp there is a
     pre-open fetch already carrying the prior close, so the heal it defers is
     a no-op — deferral can never regress, only postpone an idempotent write.
- **Consequences:** cross-currency listings refresh during their real session
  and reconcile against the right closed-window; the reconcile no-regress
  guard is sound for wrapping markets (regression test: a Mon-23:45-UTC
  `BHP.AX` snapshot is not rolled back to Monday's close). Holidays/half-days
  remain unmodelled and DST remains absorbed by wide windows (the ADR-level
  coarseness is unchanged — this fixes *which* window, not window precision).
- **Rejected:** resolving the venue via `StockAsset.exchangeId` at the call
  sites (adds a DB join to the hot refresh rebuild for information the suffix
  already carries for every supported listing class; revisited only if dotted
  US class shares are ever supported — see the point-1 divergence note); a
  real per-exchange trading calendar with holidays (out of proportion at
  target scale — the model stays a load-reduction heuristic that errs open).

## ADR-56 — Dotted US class shares (`BRK.B`) supported end-to-end via venue-authoritative resolution

- **Status:** Accepted (2026-07-06 — owner-directed after finding `BRK.B`
  unsearchable; supersedes the same-day TODO deferral).
- **Context:** Finnhub's US notation uses a dot for SHARE CLASSES (`BRK.B`,
  `MKC.V`, `LGF.A`) — the same separator every venue suffix uses (`VOD.L`).
  The codebase treated "dot = exchange suffix" everywhere, so such listings
  were unsupported end-to-end: (a) search mapped matches to exchanges by
  suffix, so suffix `B` matched no Exchange row and the match was silently
  dropped from the picker; (b) quote routing sent any dotted symbol to Yahoo,
  which wants dash notation (`BRK-B`) that `toYahooSymbol` didn't produce —
  validation 404'd and position creation was rejected; (c) the historical
  backfill sent the dotted key to Yahoo's chart API with the same 404. A real
  `BRK.B` holder could not use the app.
- **Decision — the stored venue is authoritative; the string decides only
  what it can prove:**
  1. **New `market-data/symbol-venue.ts`** — the one place that knows the
     class-share/venue distinction. `isUsClassShareSymbol` (a SINGLE-letter
     dot-suffix that is no seeded exchange code is a share class — exact,
     because the seed mirrors Finnhub's full venue-suffix vocabulary, except
     the one collision `V` = TSX Venture, which only the stored venue can
     disambiguate); `usesFinnhubQuote` (stored venue wins; string fallback:
     no dot ⇒ Finnhub, class-share dot ⇒ Finnhub — its native notation —
     venue dot ⇒ Yahoo); `usClassShareDashForm`; `hasVenueSuffix`.
  2. **Search:** venue per match = stored `StockAsset.exchange` (the ADR-49
     US enumeration writes `exchangeId = US` for every US listing incl.
     dotted class shares — the SAME query that already fetched per-symbol
     currency now also selects the exchange) → suffix → the string-provable
     class-share rule (⇒ US) → drop (multi-letter preferred-share suffixes
     stay unsupported/dropped, as before). Fixes the import route's provider
     fallback too (it calls the same `searchStockSymbols`); import's
     local-master path already joined `exchange` and needed nothing.
  3. **Live quotes:** `StockRefreshService` routes via `usesFinnhubQuote`.
     The refresh queue rebuild batch-fetches stored venues for dotted symbols
     (one indexed query per rebuild); the prime path (`primeCacheIfMissing`)
     resolves the venue itself with one indexed lookup — public signature
     unchanged, so all callers (position create, import commit, off-hours
     self-heal) inherit the fix. Finnhub accepts `BRK.B` natively — no Yahoo
     translation needed on this path.
  4. **Historical backfill:** `toYahooSymbol` translates the string-provable
     class shares to Yahoo's dash form (`BRK.B` → `BRK-B`) inside the
     provider (covers all three Yahoo URL builds); the `V`-collision case is
     resolved by the backfiller (`resolveYahooQuerySymbol`: stored venue US +
     a dot ⇒ pass the dash form as the QUERY symbol), while every stored fact
     (`stock_price_history`/splits/dividends/events, the backfill key) keeps
     the canonical dotted form.
  5. **Market hours (ADR-55):** no change needed — `BRK.B` falls through to
     the USD currency window and `MKC.V`'s suffix collision lands on the
     TSX-Venture window, which is the identical `US_ET` session (Toronto
     trades Eastern Time).
- **Consequences:** `BRK.B` is searchable, creatable, live-priced (Finnhub),
  and history-backfilled (Yahoo dash form) with zero schema changes. `MKC.V`
  works fully once the US enumeration has stamped its `StockAsset` row with
  the US venue (a row first created by the SEARCH write-through carries the
  suffix-derived TSX-Venture venue, which does NOT work — mis-routes to Yahoo
  → 404 → position creation rejected; the code-review round surfaced that
  insert-only writes would keep it wrong forever, so the enumeration gained a
  **venue reconciliation**: every dotted row it lists gets `exchangeId` +
  the currency reference copy corrected to US via chunked `updateMany` —
  names untouched, bare symbols excluded, so a wrong first-writer venue
  self-heals within one daily run). The `V` collision is the worked example,
  but every single-letter seeded code (`F`, `L`, `T`, `V`) collides the same
  way — `V` is just the one with a known real instrument; layer 1 (stored
  venue) disambiguates them all identically. **Accepted residuals:** (a)
  in the window before the next enumeration run, a first-searched `MKC.V`
  shows TSX-Venture metadata in the picker and cannot be added (heals within
  ≤24h); (b) US **preferred** shares (multi-letter suffixes, `BML.PRG`) stay
  unsupported — different Yahoo mapping, no demand; (c) a `V`-collision class
  share whose no-history backfill row went EXHAUSTED pre-reconciliation is
  never re-claimed by cadence (`latestFilled` null) — self-heals on re-prime
  only; (d) the theoretical string collision "a US class share and a real
  TSX-Venture listing share the same `X.V` string" cannot be represented at
  all (`canonicalSymbol` is globally UNIQUE) — the reconciliation biases such
  a row to US, matching the venue-authoritative rule.
- **Rejected:** treating any unrecognized suffix as US (a future venue would
  silently mis-file as a US listing — wrong data beats missing data is false
  here); canonicalising class shares to the dash form (Finnhub, the primary
  US provider AND the enumeration source, uses dots — the translation belongs
  at the Yahoo boundary); threading `exchangeCode` through every
  `primeCacheIfMissing` caller (the service owns Prisma; one indexed lookup
  on the rare prime path keeps the public contract stable).

## ADR-57 — Throttler counters in Redis with an in-memory fallback (never fail closed, never fail open)

- **Status:** Accepted (2026-07-07 — closes the TODO.md P2 item).
- **Context:** `@nestjs/throttler` guarded the auth surface (`/auth/login`,
  `/auth/forgot-password`, OTP, change-password, …) with its default
  in-process `Map` storage. Two consequences: (a) counters reset on every
  api restart, so each deploy handed an attacker a fresh budget; (b) a
  second `api` container behind Caddy would keep its own counters, doubling
  the effective limits per added instance. Redis was already wired
  (`RedisModule`), but the project's Redis is deliberately OPTIONAL —
  `REDIS_URL` unset in dev, reconnect-forever on outage — while the
  throttler storage sits inside a guard: an `increment()` that throws turns
  every login attempt into a 500.
- **Decision:** `ResilientThrottlerStorage`
  (`src/redis/resilient-throttler-storage.ts`, provided/exported by the
  global `RedisModule`, passed as `storage` via
  `ThrottlerModule.forRootAsync`):
  1. **Redis path** — delegates to `@nest-lab/throttler-storage-redis`
     (the adapter the throttler docs point to; one atomic Lua script over a
     hits key + block key, race-free across instances). It is handed the
     EXISTING `RedisService` ioredis connection via a new `nativeClient`
     getter — no second connection; the adapter never disconnects a
     connection it didn't create, so `RedisService` keeps sole lifecycle
     ownership.
  2. **Fallback path** — when there is no client (`REDIS_URL` unset) or the
     connection isn't `ready`, or when the Redis increment throws
     mid-flight, delegate to a privately-constructed built-in
     `ThrottlerStorageService` (in-memory). The wrapper forwards
     `onApplicationShutdown` to it (manually-constructed → Nest won't call
     its hook) so its per-hit timeouts are cleared.
  3. Throttle policies themselves are unchanged (`short` 10/60s,
     `sustained` 5/15min + per-route `@Throttle` overrides).
- **Consequences:** Limits survive deploys and are correct across future
  horizontal scaling; dev keeps working with zero config; a Redis outage
  degrades to exactly today's single-instance baseline (per-instance
  limits), never a lockout, never unlimited. Keys are namespaced
  `throttle:` inside the wrapper so counters are identifiable among the
  cache keys sharing the Redis DB; they assume that DB keeps Redis's
  default `noeviction` policy (the compose stack sets no `maxmemory`
  policy) — if the cache DB ever moves to an `allkeys-*` eviction policy,
  counters could be silently evicted under memory pressure and must move
  to their own DB/policy first. **Accepted residuals:** (a) counters
  restart when availability flips (Redis and memory don't share state, and
  the per-call store decision is never latched) — each flip grants a fresh
  window, so an attacker who can INDUCE repeated flips (e.g. pushing Redis
  into its timeout envelope) gets repeated fresh windows, not just one;
  accepted because the alternative on this surface is fail-closed login
  lockout, and each store still enforces its own limit at all times;
  (b) while degraded, multi-instance limits multiply per instance and the
  in-memory store grows one entry + timer per distinct tracker key with no
  cap beyond TTL expiry (today's single-instance baseline).
- **Rejected:** **fail closed** (Redis down → 429/503 — strongest against
  attackers timing an outage, but a Redis flap locks every user out of
  login); **fail open** (Redis down → unthrottled — an attacker who can
  degrade Redis gets an unlimited credential-stuffing window); **hand-rolled
  Lua storage** (no new dependency, but we'd own the atomicity/block-window
  correctness the maintained adapter already encodes); **a dedicated second
  Redis connection for the throttler** (nothing gained at our scale; the
  shared connection's `maxRetriesPerRequest: 3` already fails fast into the
  fallback during an outage).

## ADR-58 — `trustProxy` is opt-in via `TRUST_PROXY`, default off (X-Forwarded-For is attacker-controlled without a proxy)

- **Status:** Accepted (2026-07-07 — surfaced by the ADR-57 code review).
- **Context:** `main.ts` hardcoded `new FastifyAdapter({ trustProxy: true })`,
  with a comment claiming Caddy fronts the API in production. It doesn't —
  the compose stack publishes the api container's port directly
  (`${API_PORT:-3001}:3001`, DEPLOY.md's no-domain state), so there is NO
  proxy in the API path. `trustProxy: true` makes Fastify take the
  left-most `X-Forwarded-For` entry as `req.ip`, and that header is fully
  client-controllable when the client reaches Fastify directly: an attacker
  could rotate a fake XFF per request and get a fresh per-IP rate-limit
  bucket every time — bypassing the login/OTP/reset throttles entirely
  (Redis-backed or not, ADR-57) and poisoning any IP-based audit trail.
- **Decision:** `trustProxy` is driven by a new `TRUST_PROXY` env var,
  parsed by `src/common/trust-proxy.ts`: unset/`false` → `false` (the
  default — correct for local dev and for the current direct-published
  port), `true` → trust all hops, a bare integer → hop count, anything
  else → comma-separated address/CIDR list. The compose file passes it
  through (default empty); `.env.example` + DEPLOY.md §6 instruct setting
  `TRUST_PROXY=true` at the same moment Caddy starts fronting the API
  (Caddy sanitizes client-supplied XFF by default, so trusting it there is
  safe) — and never while the port is still published directly: the
  sanitization only covers traffic that transits Caddy, so removing the
  compose `ports:` publish is a MANDATORY part of that same step (a
  still-reachable direct port reopens the forgery hole this ADR closes).
- **Consequences:** Today's deployment loses nothing (no proxy → the header
  was absent for legitimate traffic; `req.ip` stays the socket peer — the
  real client IP under iptables DNAT port-forwarding; with Docker's
  userland proxy enabled every external client instead appears as the
  bridge gateway IP, collapsing per-IP limits into one bucket — a
  pre-existing condition in EITHER trust mode, worth verifying on the
  production daemon) and the forgery hole is closed.
  The cost is one coupled deployment step: whoever adds the
  `api.yourdomain.com` Caddy block MUST also set `TRUST_PROXY=true`, or
  every request's `req.ip` becomes the Caddy container IP and the per-IP
  limits collapse into one shared bucket (throttling everyone as one user —
  loud and quickly noticed, vs. the silent bypass the old default allowed).
- **Rejected:** keeping `trustProxy: true` until the Caddy switch (leaves
  the bypass open in the current topology for zero benefit); `NODE_ENV`-
  based inference (the trust decision tracks the network topology, not the
  build mode); trusting a fixed compose-network CIDR (compose assigns
  subnets dynamically; an env var the operator sets when the topology
  actually changes is honest about who knows the truth).

## ADR-59 — bcrypt cost 12 for passwords (single `BCRYPT_COST` constant) + rehash-on-login; OTP codes stay at cost 10

- **Status:** Accepted (2026-07-11 — closes the TODO.md P2 item).
- **Context:** Password hashing ran at bcrypt cost 10 in three places
  (signup in `UsersService.create`, change-password and reset-password in
  `PasswordResetService`), plus the login timing pad. OWASP (2023+)
  guidance is ≥12 for bcrypt. Cost is baked into each stored hash, so a
  bump only affects NEW hashes — existing users would stay at 10
  indefinitely unless something re-hashes them.
- **Decision:**
  1. **One constant** — `src/auth/bcrypt.constants.ts` exports
     `BCRYPT_COST = 12`; all three password hash sites and the
     `TIMING_PAD_HASH` read it. No env var: the cost is a security
     invariant reviewed in code, not an operator tunable.
  2. **Rehash-on-login** — after a successful `bcrypt.compare` in
     `AuthService.validateUser`, if `bcrypt.getRounds(storedHash) <
     BCRYPT_COST` the just-verified plaintext is re-hashed at the current
     cost and written back, merged into the same conditional UPDATE that
     clears failure state. The write deliberately does NOT bump
     `passwordChangedAt`: the secret is unchanged, and bumping the
     session-invalidation watermark would sign out every session of a
     user who merely logged in. The write is **hash-guarded** (`updateMany
     where { id, password: verifiedHash }`), not a blind update: two
     bcrypt ops (~500ms) sit between the user read and the write, so a
     concurrent password change/reset committing inside that window would
     otherwise be silently clobbered by a re-hash of the OLD plaintext
     (reverting the change while its `passwordChangedAt` bump survives —
     in the compromised-account scenario, an attacker logging in with the
     stolen old password during the victim's reset could revert the
     reset). Matching on the exact verified hash turns the race into a
     0-row no-op; losing the piggybacked lockout-state reset in that rare
     case is benign (the next successful login redoes it).
  3. **Email-OTP hashing stays at cost 10** (its own local constant, with
     a comment). A 6-digit code is defended by the 5-attempt row lock +
     10-minute TTL (ADR-34), not by hash cost, and OTP hashes are
     minted/compared on unauthenticated endpoints whose per-IP CPU
     (denial-of-wallet) budgets in `auth.controller.ts` are calibrated to
     ~60ms per bcrypt operation — cost 12 would quadruple attacker-driven
     CPU for zero real security gain.
  4. **Timing pad at cost 12** — the pad must match the terminal state.
     Accepted migration residual: a not-yet-rehashed cost-10 user
     compares faster (~60ms) than the pad (~250ms), so "exists with a
     stale hash" is transiently timing-distinguishable from "doesn't
     exist"; the population converges to 12 as users log in.
- **Consequences:** Signup / login / password-change latency gains
  ~200ms per bcrypt operation (~60ms → ~250ms on modern x86) —
  acceptable at the ~100-concurrent scale target. Existing hashes
  upgrade lazily and invisibly; a user who never logs in again keeps a
  cost-10 hash (harmless — compare reads the cost from the hash).
  The unauthenticated login/signup denial-of-wallet envelopes grow ~4×
  with the cost: `/auth/login` (10/min/IP) worst-cases at ~2.5s
  attacker-driven bcrypt CPU per IP-minute (~5s on the one-time legacy
  rehash login, which runs two ops), `/auth/signup` (5/min/IP) at
  ~1.25s — still bounded by the same per-IP throttles and accepted at
  the scale target. The OTP endpoints' envelopes are unchanged (see 3).
  The OTP cost-10 divergence is guarded by a spec assertion
  (`email-otp.service.spec.ts` asserts `getRounds === 10`), per the
  "automate invariants, don't rely on memory" rule.
- **Rejected:** an env-var cost (invites silent weakening and
  dev/prod drift); a batch re-hash migration (impossible — hashing needs
  the plaintext, which only the user has); bumping the OTP cost to match
  (see 3); forcing a password reset on legacy-hash users (hostile UX for
  zero gain at this threat level).
