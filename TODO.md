# R Trading Journal TODO

This file tracks future work that should not be loaded into every AI session by default.

Items are sorted by priority:

- **P1**: important, should be done before releasing to public
- **P2**: better to do soon after releasing to public
- **P3**: nice to have
- **P4**: extreme-case protection — accept the downfall at current scale; revisit only if observed

When an item is done, remove it from this file.

## P1

- **Fix the failing `getClosedPositions` unit test (`prisma.portfolio.findUniqueOrThrow is not a function`)**. `portfolio.service.spec.ts` test "queries with the closed-list filter and chosen sort" (around line 491) fails because the Prisma mock in that spec does not define `portfolio.findUniqueOrThrow`, while `getClosedPositions` calls it on the `sortBy === 'realisedPnl'` path. Confirmed **pre-existing and unrelated** to the periodReturn work (reproduced with those changes git-stashed). First investigate **when and why** it started failing — `git log -p`/`git bisect` on `portfolio.service.ts` and `portfolio.service.spec.ts` to find the commit that introduced the `findUniqueOrThrow` call (or removed the mock), and confirm whether production code is correct and only the test mock is stale (most likely) or there is a real defect. Then add `findUniqueOrThrow` to the mock (returning a `{ currency }` row) and assert the realised-PnL sort path. P1 because a red test suite masks future regressions.

## P2

(none currently)

## P3

### Blocked on prerequisites

- **Closed-position detail dialog redesign**. `PositionList.bridgeClosedForDetailDialog` synthesizes `currentPrice=0`, `unrealisedPnl=0`, etc. so the legacy `PositionDetailDialog` can render a closed row. Those zero fields are then displayed verbatim in the dialog ("Current Price: 0", "Unrealised P&L: 0") with green/red coloring — visually misleading. Redesign the dialog to branch on `position.isOpen` and only show the fields that apply to closed positions (entry / exit dates, realised P&L, average entry, fees, transactions list). Then drop `bridgeClosedForDetailDialog` entirely.

- **Reconciliation / atomicity coverage at unit-test layer is missing**. Every spec that mocks `prisma.$transaction` does so as `(fn) => fn(tx)` — the callback runs against the same mock with no rollback semantics. So if a service throws inside the callback, our tests can't verify that the writes performed before the throw are rolled back. We currently have **zero unit-level coverage** of the atomicity guarantees that the entire write-hooks design depends on. Plan: lean on the real-DB reconciliation integration test (separate TODO below) once the test-DB harness is in. Pick this up before the next major refactor of the write-path.

- **Reconciliation integration test for Step B write hooks**. Mixed sequence (create position, txns, cashflows, edit txn, archive txn, archive position) against a real test database; assert `Σ Balance` matches an independent recomputation and Position denormalized fields match a fresh replay. Punted from the original Step B because it needs test-DB tooling that doesn't exist yet (jest-environment integration, isolated `prisma migrate deploy`, fixture seeding). Worth its own ticket once the test-DB harness is in.

- **Row-locking (`SELECT ... FOR UPDATE`) on Balance/Position read-then-write paths if observed concurrent contention**. Today we rely on Postgres's atomic `{ amount: { increment: delta } }` for Balance updates (no read-modify-write at the app layer) and `$transaction` for the find-then-update pairs. Two users editing the same txn / position concurrently is essentially zero-probability at target scale; revisit only if measured.

- **Time-series storage for historical price data** (prerequisite for Historical P&L / 7-day P&L / 30-day P&L / equity curve features). **Requires a technical design discussion before implementation.** Open questions to resolve in that design:
  - Storage choice: TimescaleDB extension on the existing Postgres (preferred because the same DB, hypertables, and continuous aggregates handle partitioning and rollups out of the box) vs. a dedicated time-series DB (InfluxDB / QuestDB / ClickHouse: better raw performance but adds an operational store to keep in sync) vs. plain Postgres partitioning (manual, fine for early scale).
  - Schema: `price_history (ticker, asset_type, timestamp, price)` hypertable; whether to also store FX rate history (likely yes, because historical P&L in base currency requires period-correct FX).
  - Write path: extend `StockRefreshService` / `CryptoRefreshService` to write through to both Redis (current price) and Postgres (history) on each refresh tick. Consider write batching.
  - Retention policy: how far back to keep raw ticks; what continuous-aggregate windows to materialise (1d / 7d / 30d / 1y rolling); compression policy.
  - Backfill: do we backfill historical prices on first user signup or first position add? Where from? Most providers limit free historical access.
  - Read path: where the Historical P&L computation lives (likely a new service in the `portfolio/` module that joins user transactions against price history at chosen timestamps).
  - Decision must be revisited only when the Historical P&L feature is on the active roadmap. Do not pre-build the infrastructure.

