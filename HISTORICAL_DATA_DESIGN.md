# Historical Data — Technical Design

Status: **design approved, not yet implemented**. Multi-session task. Progress and
commit boundaries are tracked separately in `HISTORICAL_DATA_PROGRESS.md`.

This document is the single source of truth for the design. If an implementation
detail must change, update this file in the same commit as the code.

> **Resuming after a context compact / fresh session:** read this whole file,
> then `HISTORICAL_DATA_PROGRESS.md` ("Current Status" + "How to resume"). All
> design questions are resolved — no further discussion is needed before coding.
> Begin at the first unchecked phase in the tracker. The production data-seeding
> procedure lives in `r_trading_journal_backend/HISTORICAL_DATA_SEED.md`.

---

## 1. Goal & Scope

Unblocks two `TODO.md` items:

- **Time-series storage for historical price data** — prerequisite for the equity
  curve / Historical P&L / 7-day / 30-day P&L features.
- **True calendar-YTD money-weighted return** — a real `ytdReturn` measured from
  the opening NAV on 1 Jan of the current year (distinct from the shipped
  `projectedAnnualReturn`). Also unblocks the deferred SPY-YTD comparison.

In scope: stock + crypto daily price history, historical FX, forward/reverse
splits, market-hours gating, the backfill worker, the on-demand NAV sweep, and
the `ytdReturn` metric.

Out of scope (explicitly deferred, documented as known limitations in §9):
mergers / acquisitions / ticker changes / delistings, auto-ingested dividends,
intraday history, retroactive split-adjustment of stop-loss / R-unit history.

---

## 2. Locked Decisions

These were resolved through design discussion and are **not open for re-litigation**
during implementation without an explicit design change.

1. **Split model = corporate-actions table, merged into the replay.**
   Splits are *not* a new `Transaction` type and *not* user-entered. A relational
   `corporate_actions` table (provider-fed) is the source of truth. The position
   replay merges the transaction stream with the corporate-action stream, both
   sorted by date. Consequence kept in scope: the **existing write-hook replay**
   (`position-hooks` / `pnl-calculator`) must also consume corporate actions, and
   ingesting a new corporate action must **trigger a recompute** of the
   denormalized columns of every affected open position (nothing else fires it,
   because the user took no action).

2. **Store raw, unadjusted prices.** Never store provider "adjusted close" — it is
   retroactively rewritten on every new split/dividend and bakes in a dividend-
   reinvestment assumption, both of which violate the immutability the design
   relies on. Splits are corrected on the *quantity* side via §6; dividends are
   handled by the existing user-entered `DIVIDEND` transaction (an unjournaled
   dividend correctly shows as a small NAV dip — accepted, see §9).

3. **Storage engine = TimescaleDB extension on the existing Postgres.**
   Same database, hypertables + continuous aggregates handle partitioning and
   rollups. Deploy impact: `docker-compose.yml` switches the Postgres service to
   the `timescale/timescaledb` image; the Prisma migration adds a raw-SQL
   `create_hypertable(...)` step after table creation. No production migration
   (not yet deployed).

4. **Historical FX source = Frankfurter primary, Alpha Vantage fallback.**
   Frankfurter (`api.frankfurter.app`): ECB data, free, no key, no rate limit,
   daily history back to 1999, full date-range in one call, ~30 major currencies.
   Alpha Vantage `FX_DAILY` (free key, 25 req/day): fallback for exotic pairs not
   covered by ECB. One-time backfill, so the 25/day cap is not a real constraint.

5. **Historical crypto source = CryptoCompare primary, Binance fallback.**
   CryptoCompare `histoday` (free, key optional): 2000 days/call, paginate
   backwards via `toTs`, history to ~2010 for majors, USD pairs. Binance `klines`
   `1d` (free, no key): fallback, history to listing date, USDT≈USD.

6. **Backfill horizon = down to `2000-01-01`**, or the earliest the provider has,
   whichever is later. Per-asset start = `max(2000-01-01, provider earliest)`;
   never earlier than needed.

7. **Market-hours gating + per-market schedulers.** Live price refresh skips
   non-trading hours to cut server load; backfill runs in off-hours (this is what
   makes the price/split timing gap — old §"#3" — acceptable for now). Market
   hours are **approximated from the ticker's quote currency** (currency ≠
   exchange, holidays not modelled): a *documented approximation*, see §9. Crypto
   is 24/7 (and has no splits). FX is its own scheduler.

