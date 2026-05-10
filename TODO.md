# R Trading Journal TODO

This file tracks future work that should not be loaded into every AI session by default.

Items are sorted by priority:

- **P1**: important, should be done before releasing to public
- **P2**: better to do soon after releasing to public
- **P3**: nice to have
- **P4**: extreme-case protection — accept the downfall at current scale; revisit only if observed

When an item is done, remove it from this file.

## P2

- **Sortable position list columns**. After the positions endpoint becomes server-aggregated, implement column-header sorting on `/positions`:
  - Sortable columns: Date, Quantity, Total P&L, % NAV, Size (R).
  - New first column: **Date** (extracted from the Ticker subtitle, no time component, default sort = `date desc`).
  - Active column shows `ChevronUp`/`ChevronDown`; inactive sortable headers look like normal text but have a light-gray hover background. No persistent hover icon on inactive columns.
  - Click on the already-active column toggles direction; click on a different column starts at `desc`.
  - Nulls (e.g. missing entry date, null `sizeR`) sort to the bottom regardless of direction.
  - Sort state is shared across the Open/Closed tabs (single source of truth) and is **not** persisted across page loads.
  - Sort fires a new API call: query params `?sortBy=date|quantity|totalPnl|percentNAV|sizeR&sortDir=asc|desc&status=open|closed|all`. Server sorts the enriched set, then paginates.
  - Loading: show `PositionListShimmer` while a re-sort request is pending.
  - Mobile: replace the sort-by-headers UX with a sort icon button in the search row that opens a Popover with the 5 options (radio list) and an asc/desc toggle.
  - i18n keys under `positions.sort.*` for both `en` and `zh-TW`.

## P3

- **Per-request memoization of `loadPortfolioState`** (or a combined `/portfolio/snapshot` endpoint). Today `GET /portfolio/nav` and `GET /positions/open` each call `PortfolioService.loadPortfolioState` independently, doubling the `getBatchPrices` + `getFXRates` work when both endpoints fire on the same page-load. Acceptable while the dashboard widget and positions page are on different routes; revisit when (a) the dashboard adds an open-positions widget alongside the NAV widget, or (b) measured Finnhub queue pressure justifies the change. Two acceptable shapes: (1) `AsyncLocalStorage`-keyed per-request memoizer on `MarketDataService.getBatchPrices` + `getFXRates`, (2) collapse to one `/portfolio/snapshot` endpoint returning both metrics + open positions in a single call. Prefer (2) — cleaner contract.

- **Strict per-currency FX missing detection**. `PortfolioService.fxRateOf` silently falls back to `1.0` when a currency is missing from the FX response. Outright FX failure already throws `FX_RATES_UNAVAILABLE`, but a partially-incomplete map (e.g. base USD, response missing JPY) silently treats JPY-denominated positions as if 1 JPY = 1 USD. Switch to log-and-warn per missing currency, or fail loud with a per-currency error code, when the FX provider's incomplete-response behaviour is better understood.

- **TWRR is misnamed**. The formula `(NAV − totalInvested) / totalInvested × 100` is "total return on invested cash", not Time-Weighted Rate of Return (which requires sub-period geometric linking around each cashflow). Either rename the response field to `totalReturnPct` (cleanest, but breaks the API contract — coordinate with frontend) or implement a proper TWRR. Pre-existing; flagged so the next dashboard / Historical-P&L feature can decide.

- **Use `class-validator` + global `ValidationPipe` for query-param validation**. `GET /positions/closed` currently does an inline `if (!CLOSED_POSITION_SORT_BY.includes(...)) throw` check. Cleaner to define a `ClosedPositionsQueryDto` with `@IsIn(CLOSED_POSITION_SORT_BY)` etc. so the global ValidationPipe handles it consistently with the rest of the codebase. Cosmetic but worth doing when other sortable list endpoints land.

