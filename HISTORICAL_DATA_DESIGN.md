# Historical Data — Technical Design

Status: **built and in production.** Open follow-ups live in `TODO.md`.

This document is the single source of truth for the design. If an implementation
detail must change, update this file in the same commit as the code. The
production data-seeding procedure lives in
`r_trading_journal_backend/HISTORICAL_DATA_SEED.md`.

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
   `stock_split_history` table (provider-fed) is the source of truth. The position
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
   (not yet deployed). Rejected: a separate time-series database (InfluxDB /
   QuestDB / ClickHouse) — more to operate, and two stores can disagree after a
   partial write; plain Postgres partitioning — manual, and no continuous
   aggregates.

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
   `stock_split_history`) plus `backfill_state` are user-independent and portable;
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
| `isProvisional` | boolean | default `false`. `true` = our own post-session live quote standing in for a settled bar the provider has not published (ADR-76) |
PK `(ticker, date)`. Hypertable on `date`.

`isProvisional` is the one column here that is NOT an immutable fact — it marks
a row that exists to be replaced. Three rules keep it meaningful: the backfill's
`ON CONFLICT … DO UPDATE` clears it when the settled close lands; the
live-price heal filters provisional rows out (otherwise it reads our own live
price back out of history and launders it into the cache as a settled close);
and `HistoricalPriceCache` denies such a close the 30-day "immutable fact" Redis
TTL, since nothing invalidates that namespace when the correction arrives. The
backfill also drops bars for sessions that have not closed yet, so writing
`false` there is honest — Yahoo's 1d series carries an in-progress candle, and
the 00:02 UTC tick runs two minutes into Tokyo's session.

The writer is `ProvisionalCloseService` (§5): a 15-minute sweep that, once a
venue's session plus grace has ended, files that venue's cached live price under
the day the PROVIDER says it was printed (`providerAsOf` →
`liveTradingDayUtc`), `ON CONFLICT DO NOTHING`. Dating by print time rather than
fetch time is what makes it safe: a price can never land on a later session than
the one it was printed in, so a frozen provider, a pre-open fetch, a market
holiday and the Tokyo/Korea padding-wrap all resolve to a day whose row already
exists and therefore write nothing.

**`crypto_price_history`**
| column | type | note |
|---|---|---|
| `cryptoAssetId` | text | internal FK to `CryptoAsset` |
| `date` | date | |
| `priceUsd` | numeric(65,30) | consolidated USD price |
PK `(cryptoAssetId, date)`. Hypertable on `date`.

Holds **finished UTC days only**. CryptoCompare and Binance both return the
current day's candle while it is still trading; `CryptoBackfiller` drops it.
Saving it used to push `latestFilled` to today, so the next 00:02 tick saw the
key as up to date and skipped it, leaving yesterday's row at a 00:02 price (in
effect the day before's close) on about every other day. No provisional
marker exists on this table because nothing writes an unfinished value to it
any more (rows written before 2026-09-13 are rewritten by the key's next claim;
a key never claimed again keeps its last one — ADR-76).

**`fx_rate_history`** — stored **USD-pivoted**. Backfill coverage is
**preemptive** across `SUPPORTED_CURRENCIES \ {USD}` (decision 2026-05-22):
`FxBackfiller.discoverKeys` returns the full supported set every tick,
regardless of which currencies are currently held by any portfolio. Trade-
off vs the earlier demand-driven approach: ~200 KB of compressed storage
per fresh deploy, eliminates the "first cashflow in a never-used currency
waits 6 h before the dashboard un-gaps" hole entirely, and removes the
need for cashflow / FX-conversion create-path prime hooks.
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