8. **Production seeding = dump the fact tables from dev, restore into prod**
   (chosen over re-running the worker in prod). The four fact tables
   (`stock_price_history`, `crypto_price_history`, `fx_rate_history`,
   `corporate_actions`) plus `backfill_state` are user-independent and portable;
   restoring them avoids re-spending provider rate budget and time on first
   deploy. Exact, repeatable procedure (including the TimescaleDB
   pre/post-restore steps) is documented in
   `r_trading_journal_backend/HISTORICAL_DATA_SEED.md`. The worker stays
   idempotent so a re-run is always a safe fallback.

---

## 3. Data Model

### 3.1 New time-series tables (TimescaleDB hypertables)

All monetary values follow the project Decimal contract (`numeric(65,30)`,
JSON-string on the wire). Hypertables require the partitioning time column to be
part of the primary key — hence composite PKs below.

**`stock_price_history`**
| column | type | note |
|---|---|---|
| `ticker` | text | symbol incl. exchange suffix, e.g. `AAPL`, `2828.HK` |
| `date` | date | trading day |
| `close` | numeric(65,30) | **raw** close, in `currency` |
| `currency` | text | quote currency of the instrument (immutable fact) |
PK `(ticker, date)`. Hypertable on `date`.

**`crypto_price_history`**
| column | type | note |
|---|---|---|
| `cryptoAssetId` | text | internal FK to `CryptoAsset` |
| `date` | date | |
| `priceUsd` | numeric(65,30) | consolidated USD price |
PK `(cryptoAssetId, date)`. Hypertable on `date`.

**`fx_rate_history`** — stored **USD-pivoted**.
| column | type | note |
|---|---|---|
| `quote` | text | currency code; row means `1 USD = rate quote` |
| `date` | date | |
| `rate` | numeric(65,30) | |
PK `(quote, date)`. Hypertable on `date`. `USD→USD` is implicitly `1`.
Any cross rate `base→quote = (USD→quote) / (USD→base)`. Pivoting through USD
keeps storage O(currencies) instead of O(currencies²); tiny rounding vs. a direct
ECB cross is accepted (§9).

### 3.2 New relational table

**`corporate_actions`** (ordinary table, low volume — *not* a hypertable)
| column | type | note |
|---|---|---|
| `id` | uuid | |
| `ticker` | text | |
| `exDate` | date | adjustment applies from this date forward |
| `type` | enum | `SPLIT` (forward and reverse; reverse = ratio < 1) |
| `ratio` | numeric(65,30) | `numerator / denominator` from provider |
| `source` | text | e.g. `yahoo` |
Unique `(ticker, exDate, type)` for idempotent ingestion.

### 3.3 Backfill bookkeeping

**`backfill_state`**
| column | type | note |
|---|---|---|
| `assetClass` | enum | `STOCK` \| `CRYPTO` \| `FX` |
| `key` | text | ticker / cryptoAssetId / quote-currency |
| `earliestFilled` | date | nullable |
| `latestFilled` | date | nullable |
| `status` | enum | `PENDING` \| `IN_PROGRESS` \| `DONE` \| `EXHAUSTED` |
| `lastError` | text | nullable |
PK `(assetClass, key)`. Lets the worker resume after restart and dedupe unique
keys across all users.

### 3.4 Existing tables — changes

- `FxRate` (latest-only): **unchanged**. Live path keeps using it; history is the
  new `fx_rate_history`. Do not merge the two.
- `CryptoProviderMapping`: **no schema change**. Add rows with
  `provider = "cryptocompare"` / `"binance"` using the existing per-provider-row
  pattern (mirrors how `coingecko` rows work today). Symbol can usually be
  derived from `CryptoAsset.symbol`; mapping rows are the override path.

---

## 4. Data Sources & Backfill

| Asset class | Primary | Fallback | Granularity | Horizon |
|---|---|---|---|---|
| Stock price + splits | Yahoo `v8/finance/chart` (`interval=1d`, `events=split`) — price **and** splits in one call | — | daily | `max(2000-01-01, listing)` |
| Crypto price | CryptoCompare `histoday` (2000/call, page via `toTs`) | Binance `klines` `1d` (USDT≈USD) | daily | `max(2000-01-01, provider earliest)` |
| FX | Frankfurter date-range (`/{from}..{to}?base=USD&symbols=...`) | Alpha Vantage `FX_DAILY` (25/day) | daily | `max(2000-01-01, 1999 ECB)` |

