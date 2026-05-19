# Market Data Notes

Read this file before changing market data refresh, provider routing, symbol lookup, or pricing cache behavior.

## Current Architecture

- Two independent refresh services write prices into Redis.
- `MarketDataService.getBatchPrices()` reads exclusively from Redis.
- `@nestjs/schedule` drives refresh jobs through `ScheduleModule.forRoot()` in `AppModule`.

## Stocks

- `StockRefreshService` routes providers by exchange.
- US symbols without a dot suffix, such as `AAPL`, go through `FinnhubProvider`.
- Finnhub calls use the 60 calls/min rate-limited queue.
- Non-US symbols with exchange suffixes, such as `2828.HK` or `VOD.L`, go through `YahooProvider`.
- Yahoo uses `v8/finance/chart`, requires no API key, and allows up to 5 concurrent requests.
- This routing exists because Finnhub's free plan returns 403 on non-US `/quote`.
- Symbol search still uses Finnhub because it covers global symbols on the free tier.
- Stock refresh interval: `@Interval(60_000)`.

## Crypto

- `CryptoAssetRefreshService` uses CoinGecko `/coins/markets` on startup and daily at 03:00 server time to upsert the top 1,000 assets by market cap into Postgres and cache the selectable list in Redis. Requests are spaced across pages; HTTP 429 triggers delayed retries. Assets that previously ranked remain in Postgres so the selectable list can grow beyond 1,000 over time. To re-sync without starting the HTTP server, run `npm run ranked-crypto:populate` from `r_trading_journal_backend/`.
- `/market/coins` is frontend-facing and reads the ranked selectable list from Redis first, then Postgres as a cold-cache fallback. It must not call CoinGecko on request.
- `CryptoRefreshService` uses `CoinGeckoProvider` for prices of user-held crypto positions.
- Positions store `cryptoAssetId`, an internal provider-agnostic FK to `CryptoAsset`.
- CoinGecko-specific IDs live in `CryptoProviderMapping` rows with `provider = "coingecko"`.
- Prices come from one batch call to `/simple/price` covering all mapped crypto assets.
- CoinGecko provides consolidated cross-exchange USD prices.
- `/market/coins` returns internal asset IDs plus symbol/name/rank/image for the frontend selector, sorted with the current top-ranked assets first.
- Crypto refresh interval: `@Interval(300_000)`.

## Cache TTLs

- Stock prices: 7 days, re-applied on every write (NOT a freshness gate —
  freshness is the cached `updatedAt`, governed by the refresh interval). A
  held ticker is rewritten every ~60s while its market is open, so it
  effectively never expires; the long TTL only auto-reaps orphan keys for
  tickers nobody holds anymore. Off-hours the last fetched price persists
  instead of expiring and re-fetching the same unchanged value.
- Crypto prices: 10 minutes.
- Symbol info: 30 days.
- FX rates: 15 minutes.
- CoinGecko symbol map: 1 hour (legacy helper for symbol-based price fallbacks).
- Ranked crypto asset selector list: no Redis TTL; refreshed by the daily asset job and rebuilt from Postgres if Redis is cold.

## FX Rates

- ExchangeRate-API (`open.er-api.com`) provides FX rates.
- It is free, requires no API key, and supports 161+ currencies.
- The backend proxies rates through `GET /market/fx-rates?base={currency}`.

## Market-hours gating (live refresh)

- `src/market-data/market-hours.ts` maps a position's **quote currency** to a
  coarse daily UTC trading window (currency as a proxy for exchange). Holidays
  and half-days are NOT modelled; DST is absorbed by deliberately wide windows.
- `isStockMarketOpen(currency, now)` — an **unmapped/unknown currency errs
  OPEN** (never silently stop refreshing a market we did not map). Mapped
  markets are closed on UTC weekends. Windows that cross UTC midnight (JPY,
  KRW, AUD) are handled.
- The window close carries a **2h grace** (`CLOSE_GRACE_MIN`): a market stays
  "open" until 2h past the (already DST-padded, later-of-summer/winter) close,
  so the rate-limited live refresh that is still draining the just-closed
  market does not freeze the final post-close prices. `isStockMarketOpen` uses
  a circular-clock arc test so the grace and midnight-wrapping windows
  (JPY/KRW/AUD) are handled uniformly.
- `StockRefreshService.rebuildQueue()` only enqueues tickers whose market is
  open at rebuild time; closed-market tickers are re-evaluated on the next
  rebuild (~each cycle) and resume automatically when the market opens. This
  is a load-reduction heuristic, not a trading calendar.
- **Off-hours read self-heal:** `MarketDataService.getBatchPrices()` is still
  Redis-first, but any **STOCK** entry absent from Redis now triggers an
  on-demand `StockRefreshService.primeCacheIfMissing` (market-hours bypassed).
  Because the price cache has a long (7d) TTL this only fires for a ticker
  that was never primed — a brand-new position added during off-hours that the
  gated background refresh will not touch until the market reopens, or after a
  Redis restart/flush — without it the user would see `--` for hours. `primeCacheIfMissing` coalesces concurrent calls and respects the
  Finnhub rate limiter, so the hot read path cannot stampede upstream.
- `isForexActive(now)` — forex approximated as closed all UTC Sat/Sun.
- Crypto refresh is unchanged: 24/7, no gating.

## Historical backfill worker

- `src/historical-data/` (`HistoricalDataModule`) backfills daily price/FX
  history + corporate-action splits into the TimescaleDB hypertables. It is
  **populate-only** — no read path consumes it yet (see
  `HISTORICAL_DATA_DESIGN.md`).
- `BackfillService` runs a low-frequency tick: discover needed keys → enqueue
  in `backfill_state` → claim a bounded batch (PENDING + crash-stale
  `IN_PROGRESS`) → per-key watermark-resumed fetch → `DONE`/`EXHAUSTED`,
  failures back to `PENDING`. Idempotent PK upserts.
- Providers: **FX** Frankfurter (primary) + Alpha Vantage (`ALPHA_VANTAGE_API_KEY`,
  optional fallback); **stock** Yahoo `chart` (`interval=1d&events=split`,
  reuses the live Yahoo concurrency limiter); **crypto** CryptoCompare
  `histoday` (`CRYPTOCOMPARE_API_KEY` optional) + Binance `klines` fallback
  (USDT≈USD). Provider values are carried as decimal strings (decimal
  contract — no IEEE-754).
- **Off-hours placement:** STOCK backfill keys are deferred while the US
  market is open (the dominant live-refresh load); FX and crypto are not
  gated. Full per-market scheduling is a future refinement.
