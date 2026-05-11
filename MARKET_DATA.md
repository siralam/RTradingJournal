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

- Stock prices: 5 minutes.
- Crypto prices: 10 minutes.
- Symbol info: 30 days.
- FX rates: 15 minutes.
- CoinGecko symbol map: 1 hour (legacy helper for symbol-based price fallbacks).
- Ranked crypto asset selector list: no Redis TTL; refreshed by the daily asset job and rebuilt from Postgres if Redis is cold.

## FX Rates

- ExchangeRate-API (`open.er-api.com`) provides FX rates.
- It is free, requires no API key, and supports 161+ currencies.
- The backend proxies rates through `GET /market/fx-rates?base={currency}`.