- **Provider-agnostic crypto symbol resolution**. Today `Position.coinGeckoId` is required for CRYPTO and bakes the provider name (CoinGecko) into both the schema and the API. Mirror what was done for stocks (canonical symbol resolved by the provider class, not by the Position): introduce a provider-agnostic `cryptoCanonicalSymbol` (or rename `coinGeckoId` to a neutral name) and have `CryptoRefreshService`/`CoinGeckoProvider` own the translation. Migration path: add the new column, dual-write for one release, then drop `coinGeckoId`. Touch CreatePositionDto + service validation accordingly.

- **Reconciliation / atomicity coverage at unit-test layer is missing**. Every spec that mocks `prisma.$transaction` does so as `(fn) => fn(tx)` — the callback runs against the same mock with no rollback semantics. So if a service throws inside the callback, our tests can't verify that the writes performed before the throw are rolled back. We currently have **zero unit-level coverage** of the atomicity guarantees that the entire write-hooks design depends on. Two ways to address: (a) write a thin "fake transactional Prisma" that records writes, exposes them via a snapshot, and rolls back on throw; (b) lean on the real-DB reconciliation integration test (also TODO above) instead. Pick one before the next major refactor of the write-path.

- **Multi-portfolio UI surface**. Schema already supports multiple `Portfolio` rows per user (Step A of the portfolio + balance redesign). Today the UI assumes one portfolio per user; controllers resolve the user's default via `PortfolioService.getDefaultPortfolioId(userId)`. To expose multi-portfolio:
  - Add `?portfolioId=` query param to all read endpoints (non-breaking; falls back to default when omitted).
  - Add `POST /portfolios`, `PUT /portfolios/:id`, `DELETE /portfolios/:id` (last must call `invalidateDefaultPortfolioCache(userId)` before completing).
  - Frontend: portfolio selector in the header; persist selection per session.

- **Transaction.currency snapshot column**. Today `Transaction` has no `currency` field; the position-currency Balance row that the txn debits/credits is inferred from `position.currency` at write time. `UpdatePositionDto` doesn't expose `currency` so this is safe today, but the schema invites silent Balance corruption if Position.currency ever becomes mutable. Two acceptable fixes:
  - (a) Denormalize `currency` onto Transaction at create time and use it in the write hooks.
  - (b) Add an explicit guard on Position update that throws if any code path tries to mutate `currency`.
  Option (b) is cheaper; option (a) is more defensive. Decide when the next Position-update feature is on the roadmap.

- **`Position.assetType`, `Transaction.type`, `Cashflow.type`, recurring `endType` etc. should be Prisma enums, not free-form `String`**. Calculators currently do `as AssetType` casts at the boundary; an enum tightens that. Run `prisma migrate` to convert column types and remove the casts.

- **Wire `invalidateDefaultPortfolioCache(userId)` into every user-deletion path** (account deletion, admin tooling, etc.) when those land. Method exists on `PortfolioService` but currently has no callers. Also consider adding a low-cost TTL fallback (~1h) so out-of-band changes (manual SQL, future bulk-portfolio-rename) are eventually picked up.

- **Reconciliation integration test for Step B write hooks**. Mixed sequence (create position, txns, cashflows, edit txn, archive txn, archive position) against a real test database; assert `Σ Balance` matches an independent recomputation and Position denormalized fields match a fresh replay. Punted from the original Step B because it needs test-DB tooling that doesn't exist yet (jest-environment integration, isolated `prisma migrate deploy`, fixture seeding). Worth its own ticket once the test-DB harness is in.

- **Drift sanity-check job for portfolio Balance + Position denormalized columns**. Spec called this out as optional. `@Interval` task that picks N random portfolios per hour, recomputes from scratch, logs warnings on drift. Backstop for any future write-path that bypasses the hooks (raw SQL, bulk import, etc.). Defer until any drift is observed in the wild.

