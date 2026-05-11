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

- `CryptoRefreshService` uses `CoinGeckoProvider`.
- Positions store `cryptoAssetId`, an internal provider-agnostic FK to `CryptoAsset`.
- CoinGecko-specific IDs live in `CryptoProviderMapping` rows with `provider = "coingecko"`.
- Prices come from one batch call to `/simple/price` covering all mapped crypto assets.
- CoinGecko provides consolidated cross-exchange USD prices.
- `/market/coins` returns internal asset IDs plus symbol/name for the frontend selector; CoinGecko `/coins/list` currently populates that registry and mapping table.
- Crypto refresh interval: `@Interval(300_000)`.

## Cache TTLs

- Stock prices: 5 minutes.
- Crypto prices: 10 minutes.
- Symbol info: 30 days.
- FX rates: 15 minutes.
- CoinGecko symbol map: 7 days.

## FX Rates

- ExchangeRate-API (`open.er-api.com`) provides FX rates.
- It is free, requires no API key, and supports 161+ currencies.
- The backend proxies rates through `GET /market/fx-rates?base={currency}`.
