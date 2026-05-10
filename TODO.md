# R Trading Journal TODO

This file tracks future work that should not be loaded into every AI session by default.

Items are sorted by priority:

- **P1**: important, should be done before releasing to public
- **P2**: better to do soon after releasing to public
- **P3**: nice to have
- **P4**: extreme-case protection — accept the downfall at current scale; revisit only if observed

When an item is done, remove it from this file.

## P2

(none currently)

## P3

- **Strict per-currency FX missing detection**. `PortfolioService.fxRateOf` silently falls back to `1.0` when a currency is missing from the FX response. Outright FX failure already throws `FX_RATES_UNAVAILABLE`, but a partially-incomplete map (e.g. base USD, response missing JPY) silently treats JPY-denominated positions as if 1 JPY = 1 USD. Switch to log-and-warn per missing currency, or fail loud with a per-currency error code, when the FX provider's incomplete-response behaviour is better understood.

- **TWRR is misnamed**. The formula `(NAV − totalInvested) / totalInvested × 100` is "total return on invested cash", not Time-Weighted Rate of Return (which requires sub-period geometric linking around each cashflow). Either rename the response field to `totalReturnPct` (cleanest, but breaks the API contract — coordinate with frontend) or implement a proper TWRR. Pre-existing; flagged so the next dashboard / Historical-P&L feature can decide.

- **Use `class-validator` + global `ValidationPipe` for query-param validation**. `GET /positions/closed` currently does an inline `if (!CLOSED_POSITION_SORT_BY.includes(...)) throw` check. Cleaner to define a `ClosedPositionsQueryDto` with `@IsIn(CLOSED_POSITION_SORT_BY)` etc. so the global ValidationPipe handles it consistently with the rest of the codebase. Cosmetic but worth doing when other sortable list endpoints land.

- **Provider-agnostic crypto symbol resolution**. Today `Position.coinGeckoId` is required for CRYPTO and bakes the provider name (CoinGecko) into both the schema and the API. Mirror what was done for stocks (canonical symbol resolved by the provider class, not by the Position): introduce a provider-agnostic `cryptoCanonicalSymbol` (or rename `coinGeckoId` to a neutral name) and have `CryptoRefreshService`/`CoinGeckoProvider` own the translation. Migration path: add the new column, dual-write for one release, then drop `coinGeckoId`. Touch CreatePositionDto + service validation accordingly.

- **Reconciliation / atomicity coverage at unit-test layer is missing**. Every spec that mocks `prisma.$transaction` does so as `(fn) => fn(tx)` — the callback runs against the same mock with no rollback semantics. So if a service throws inside the callback, our tests can't verify that the writes performed before the throw are rolled back. We currently have **zero unit-level coverage** of the atomicity guarantees that the entire write-hooks design depends on. Plan: lean on the real-DB reconciliation integration test (separate TODO below) once the test-DB harness is in. Pick this up before the next major refactor of the write-path.

- **Transaction.currency snapshot column — guard option**. Today `Transaction` has no `currency` field; the position-currency Balance row that the txn debits/credits is inferred from `position.currency` at write time. `UpdatePositionDto` doesn't expose `currency` so this is safe today, but the schema invites silent Balance corruption if `Position.currency` ever becomes mutable. Cheapest defence: add an explicit guard on Position update that throws if any code path tries to mutate `currency`. (The denormalize-onto-Transaction alternative is over-defence given the current write surface.)

- **Prisma enums for `Position.assetType`, `Transaction.type`, `Cashflow.type`, recurring `endType`**. Today these are free-form `String` columns; the "STOCK"/"CRYPTO" constraint lives in DTO validators + TypeScript types only. Any code path that writes to the DB without going through the API layer (future bulk import, admin tooling, migration script) can silently insert a wrong-cased or invalid value, and the frontend chokes on read. Converting to Prisma enums adds a database-level CHECK and lets us delete the `as AssetType` casts in calculators. Cost: a one-time Postgres column-type migration per column.