Backfill worker properties:

- **Durable & idempotent.** All writes are upserts keyed by the table PK. Re-running
  never duplicates. `corporate_actions` upsert on `(ticker, exDate, type)`.
- **Per-key watermark** in `backfill_state` — resume from `earliestFilled`,
  fill backwards toward the horizon; mark `EXHAUSTED` when the provider has no
  earlier data.
- **Dedupe by unique key across all users** (one ticker filled once, not once per
  position).
- **Own rate budget, yields to live refresh.** Backfill is a background queue that
  must not starve user-facing price refresh; it primarily runs during the market's
  off-hours window (see §5).
- **New unique keys are enqueued continuously** — when a user adds a position with
  a ticker/asset not yet tracked, a `backfill_state` row is created `PENDING`.
  Backfill is ongoing, not a one-time migration.

---

## 5. Scheduler Redesign

- **Market-hours gating.** Live stock price refresh runs only inside the
  approximate trading window of the ticker's quote currency. Outside the window
  the refresh tick is skipped (load reduction). Approximation: currency → a
  coarse daily open/close window; **holidays are not modelled**, currency is a
  proxy for exchange (§9).
- **Per-market schedulers.** Distinct schedulers per market group so e.g. US and
  HK windows are independent. Crypto: unchanged 24/7 refresh (no gating, no
  splits). **FX: its own scheduler** (forex weekends ≈ flat; fine to skip).
- **Backfill placement.** Stock/FX backfill is preferentially scheduled in the
  off-hours window of the relevant market, where there is no live-refresh
  contention. This is the mitigation that makes the price/split timing gap
  acceptable for launch; a tighter same-tick split read is a future improvement,
  not required now.

`MARKET_DATA.md` must be updated to describe the new scheduler topology, the
market-hours approximation, and the backfill worker when this lands.

---

## 6. Replay & Portfolio Computation

### 6.1 Split math (in `pnl-calculator`)

When the merged event stream reaches a `SPLIT` at `exDate` with `ratio = r`:

- `runningQuantity *= r`
- `runningAverageEntryPrice /= r` (total cost basis unchanged)
- `realisedPnl` **unchanged**
- User-entered transaction prices are **never rewritten** — they are historical
  truth. Only the *derived running* quantity / average cost are split-adjusted,
  from `exDate` forward.

Reverse split is the same formula with `r < 1` (e.g. 1-for-2 → `r = 0.5`,
quantity halves, average cost doubles).

**Same-day ordering.** In the merged stream a `SPLIT` is ordered **before**
same-day transactions. A trade the user records *on or after* the ex-date is
at the post-split price/quantity (that is what their broker executed and what
they typed in), so the split must be applied to prior holdings first; the
same-day transaction is then folded against the already-split running state.
Concretely: BUY 10@100, then on the ex-date a 2-for-1 split **and** SELL
5@120 → after the split the running position is 20@50; the SELL of 5
post-split shares realises `5×120 − 5×50 = 350` and leaves 15 shares. This is
intentional and correct — the user's "5 @ 120" means 5 *post-split* shares.

This is **not a tie-break assumption**. A split has no intraday time and
none is stored (`corporate_actions.exDate` is date-only) because a split is
not an intraday event — the exchange applies it as a pre-market adjustment
effective at the open of the ex-date, so *every* trade during the ex-date
session is already post-split. Transactions do carry a user-entered time,
but it is irrelevant here: there is no "split time" to compare against, and
the split definitionally precedes the whole session. The only case this
cannot resolve is a user **mis-dating** a genuinely pre-split trade onto the
ex-date in old-share terms — a data-entry error, out of scope, and not
something a timestamp would fix.

### 6.2 Write-hook replay

`position-hooks` recompute of `currentQuantity` / `averageEntryPrice` /
`realisedPnl` must replay the **merge of transactions + corporate actions** for
the position's ticker, not transactions alone. Ingesting a new `corporate_actions`
row triggers a recompute of every open position holding that ticker (the
recompute path already exists for transactions; this adds a second trigger).