**`stock_split_history`** (ordinary table, low volume — *not* a hypertable;
originally `corporate_actions` with a `type`/enum/`id`, renamed + de-generalised
once dividends got their own table — ADR-47)
| column | type | note |
|---|---|---|
| `ticker` | text | |
| `exDate` | date | the split applies from this date forward |
| `ratio` | numeric(65,30) | `numerator / denominator` from provider (forward > 1, reverse < 1) |
| `source` | text | e.g. `yahoo` |
Composite PK `(ticker, exDate)` — one split per ticker per ex-date, idempotent
ingestion. (Benchmark cash dividends live in a sibling `dividend_history` table,
same shape with an `amount`/`currency` instead of `ratio` — ADR-47.)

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
  never duplicates. `stock_split_history` upsert on `(ticker, exDate)`.
- **Per-key watermark** in `backfill_state` — resume from `earliestFilled`,
  fill backwards toward the horizon; mark `EXHAUSTED` when the provider has no
  earlier data.
- **Forward daily-append** (`claimBatch` in `backfill.service.ts`) — a key that has already
  settled (`DONE` / `EXHAUSTED`) is re-claimed once its `latestFilled` falls
  behind the market's last session day, so the most-recent close keeps landing
  instead of freezing at the first full backfill. Two properties are
  load-bearing (2026-09-09 amendment): the re-claim happens on **every eligible
  tick, not once per UTC day** — one attempt per day lands ~4h after the US
  close, inside the window where the provider has not yet republished the
  just-closed session's bar, and spending the day's only attempt there cost a
  full 24h — and the "behind" bound is **the most recent weekday** for STOCK/FX
  (crypto keeps yesterday, it trades 24/7), so a weekend does not make every
  equity key look permanently behind. `backfillKey`
  already fetches `[latestFilled − overlap … today]`, so this is a claim-query
  change only. (`EXHAUSTED` denotes backward completeness only — it no longer
  means "never re-touch".)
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
  approximate trading window of the ticker's exchange (the canonical symbol's
  suffix; quote currency only as the legacy fallback — an earlier design used
  original currency-as-proxy design). Outside the window the refresh tick is
  skipped (load reduction). Approximation: exchange → a coarse daily open/close
  window; **holidays are not modelled** (§9).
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
none is stored (`stock_split_history.exDate` is date-only) because a split is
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
the position's ticker, not transactions alone. Ingesting a new `stock_split_history`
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
   `stock_split_history`, all sorted by date.
2. Sweep day by day, folding running per-position quantity (split-aware) and
   per-currency cash.
3. At each day boundary value holdings using `stock_price_history` /
   `crypto_price_history` for that date, convert to base currency via
   `fx_rate_history` (USD pivot), add cash → that day's `{ date, nav, pnl }`.

**CUSTOM positions (ADR-51)** never touch the fact tables or the backfill
worker: their per-day price is a synthetic piecewise-linear series through the
position's own BUY/SELL prices + the user's manual price anchor, built at
sweep time (`calculators/custom-price.ts`, routed by position-id `priceKey` via
`withCustomPrices` in `nav-history.service.ts`). No backfill key, no splits, no
provider — the same missing-data gap policy below still applies before the
position's first anchor.

Complexity O(events + days × positions); cold path. Cache + invalidation rules
are specified in §6.5.

**Missing-data policy (no fabricated values).** A day whose NAV/pnl cannot be
fully computed — a *held* position with no price on/before that day, a
required FX rate missing, or a past external contribution not convertible at
its own date — is **omitted from the series (a gap), never reported as 0**. A
fabricated `0` on a financial curve is incorrect information and must never be
shown. Other days/positions still render; the gap self-corrects once the
backfill fact arrives (since ADR-38: the ingestion event evicts NAV snapshots
from the earliest affected day → the next read recomputes the tail, §9.8). A
genuinely empty day (no holdings, no cash) is a real `0` and is emitted. This
differs from the live `/portfolio/nav` metric (which 503s) by *gapping the
day* rather than failing the whole request, so one lagging newly-added ticker
does not blank the entire equity curve.