- **TTL fallback on `PortfolioService.getDefaultPortfolioId` cache (~1h)**. The cache is invalidated explicitly via `invalidateDefaultPortfolioCache(userId)`, but there are no callers today (the user-delete / portfolio-delete paths don't exist yet). A low-cost TTL fallback ensures out-of-band changes (manual SQL, future bulk-portfolio-rename) are eventually picked up without anyone needing to remember the explicit-invalidate call.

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

- **Closed-position detail dialog redesign**. `PositionList.bridgeClosedForDetailDialog` synthesizes `currentPrice=0`, `unrealisedPnl=0`, etc. so the legacy `PositionDetailDialog` can render a closed row. Those zero fields are then displayed verbatim in the dialog ("Current Price: 0", "Unrealised P&L: 0") with green/red coloring — visually misleading. Redesign the dialog to branch on `position.isOpen` and only show the fields that apply to closed positions (entry / exit dates, realised P&L, average entry, fees, transactions list). Then drop `bridgeClosedForDetailDialog` entirely.

- **Mobile bulk-select on closed positions**. Desktop closed table has Checkbox + bulk delete. Mobile `ClosedPositionCard` has no Checkbox, so mobile users can't multi-select for `PositionBulkActions`. Add a Checkbox to the card mirroring `PositionCard`'s pattern and plumb `isSelected` / `onToggleSelect` through.

- **`aria-sort` + `aria-label` on `ClosedPositionTable` sort headers**. Sort buttons on the closed-position table communicate state visually (icon + opacity) but expose nothing to assistive tech. Add `aria-sort={...}` on `<TableHead>` and `aria-label="Sort by X, currently Y"` on the button.

- **Narrow FX-unavailable detection to the 503 / `FX_RATES_UNAVAILABLE` code**. Today `metricsQuery.isError` (used by both the `AuthenticatedLayout` banner and the `Dashboard`'s `fxRatesMissing` prop) flags *any* query failure as "FX rates missing" — auth lapse, generic 500, network outage all surface as FX-specific copy. Switch the check to inspect `error instanceof ApiError && error.status === 503` (and ideally `error.details.code === 'FX_RATES_UNAVAILABLE'`).

- **Date-filter dropdown on Dashboard is currently cosmetic**. Pre-D4 it filtered transactions before client-side metrics recomputation; post-D4 the dropdown is local state passed only to the mocked benchmark chart. Until historical/period metrics ship (separate TODO above re: time-series storage), the control changes nothing user-visible. Either hide it, or wire it to a real `?from=&to=` query against a future `/portfolio/metrics?period=` endpoint. Hide is the cheap fix today.

- **`placeholderData: keepPreviousData` across portfolio/positions queries**. Today the dashboard and `PositionList` flash a full-page shimmer on every mutation invalidation because each query's `isLoading` flips back to `true` on refetch. Switching to TanStack v5's `placeholderData: keepPreviousData` keeps the previous snapshot visible during the refetch. Apply to: `usePortfolioMetrics`, `useOpenPositions`, `useClosedPositions`, `useTags`, `useUserSettings`.

- **Backend search support on `/positions/closed`**. Today the closed-tab search input filters only the current page (the backend endpoint accepts only `sortBy / sortDir / page / pageSize`). UI shows a "(searching current page only)" disclaimer as a stop-gap. Add `?search=` to `getClosedPositions` (case-insensitive ticker / assetType / remarks match), then drop the disclaimer from the frontend.

## P4

- **Soft-cap on `GET /positions/open` payload size**. The endpoint is intentionally unpaginated (open lists are small in practice). At 100k-user scale, a power user with 1000+ open positions produces a multi-MB response and triggers an unbounded first-trade `findMany`. The downfall is acceptable at current scale (no user observed near 200 open positions). When it does become a problem, options: (a) hard-cap at e.g. 500 with a 413 response over that, (b) opt-in pagination via `?page=&pageSize=` while keeping the default unpaginated, (c) a distinct `/positions/open/summary` endpoint that returns ticker + qty + marketValue only.