**Decoupling (layering).** `historical-data` is a pure, immutable fact store
and must **not** depend on `portfolio`. The second trigger is therefore wired
as a domain event: `StockBackfiller` emits `historical.split.ingested
{ ticker }` (contract in `historical-data/events.ts`); a
`SplitIngestionListener` in `portfolio` (`@OnEvent`) does the position lookup
+ per-position recompute. Dependency points the correct way — `portfolio`
imports the event contract from `historical-data`, never the reverse.
Per-position recompute is best-effort (one failure logged, others proceed;
the next transaction-write recompute or idempotent backfill tick self-heals).

### 6.3 Historical NAV sweep service (`portfolio/`)

A new service does **one chronological pass** (not a per-day replay):

1. Load the user's transactions, cashflows, FX conversions, and the relevant
   `corporate_actions`, all sorted by date.
2. Sweep day by day, folding running per-position quantity (split-aware) and
   per-currency cash.
3. At each day boundary value holdings using `stock_price_history` /
   `crypto_price_history` for that date, convert to base currency via
   `fx_rate_history` (USD pivot), add cash → that day's `{ date, nav, pnl }`.

Complexity O(events + days × positions); cold path. Cache + invalidation rules
are specified in §6.5.

### 6.4 True calendar-YTD

`GET /portfolio/nav` gains `ytdReturn`: seed the XIRR flow series with
**NAV @ 1 Jan (opening, as first inflow)** + intra-year cashflows + **NAV @ now
(terminal)**, then reuse the existing `calculateXirr`. Same `"0"` / `"-100"`
fallbacks as `xirr`. The `projectedAnnualReturn` card label limitation noted in
`TODO.md` should be resolved when this ships (replace the card or soften the
label).

### 6.5 Cache & invalidation semantics