- **Clarify `RecurringCashflow.remainingCount` semantics** when the user soft-deletes a generated cashflow. Today the `findAll` count and the AFTER_COUNT regenerate seed both include archived rows (i.e. lifetime cap, not live cap), so a user who deletes a bad row sees "0 remaining" without any way to regenerate. Decide product call: lifetime cap (document loud in the UI) vs. live cap (filter `deletedAt: null` in both places + add a unit test).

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

- **Narrow FX-unavailable detection to the 503 / `FX_RATES_UNAVAILABLE` code**. Today both `usePortfolioData.fxRatesError` (legacy hook) and `DashboardPage`'s `metricsQuery.isError` flag *any* query failure as "FX rates missing" — auth lapse, generic 500, network outage all surface as FX-specific copy. Switch both to inspect `error instanceof ApiError && error.status === 503` (and ideally check `error.details.code === 'FX_RATES_UNAVAILABLE'`). Independent of which queries drive each banner.

- **Single source of truth for the FX-missing banner**. Today the `AuthenticatedLayout` top-level banner is driven by the legacy `usePortfolioData` (`needsFXRates && fxRatesError`), while `Dashboard` also receives `fxRatesMissing` via `DashboardPage` from `usePortfolioMetrics.isError`. On the dashboard route the two could disagree (different queries, different failure timing). Consolidate: drive the layout banner from `usePortfolioMetrics` (or whatever replaces `usePortfolioData` in D5), drop the in-Dashboard prop. Best done as part of the D5 cleanup that deletes `usePortfolioData`.

- **Date-filter dropdown on Dashboard is currently cosmetic**. Pre-D4 it filtered transactions before client-side metrics recomputation; post-D4 the dropdown is local state passed only to the mocked benchmark chart. Until historical/period metrics ship (separate TODO above re: time-series storage), the control changes nothing user-visible. Either hide it, or wire it to a real `?from=&to=` query against a future `/portfolio/metrics?period=` endpoint. Hide is the cheap fix today.

- **`placeholderData: keepPreviousData` across portfolio/positions queries**. Today the dashboard and `PositionList` flash a full-page shimmer on every mutation invalidation because each query's `isLoading` flips back to `true` on refetch. Switching to TanStack v5's `placeholderData: keepPreviousData` keeps the previous snapshot visible during the refetch and matches what `usePortfolioData` used to do via its merged `isLoading` flag. Apply to: `usePortfolioMetrics`, `useOpenPositions`, `useClosedPositions`, `useTags`, `useUserSettings`.

- **Backend search support on `/positions/closed`**. Today the closed-tab search input filters only the current page (the backend endpoint accepts only `sortBy / sortDir / page / pageSize`). UI shows a "(searching current page only)" disclaimer as a stop-gap. Add `?search=` to `getClosedPositions` (case-insensitive ticker / assetType / remarks match), then drop the disclaimer from the frontend.

- **Position-picker fetch independent of closed-tab pagination**. `TransactionFormDialog`'s `positions` prop is built from `[...openPositionsRaw, ...closedPositionsRaw]` — when the user logs a late-arriving DIVIDEND/correction against a closed position, that position must currently be on the visible closed-tab page or it won't appear in the dropdown. Long-term fix: dedicated `GET /positions/lookup?ticker=` (or unpaginated lean list) for the txn form's picker.

## P4

- **Soft-cap on `GET /positions/open` payload size**. The endpoint is intentionally unpaginated (open lists are small in practice). At 100k-user scale, a power user with 1000+ open positions produces a multi-MB response and triggers an unbounded first-trade `findMany`. The downfall is acceptable at current scale (no user observed near 200 open positions). When it does become a problem, options: (a) hard-cap at e.g. 500 with a 413 response over that, (b) opt-in pagination via `?page=&pageSize=` while keeping the default unpaginated, (c) a distinct `/positions/open/summary` endpoint that returns ticker + qty + marketValue only.