- **True calendar-YTD money-weighted return** (distinct from the shipped `projectedAnnualReturn`). `projectedAnnualReturn` anchors the *terminal* NAV at this year's 31 Dec and needs no snapshot. A *true* calendar-YTD figure (return measured from 1 Jan of the current year up to now) instead needs the **opening NAV on 1 Jan as the first inflow**. The cash portion is replayable from cashflows/transactions, but the **market-exposure portion is not** (replay would need historical market prices of open positions on 1 Jan, which we don't store). So this is blocked on the "Time-series storage for historical price data" item above (or a dedicated NAV-snapshot table). Once unblocked: add a `ytdReturn` field, seed the flow series with opening NAV @ 1 Jan and terminal NAV @ now, and reuse `calculateXirr`. Also enables the deferred SPY YTD comparison.
  - **Known label limitation in the meantime**: `projectedAnnualReturn` annualises from the *first-ever deposit* to year-end, so for any account older than ~1 year it is effectively the lifetime annualised XIRR (terminal nudged to 31 Dec), **not** "this year's" return — even though the dashboard card reads "Annualised return (this year)" / "本年度年化報酬率". This is accurate only while the account's history is ≲ 1 year (true for the only current user, inception Dec 2025). When this true-YTD item lands it should replace the card, or the label should be softened earlier if the user base ages first.

- **Unit tests for FxRate sync and base-currency P&L sort**. Two untested paths added with the FxRate feature: (1) `MarketDataService.syncFxRatesToDb` — should cover normal upsert, empty-rates guard, and DB failure handling (confirmed warn-only, no re-throw). (2) `PortfolioService.getClosedPositions` with `sortBy === 'realisedPnl'` — should cover the raw-query path, `COALESCE` fallback when no FxRate row exists, search filter interaction, empty-results branch, and the two-phase fetch re-ordering logic. Needs a real-DB test harness (see reconciliation integration test item above) or careful `$queryRaw` mocking.

- **Cold-boot sort degradation when FxRate table is empty but Redis is warm**. `getClosedPositions(sortBy: 'realisedPnl')` silently applies `COALESCE(fx.rate, 1)` when the `FxRate` table has no rows for the portfolio's base currency, producing incorrect sort order. This window exists between server restart (Redis still warm, no new cache miss to trigger `syncFxRatesToDb`) and the first `getFXRates` cache miss (~up to 15 min). Fix options: (a) check row count for `baseCurrency` before the raw query and fall back to `entryDate` sort with a log warning, or (b) trigger a `getFXRates` call from `getClosedPositions` when the table is empty to prime the DB. Not critical at single-user scale but worth addressing before public launch.

## P4

- **Content-Security-Policy for the web app**. `nginx.conf` sets the safe baseline security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`) but no CSP. A strict CSP for the React 19 + Tailwind 4 bundle needs browser testing to avoid breaking inline styles/scripts and the Vite asset model, so it was intentionally deferred from the deploy work. When done: define a policy (likely `default-src 'self'`, explicit `connect-src` for the API origin / market-data calls, `style-src` accommodating Tailwind), test the full app in a browser, then add it as an `add_header` in all three nginx location scopes (server + `/assets/` + `=/index.html`, because nginx replaces inherited `add_header`).
- **Automated Postgres backups for the Droplet deployment**. The compose stack keeps all DB state in the `pgdata` volume; there is currently no automated backup. `DEPLOY.md` documents a manual `pg_dump | gzip` and recommends Droplet snapshots. When this matters, wire a host `cron` job running the dump and ship the artifacts off-Droplet (e.g. DigitalOcean Spaces) with a retention policy.
- **Soft-cap on `GET /positions/open` payload size**. The endpoint is intentionally unpaginated (open lists are small in practice). At 100k-user scale, a power user with 1000+ open positions produces a multi-MB response and triggers an unbounded first-trade `findMany`. The downfall is acceptable at current scale (no user observed near 200 open positions). When it does become a problem, options: (a) hard-cap at e.g. 500 with a 413 response over that, (b) opt-in pagination via `?page=&pageSize=` while keeping the default unpaginated, (c) a distinct `/positions/open/summary` endpoint that returns ticker + qty + marketValue only.