**Structure.** The sweep result is stored in Redis as **one per-day-keyed
structure** per user — `date → { nav, pnl }` covering the default 365-day window
— **not** one entry per period option. The frontend's 7d / 30d / 90d / 365d
options are all **slices of this single computation**: switching period never
recomputes. A custom period *longer* than the cached window (e.g. "since
inception" on an account older than a year) is a cache miss that triggers a
longer — but still **single-pass** (§5/§6.3) — sweep, then replaces the cached
structure with the wider window.

**Cache key** = `userId` + **mutation version** + **fact version**. Both version
components must match for a hit.

- **Mutation version** bumps on any change to the user's own
  transactions / cashflows / FX conversions / corporate-action-affected
  positions.
- **Fact version** bumps when historical facts for the user's tickers change —
  i.e. as the backfill worker fills earlier days, or a split is ingested late.
  This is required because **past NAV legitimately changes** while backfill is in
  progress: a day previously valued with missing price/FX becomes correct once
  the fact arrives. Without this, the dashboard would show stale wrong history
  during the backfill window. (Acceptable simpler alternative if a precise
  per-ticker fact version is too costly initially: a **short TTL** on the cache
  so freshly backfilled days surface within minutes — see §9.8. Pick one in
  Phase 5; the precise fact version is preferred.)

**Invalidation strategy = invalidate + lazy single recompute. No incremental
splice.** Any qualifying mutation simply bumps the version; the next dashboard
fetch does **one** fresh single-pass sweep. We deliberately do **not** implement
"only recompute days from the changed date forward":

- The sweep is **path-dependent** — NAV at date *D* requires folding *all* events
  before *D* (running quantity, average cost, cash, splits) to know the state at
  *D*. So a partial recompute still has to replay the whole prior history; the
  only thing saved is the cheap per-day valuation for untouched days.
- A partial-splice cache would have to correctly handle backdated inserts, date
  edits (`min(old, new)`), deletes, and split ex-dates — bug-prone for marginal
  gain on an on-demand, O(events) cold path at target scale.
- The mathematically-true principle ("history before the earliest affected event
  date does not change") is **preserved automatically** by a full single-pass
  recompute — it produces identical past points. The trigger, if we ever profile
  this as hot and revisit, is the **earliest affected event date** =
  `min` over (backdated/edited/deleted txn dates, ingested split ex-dates), not
  "the new transaction's date". Recorded here so the generalization is not lost;
  incremental recompute remains a **deferred optimization**, not Phase-5 scope.

---

## 7. API Surface

- `GET /portfolio/nav` — **add** `ytdReturn` (percent string, same contract as
  `xirr` / `projectedAnnualReturn`).
- `GET /portfolio/nav/history?from=&to=` — **new**. Returns
  `{ data: [{ date, nav, pnl }] }`, all Decimal-as-string. Drives the equity
  curve. Pagination not required (daily points, bounded range).
- No breaking changes to existing endpoints.

---

## 8. Frontend

- Equity-curve chart on the dashboard fed by `GET /portfolio/nav/history`
  (`.toNumber()` only at the Recharts boundary, per the Decimal contract).
- YTD card: surface real `ytdReturn`; fix / re-label the
  `projectedAnnualReturn` card per the `TODO.md` note.
- Parse-on-ingress for the new numeric fields via `src/utils/parsers.ts`.
- All new strings in `en` **and** `zh-TW`. Responsive / mobile layout included.

---

## 9. Known Limitations / Accepted Approximations

Document each of these in `CLAUDE.md` / `MARKET_DATA.md` when the relevant code
lands (project rule: document the "good-enough at target scale" choice):

1. **Market hours approximated from quote currency**; holidays not modelled,
   currency is a proxy for exchange. Effect: a few wasted/skipped refresh ticks
   around holidays. Acceptable at target scale.
2. **Price/split timing gap.** If a split's price effect reaches the live feed
   before its corporate action is ingested, a position can briefly show a phantom
   gap. Mitigated by running backfill in off-hours; full prevention (same-tick
   split read / forward ex-dates) deferred.
3. **Unjournaled dividends** show as a small uncompensated NAV dip — correct for a
   manual journal; auto-dividend ingestion deferred.
4. **M&A / ticker change / delisting** not automated — user models them as manual
   SELL/BUY for now.
5. **FX pivoted through USD** — cross rates derived as
   `(USD→quote)/(USD→base)`; negligible rounding vs. a direct ECB cross.
6. **Stop-loss / R-unit history not split-adjusted.** Only quantity and average
   cost are corrected by a split; historical stop-loss-derived R figures before a
   split are not retroactively rescaled.
7. **Provider history depth varies.** Where a provider has no data back to
   2000-01-01, history starts at the provider's earliest (or first-tracked date
   for obscure crypto). The asset's `backfill_state` is marked `EXHAUSTED`.
8. **Past NAV is eventually-consistent during the backfill window.** Because
   backfill fills history backwards over time, early days of the equity curve may
   be incomplete until the worker reaches them; the fact-version (or TTL, §6.5)
   makes them self-correct. Acceptable: the recent window users care about most
   fills first.
9. **Provider value ingestion honours the decimal contract (no float
   binding).** All historical prices/rates/split ratios are carried as plain
   decimal **strings** from the provider layer into the `numeric(65,30)`
   columns — never bound as IEEE-754 numbers. String-emitting providers
   (Alpha Vantage close, Binance klines) pass their value through *verbatim*
   (no `Number()`), preserving full precision. Number-emitting providers
   (Frankfurter, Yahoo, CryptoCompare) are normalised once via
   `Prisma.Decimal(...).toFixed()` to a non-exponent string; the JSON double
   is that provider's *own* fidelity ceiling (we cannot recover precision the
   provider never sent — a provider limitation, not a contract violation on
   our side). Split ratios use exact `Decimal(numerator).div(denominator)`.
   Consistent across FX / stock / crypto.

---

## 10. Documentation Updates Required on Completion

Same-commit-as-code, per the `CLAUDE.md` reminder:

- `CLAUDE.md` — new module(s), new env vars (provider keys: Alpha Vantage,
  optional CryptoCompare), the TimescaleDB tech-stack note, the new entities, the
  accepted approximations.
- `MARKET_DATA.md` — scheduler topology, market-hours approximation, backfill
  worker, the new providers and their TTL/horizon behaviour.
- `DEPLOY.md` — the `timescale/timescaledb` image swap, the hypertable
  migration step, and a pointer to
  `r_trading_journal_backend/HISTORICAL_DATA_SEED.md` for first-deploy fact-table
  seeding.
- `TODO.md` — remove the two completed items (and the deferred SPY-YTD sub-note
  if it ships).