`pnl` is the **cumulative** curve: `NAV(D) − Σ(DEPOSIT − WITHDRAWAL)` to date,
each external flow converted at its own date. DEPOSIT/WITHDRAWAL are external
capital (excluded from P&L); PROFIT/COST are realised P&L (a distinct cashflow
type *because* they belong in P&L) and so flow into `pnl` via NAV. A per-day
**delta** P&L is a separate future metric (TODO.md), not this field.

### 6.4 True calendar-YTD

`GET /portfolio/nav` gains **`ytdReturn`** — a money-weighted, **non-annualised**
calendar-YTD return — and **`ytdPnl`** — the matching YTD P&L value in base
currency. The non-annualisation is deliberate: `xirr` / `projectedAnnualReturn`
already exist for the annualised XIRR figures; this metric reports the *actual*
fraction earned this year (e.g. a 5-month account up ~7.6% reads 7.6%, not the
annualised ~19% an XIRR would project). Same intent the user described as
"fair performance considering the timing of deposits/withdrawals — equal to a
YTD% without any deposit and withdrawal."

#### Windowed-return baseline invariant (general rule)

**A return measured *over* a window must baseline against the close of the day
*immediately before* the window opens — never a day inside the window.** A
`getNavOnDate(D)` sweep folds *every* event with day ≤ D (`nav-sweep.ts` day
loop), so the window's own first day already contains that day's cashflows;
using it as the opening baseline double-counts any flow landing on that day
(e.g. a New-Year's-Day deposit) and corrupts the return. This is a general
invariant for **every** period/windowed return — a 14-day return baselines on
the close of day −15, a 30-day return on day −31, etc. YTD is the special case
where the window is the calendar year, so the opening baseline is the **prior
calendar year's 31 Dec close**. Any future windowed-return surface (the Phase-6
equity-curve period selector, a delta-P&L metric, a benchmark comparison) must
honour this same `from − 1 day` baseline rule.

**There is no "include FX" setting.** P&L is NAV-identity (NAV minus external
contributions at their own-date FX), so FX revaluation is always included. A
market-rate FX conversion changes NAV only by its transaction cost. If FX
attribution is wanted later, add an extra breakdown ("of +$X: +$Y investments /
+$Z currency"), never a toggle that changes the headline number. A true
local-currency return needs a per-currency cost-basis ledger on `Balance` and
breaks the clean NAV-identity; it is deferred and needs its own design first.

**Implemented (Phase 6 sub-commits 1–3):**

- **Opening NAV** = `NavHistoryService.getNavOnDate(portfolioId,
  '<year−1>-12-31')` — a single-day sweep at the **prior year's 31 Dec close**
  (pure pre-year capital; zero current-year events), served — since the
  ADR-38 cutover — through the persistent `nav_snapshot` store (a single
  indexed row lookup once the frontier covers the day). `null` (a §6.3
  gap — a held position lacked price/FX at prior year-end) ⇒ both YTD figures
  surface "0" (never fabricate).
- **YTD external flows are valued at each flow's own-date FX** via
  `NavHistoryService.externalFlowsInBaseAtDateFx` → `convertToBaseUsdPivot`
  (exported from `nav-sweep`, the same USD-pivot resolver the daily sweep
  uses). This is mandatory for consistency with the date-FX opening NAV — an
  earlier draft used today's FX on these flows, which wrongly stripped real
  FX P&L on deposited capital out of `ytdPnl`. If any required historical FX
  rate is missing, both YTD figures fall back to "0" (the sweep itself goes
  one step further and *gaps* the day; here a request-time fallback is
  sufficient and self-heals when the backfill arrives).
- **`ytdPnl` = live NAV − opening NAV − net YTD flows (date-FX).** A
  *period* P&L cannot be summed component-wise (realised P&L is stored
  lifetime-per-position; unrealised needs a year-start price baseline), so
  this NAV-delta form is the only complete definition. The `− net YTD flows`
  term is precisely what removes deposits/withdrawals (they are never P&L).
- **`ytdReturn` = de-annualised XIRR (Method A), NON-annualised.** XIRR
  series: opening NAV at 1 Jan (capital-in, negative), each YTD flow at its
  own date in XIRR convention (DEPOSIT negative, WITHDRAWAL positive,
  date-FX values), live terminal NAV at now (positive). Solve standard
  XIRR (`calculateXirr`) → annualised rate `r` → return
  `(1 + r)^(daysPassed / 365) − 1` × 100. XIRR's exponential discounting is
  what makes the figure money-weighted *and* non-late-flow-dilutive: a flow
  near the terminal date contributes essentially nothing to the implied
  rate. Collapses to (NAV_now − NAV_open) / NAV_open when there are no
  flows. Fallbacks (never fabricated): solver-null (no sign change in the
  series) → "0"; nav ≤ 0 with all-negative-flow series → −100; solver
  returns `r ≤ −1` (so `1 + r ≤ 0` would make `pow` NaN) → −100.
- **`pnlSinceInceptionReturn` also uses de-annualised XIRR, lifetime-scoped.**
  Same `deannualise` helper in `portfolio.service.ts` and the same
  `externalFlowsInBaseAtDateFx` method on `NavHistoryService` — just a
  different period: series = every lifetime DEPOSIT/WITHDRAWAL in XIRR
  convention + live terminal NAV; `daysPassed = earliest external flow →
  now`. A late large deposit naturally fails to inflate the rate (its
  discount factor at the terminal date is ≈ 1). Same fallbacks as
  `ytdReturn`. Standard annualised XIRR remains available as the API-only
  `xirr` for callers wanting an annualised rate.
- Because the opening snapshot is the prior year-end, **every** current-year
  external flow is a clean intra-year contribution taken with `date ≥ 1 Jan` —
  no off-by-one, no special-casing; the baseline invariant above makes the
  double-count structurally impossible rather than patching it after the fact.
- **Latency trade-off (rewritten by ADR-38, 2026-06-10):** steady-state
  `/portfolio/nav` reads the opening NAV as one indexed `nav_snapshot` row
  plus, when any YTD flow is in a non-base currency, one bounded
  `fx_rate_history` query. The old "any write ⇒ next read pays a full cold
  inception sweep" cost is gone: a write evicts only the date tail it
  affects, so the next read recomputes only that tail. (The dedicated
  NAV-snapshot table this bullet once deferred now exists — ADR-38.)
- **Why we did NOT pick alternative metric forms:**
  - Annualised XIRR (the original sub-commit 1 form): inflates a few-months
    return to a full-year rate (~7.6% over 5 months → ~19%). The user's
    intent was the *actual* this-year fraction, not a projection — exactly
    what Excel/Sheets XIRR is *not*. Annualised XIRR remains correct as
    `xirr` (lifetime) and `projectedAnnualReturn` (terminal at year-end).
  - Simple `P&L ÷ (capital incl. deposits/withdrawals)`: meaningless when
    contributions land mid-year — that's exactly why we money-weight via
    XIRR's date-aware discounting instead.
  - Modified Dietz (the linear-time-weighting alternative, considered as
    Method B): also satisfies the user's constraints and was implemented
    transiently, but the user preferred Method A (de-annualised XIRR)
    because it is the *exact* IRR over the period rather than a linear
    approximation — captures intra-period compounding correctly. Numerical
    differences are within a few bp for "normal" portfolios; A and B can
    diverge meaningfully with very large mid-period contributions plus
    large gains/losses.

### 6.5 Cache & invalidation semantics

> **SUPERSEDED by ADR-38 (2026-06-10) — the persistent NAV snapshot store.**
> Everything below describes the Redis version-keyed cache that shipped with
> Phase 5 and was REMOVED in the ADR-38 cutover; it is kept as design
> history. What replaced it: a `nav_snapshot` hypertable (one row per
> known-valued day per `(portfolioId, baseCurrency)`; gap days have NO row)
> + a `nav_snapshot_meta.computedThrough` contiguous frontier; reads serve
> present rows and recompute only the missing suffix under a per-portfolio
> advisory lock; invalidation is a date-scoped eviction (`DELETE rows ≥
> earliest affected day` + watermark lower) wired into every mutation's
> `$transaction` and into backfill ingestion events (close/split/FX/crypto
> now carry their earliest affected day). The final paragraph's deferred
> "incremental recompute, trigger = earliest affected event date" is exactly
> what ADR-38 implements — including reversing this section's
> "zero write-path edits" property (eviction IS a write-path edit now).
> Mechanics, accepted residuals, and the cost model live in ADR-38.

**Structure.** The sweep result is stored in Redis as **one per-day-keyed
structure** per user — `date → { nav, pnl }` covering the default 365-day window
— **not** one entry per period option. The frontend's 7d / 30d / 90d / 365d
options are all **slices of this single computation**: switching period never
recomputes. A custom period *longer* than the cached window (e.g. "since
inception" on an account older than a year) is a cache miss that triggers a
longer — but still **single-pass** (§5/§6.3) — sweep, then replaces the cached
structure with the wider window.

**Cache key** = `portfolioId` + window (`from`/`to`) + **mutation version** +
**fact version**. All components must match for a hit; the version values are
*embedded in the key* (not compared on read), so any change makes the next
fetch an automatic miss with no explicit invalidate or delete. A modest TTL
(6 h) only bounds memory for abandoned keys — correctness is the versions.
(`portfolioId` is the resolved default portfolio; equivalent to `userId` at the
current single-portfolio scope and forward-compatible with multi-portfolio.)

**Decision (locked in Phase 5): full precise versioning**, both components
DB-derived so there are **zero write-path edits**:

- **Mutation version** = `max(updatedAt)` + row `count` over the portfolio's
  `Transaction` / `Cashflow` / `FXConversion` / `Position`. An `updatedAt`
  `@updatedAt` column was added to those four models (migration
  `20260518…_add_updatedat_for_navhistory_versioning`) so every create, edit,
  **and soft-delete** (a Prisma update that sets `deletedAt`) bumps it
  automatically. No `deletedAt` filter on the aggregate — a delete *should*
  shift the version.
- **Fact version** = `max(updatedAt)` + `count` over the `backfill_state` rows
  whose `key` is one of the portfolio's price/FX keys, plus the
  `stock_split_history` `count` for the portfolio's stock tickers. So a
  backfilled-earlier day (the worker updates `backfill_state.updatedAt`) or a
  late-ingested split (a new `stock_split_history` row) correctly changes past
  NAV. Required because **past NAV legitimately changes** during the backfill
  window (§9.8): a day once valued with missing price/FX becomes correct once
  the fact arrives. The short-TTL alternative (§9.8) was considered and
  rejected for this phase in favour of the precise version.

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

### 6.6 Fresh-symbol priming & pending UX (Phase 6)

Problem: a position introducing a not-yet-tracked ticker/asset has **no
history** until the backfill worker reaches it. The §6.3 missing-data policy
correctly *gaps* those days, but the dashboard then receives an empty series
and cannot distinguish "backfill pending" from "no activity" — a blank,
alarming curve. Blocking position-create on a synchronous provider fetch is
**rejected**: it couples a core mutation to flaky third parties (provider
outage ⇒ cannot add a position) and fights the durable async queue.

**Decision (locked; Phase 6 scope, not Phase 5).** Three parts:

1. **Prioritized async backfill on a new key.** Creating a position with an
   untracked ticker/asset enqueues its `backfill_state` and triggers an
   *immediate, queue-jumping* fill of just the displayed window (recent
   ~365 d prices + FX + splits); the deep fill (→ 2000) proceeds normally
   behind it. A new key must **bypass the STOCK off-hours gate** (§5) —
   otherwise a ticker added during US market hours stays blank for hours.
   Needs a small priority concept on the queue.

   **FX scope narrowed (decision 2026-05-22 / sub-commit 5b'):** FX backfill
   is **preemptive** over `SUPPORTED_CURRENCIES \ {USD}` (see §3 `fx_rate_
   history`), so per-create FX priming is **not needed** for cashflows /
   FX-conversions / non-USD positions — every supported currency is already
   covered by the regular tick from first deploy. Only STOCK tickers and
   crypto-ids are genuinely new-symbol-introducing entities that need the
   per-create prime path.
2. **`pending` indicator on the endpoint.** `GET /portfolio/nav/history`
   returns `{ data, pending: [{ key, since }] }` so the frontend can show
   "building price history for X…" instead of a blank/zero curve. Honest (no
   fabricated numbers — still gaps, never 0), self-explaining, resilient.
3. **Best-effort synchronous warm-up (optimization only).** On create, a
   short, tightly-timeboxed synchronous fetch attempt that **never fails the
   request**: if the provider is healthy the curve shows immediately; if
   slow/down it silently falls back to (1)+(2). Must not extend the create
   latency budget beyond the timeout and must not surface provider errors on
   the write path.

   **Implemented (sub-commit 5c).** `BackfillService.primeKey` accepts
   `{ syncTimeoutMs }`; when provided, it awaits the existing
   `dispatchPrime` fire-and-forget promise via `Promise.race` against a
   `setTimeout` for the given budget (default `PRIME_SYNC_TIMEOUT_MS =
   3000` ms in `backfill.service.ts`). Wins (dispatch resolves first) →
   `warmedSync: true`, curve is populated before the caller returns.
   Losses (timeout fires first) → `warmedSync: false`, dispatch keeps
   running in the background — covered by the existing `dispatchPrime`
   try/catch that already guarantees no unhandled rejection escapes.
   `PositionsService.create` passes the option for STOCK and CRYPTO
   primes (FX needs no prime — see part 1 above). The race adds **at
   most `syncTimeoutMs`** to the create latency budget, never more.

Invariant preserved: the write path never hard-depends on a provider; the
missing-data policy (§6.3) is unchanged (gap, never 0).

---

## 7. API Surface

- `GET /portfolio/nav` — **add** `ytdReturn` (percent string, same contract as
  `xirr` / `projectedAnnualReturn`).
- `GET /portfolio/nav/history?from=&to=` — **new** (Phase 5). Returns
  `{ data: [{ date, nav, pnl }] }`, all Decimal-as-string; unknown days are
  omitted (gap, §6.3), never 0. Drives the equity curve. Pagination not
  required (daily points, bounded range). **Phase 6** adds a sibling
  `pending: [{ key, since }]` field (§6.6) — additive, non-breaking.
- No breaking changes to existing endpoints.

---

## 8. Frontend

- **Equity-curve chart: descoped (decision 2026-05-19).** The original
  dashboard line chart fed by `GET /portfolio/nav/history` was a fake-data
  stub; the owner is redesigning the real chart separately, so the stub +
  task were removed and the chart is **out of this design's scope**. The
  `GET /portfolio/nav/history` endpoint (Phase 5) still stands and is the
  intended data source whenever the real chart lands. Do not re-add a stub.
- **Dashboard KPI cards (shipped Phase 6 sub-commit 2).** Four cards, all
  pure presentation of server-computed `GET /portfolio/nav` fields (no
  client aggregation), left→right: **NAV** (`nav`); **P&L since inception**
  (`totalPnl` value — NAV-identity: `NAV − Σ lifetime DEPOSIT/WITHDRAWAL at
  each flow's own-date FX`, same shape as `ytdPnl` over the lifetime window
  — + money-weighted, non-annualised `pnlSinceInceptionReturn` = lifetime
  de-annualised XIRR per §6.4 Method A); **YTD**
  (`ytdPnl` = ΔNAV − net YTD flows at date-FX, + money-weighted non-annualised
  de-annualised-XIRR `ytdReturn`); **Exposure**
  (`exposurePercent` headline + `marketExposure`/`cashBalance`). The
  `projectedAnnualReturn` card was removed (retires the `TODO.md`
  label-limitation note). A simple YTD `P&L ÷ capital` ratio was explicitly
  rejected (meaningless with mid-year contributions; the money-weighted
  `ytdReturn` is the "fair performance considering timing" figure) — no
  `ytdSimpleReturn` field exists. Unknown/gap inputs surface "0" from the
  server, never a fabricated client value.
- Parse-on-ingress for the new numeric fields via `src/utils/api/parsers.ts`.
- All new strings in `en` **and** `zh-TW`. Responsive / mobile layout included.

---

## 9. Known Limitations / Accepted Approximations

Document each of these in `MARKET_DATA.md` or a code comment when the relevant code
lands (project rule: document the "good-enough at target scale" choice):

1. **Market hours approximated from the listing's exchange** (the canonical
   symbol's suffix; originally from quote currency — superseded,
   currency does not identify the venue); holidays not modelled. Effect: a few
   wasted/skipped refresh ticks around holidays. Acceptable at target scale.
2. **Price/split timing gap.** If a split's price effect reaches the live feed
   before its corporate action is ingested, a position can briefly show a phantom
   gap. Mitigated by running backfill in off-hours; full prevention (same-tick
   split read / forward ex-dates) deferred.
3. **Unjournaled dividends** show as a small uncompensated NAV dip — correct for a
   manual journal; auto-dividend ingestion for **positions** remains deferred. (For
   **benchmarks** this is now un-deferred: the daily backfill ingests benchmark
   dividends into a separate `dividend_history` table and the benchmark-history
   read endpoint serves a total-return series — split-adjusted close + reinvested
   dividends — so the performance chart's benchmark lines are total return,
   matching the dividend-inclusive portfolio / tag-basket lines. See `DECISIONS.md`
   ADR-47. Positions still rely on the user's journaled `DIVIDEND` transactions.)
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
   be incomplete until the worker reaches them; date-scoped fact eviction
   (ADR-38; formerly the §6.5 fact-version) makes them self-correct. Acceptable: the recent window users care about most
   fills first.
9. **Provider value ingestion honours the decimal contract (no float
   binding).** All historical prices/rates/split ratios are carried as plain
   decimal **strings** from the provider layer into the `numeric(65,30)`
   columns — never bound as IEEE-754 numbers. String-emitting providers
   (Alpha Vantage close, Binance klines) pass their value through *verbatim*
   (no `Number()`), preserving full precision. Number-emitting providers
   (Frankfurter, Yahoo, CryptoCompare) are normalised once via
   `Decimal(...).toFixed()` to a non-exponent string; the JSON double
   is that provider's *own* fidelity ceiling (we cannot recover precision the
   provider never sent — a provider limitation, not a contract violation on
   our side). Split ratios use exact `Decimal(numerator).div(denominator)`.
   Consistent across FX / stock / crypto.

---

## 10. Documentation Updates Required on Completion

Same-commit-as-code, per the `CLAUDE.md` reminder:

- `CLAUDE.md` — the TimescaleDB tech-stack note. New env vars go to
  `.env.example`, new entities to `schema.prisma` comments, and the accepted
  approximations to `MARKET_DATA.md`.
- `MARKET_DATA.md` — scheduler topology, market-hours approximation, backfill
  worker, the new providers and their TTL/horizon behaviour.
- `DEPLOY.md` — the `timescale/timescaledb` image swap, the hypertable
  migration step, and a pointer to
  `r_trading_journal_backend/HISTORICAL_DATA_SEED.md` for first-deploy fact-table
  seeding.
- `TODO.md` — remove the two completed items (and the deferred SPY-YTD sub-note
  if it ships).
