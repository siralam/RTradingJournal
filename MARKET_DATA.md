# Market Data Notes

Read this file before changing market data refresh, provider routing, symbol lookup, or pricing cache behavior.

## Current Architecture

- Two independent refresh services write prices into Redis.
- `MarketDataService.getBatchPrices()` reads exclusively from Redis.
- `@nestjs/schedule` drives refresh jobs through `ScheduleModule.forRoot()` in `AppModule`.

## Stocks

- `StockRefreshService` routes providers by exchange.
- US symbols go through `FinnhubProvider` — bare symbols (`AAPL`) and dotted
  US **class shares** (`BRK.B`, `MKC.V` — Finnhub's own notation, see `symbol-venue.ts`). The
  router (`usesFinnhubQuote` in `market-data/symbol-venue.ts`) prefers the
  stored venue (`StockAsset.exchange`) when known — the only way to tell
  `MKC.V` (NYSE class share) from a real TSX Venture listing — and falls back
  to the string: no dot ⇒ US; a single-letter suffix that is no seeded
  exchange code ⇒ US class share; a venue suffix ⇒ Yahoo.
- Finnhub calls share ONE 58-call / 60 s window through the **four-lane `FinnhubRateLimiterService`**. Its header has the full rules and the rejected designs. Every call names its lane (there is no default).
  - **Counting:** a call keeps counting until 60 s after its ANSWER came back (`slot.release()`), not after it was sent. Finnhub starts its count when the call arrives, which is always before the answer, so we never free a slot before Finnhub does, with no guessed safety gap. A call that is never released stops counting after its timeout plus 60 s. `slot.cancel()` gives back a slot whose call was never sent (the answer arrived while the caller waited).
  - **Split:** `interactive` 5 (always held back), `priority` at most 24, regular (`live` + `bulk`) 29. Regular may borrow idle priority slots, but while priority work waits in line it takes no new slot beyond its 29. "Waits in line" also covers the gap between two calls of an import: a call made after waiting keeps the claim until it leaves the window, so the cron (which wakes the moment a slot frees) can't take the room back between them. Priority never goes above 24, so a stock that keeps failing can never stop the regular refresh.
  - **`interactive`** (calls a user waits for: `/market/stock-search`, the on-demand price lookup `GET /market/ticker/stock/:ticker`, the new-ticker check of `POST /positions`): never waits. It was the 3-slot `search` lane until 2026-10-26, when the cron filled `live` all through US market hours and adding a new US stock (then on `live`) failed with 503. The reserve protects users from the cron, not from abuse: one user can use it up.
  - **`priority`** (a symbol or price we do not have yet): CSV-import symbol resolution (`acquire('priority', deadlineMs)`) and the import commit's price prime (`'priority-wait'`, after the "import complete" notice) WAIT in line. The dashboard's missing-price self-heal does NOT wait (`tryConsume`), gives way to anyone waiting, and tries each listing (US or not) at most once per refresh interval (60 s), or once per 5 min when its `price_miss:` marker says it has been failing that long. A try that got no Finnhub slot does not count. It joins an import's prime for the same listing instead of making a second call. Before 2026-10-27 the import had a 29-slot reserve with no cap, and the self-heal and import prime were on `live`.
  - **`live`** (the refresh cron, symbol info): the cron WAITS for the next free slot (`acquire('live', …)`) and finishes its round in the same run. Before 2026-10-27 it stopped and left the rest to the next run, which started a few seconds before the window freed and found it still full: a 3-minute round for 85 US tickers instead of 2.
  - **`bulk`** (the daily off-hours US universe enumeration): the LOWEST lane. Never waits, uses only idle regular room, and stands down while anyone waits, so its ~1 call/day can never delay another lane.
- **Daily US universe enumeration.** `StockAssetBackfillService` runs a `@Cron('0 22 * * *', UTC)` job (US cash session closed, HK ~06:00 asleep, clear of the 03:00–04:33 UTC daily-cron cluster + the backfill `:02` slots) that pulls the WHOLE US equities+ETF universe in ONE `/stock/symbol?exchange=US` call on the `bulk` lane and INSERTs newly-listed symbols into `StockAsset` (`createMany skipDuplicates` — existing NAMES untouched, so the 04:33 Yahoo name-refresh keeps them current; a nameless listing is still ingested with `name = null`, the pending marker). The one non-insert write is the **venue reconciliation**: dotted rows the enumeration lists get `exchangeId` (+ the currency reference copy) corrected to US, so a class share the search write-through first stored under its suffix-derived venue (`MKC.V` → TSX Venture) self-heals within one daily run instead of staying mis-routed forever. Filtered to stock-like `type`s via the shared `stock-symbol-types.ts` whitelist (same set interactive search uses). US-only via Finnhub — its free tier bulk-lists US only (non-US needs a paid plan); **HK is enumerated separately from HKEX's own file, see the next bullet**. Insert chunked at 5000 rows (~7 bind params/row incl. Prisma's generated id + timestamps ≈ 35k, safely under Postgres's 65535 ceiling). Best-effort: any failure (no slot within a bounded wait, fetch error, unseeded `US` Exchange) logs and skips — the daily cadence self-heals and on-demand search still fills a brand-new IPO before the next run.
- **Daily HK universe enumeration.** `HkexEnumerationService` (`market-data/hkex/`) runs a `@Cron('0 9 * * *', UTC)` job (= 17:00 HKT, after the HK close + closing auction) that **downloads HKEX's own official `ListOfSecurities.xlsx`** (a free, daily, no-auth file at hkex.com.hk) and INSERTs the in-scope universe into `StockAsset` (`createMany skipDuplicates`, chunked 5000). Uses **NO Finnhub / no rate-limiter / no `bulk` lane** — it's a plain HTTPS `fetch` (timeout + size cap), so it can't touch any Finnhub lane; HK prices via Yahoo regardless. exceljs CANNOT read this file (its sheet XML is `x:`-namespace-prefixed), so a dependency-free path parses it: `hkex-zip.ts` (`zlib.inflateRawSync` + a central-directory walk sharing `common/zip-central-directory.ts` with the import bomb-guard so they can't drift) + `hkex-list.parser.ts` (header-driven, throws loudly on format drift). Filters Category ∈ {Equity, ETP, REIT} (~3,224 rows); keeps BOTH dual-counter symbols (`700.HK` HKD + `80700.HK` RMB→CNY — separate single-currency instruments, ADR-like); canonical symbol via the shared `normalizeNumericTicker` (`00700`→`700.HK`); English `name` + currency (`HKD`/`USD`/`CNY`) from the file. Best-effort: download/parse failure logs + skips (daily cadence self-heals). Mapped to the seeded `HK` Exchange.
- Non-US symbols with exchange suffixes, such as `2828.HK` or `VOD.L`, go through `YahooProvider`.
- Yahoo uses `v8/finance/chart`, requires no API key, and allows up to 5 concurrent requests.
- **HK numeric codes need 4-digit padding for Yahoo.** The app stores the leading-zero-STRIPPED canonical form (`700.HK`), but Yahoo's chart API only resolves the 4-DIGIT zero-padded form — `700.HK` / `5.HK` / `1.HK` **404**, while `0700.HK` / `0005.HK` / `0001.HK` (and any code already ≥ 4 digits, e.g. `9988.HK`, the `80700.HK` RMB counter) resolve (verified live). `YahooProvider.toYahooSymbol` pads the numeric part to ≥ 4 digits for `.HK` at query time — applied to ALL three Yahoo URL builds (quote, symbol-info/name-refresh, daily-history) — so the stored/canonical form stays stripped (Finnhub-search + import + manual entry + HK enumeration all agree → no duplicate assets), while each provider owns its own ticker convention. Non-HK symbols (`2330.TW`, `VOD.L`, US bare) are unchanged.
- **US class shares need Yahoo's dash form** (`BRK.B` → `BRK-B`, see `symbol-venue.ts`). `toYahooSymbol` translates the string-provable case (single-letter suffix that is no seeded venue code). The `V`-collision case (`MKC.V`) is string-undecidable, so the historical backfiller resolves the stored venue (`StockAsset.exchange = US` + a dot ⇒ dash form) and sends Yahoo the dash form directly while every stored fact (`stock_price_history` / splits / dividends / events) keeps the canonical dotted key.
- **Pence-quoted LSE listings (`GBp`/`GBX`) are normalized to GBP inside `YahooProvider` — the single choke point.** GBp is a quotation unit (exactly 100 per GBP), never a currency in the app: when a chart response's `meta.currency` is `GBp`/`GBX` (per-response check, NEVER a `.L` suffix heuristic — LSE also hosts GBP/USD/EUR-quoted listings), `getQuote` divides every money field ÷100, `getDailyHistory` divides closes + dividend amounts ÷100 (exact `Decimal` division; split ratios are unit-free and untouched), `getSymbolInfo` reports `GBP` — so the Redis quote cache, `stock_price_history`, and `dividend_history` only ever hold GBP values. The division happens EXACTLY ONCE, here: a second ÷100 anywhere downstream is a silent 100× error (guarded by `yahoo.provider.spec.ts`). Accepted residual: a rare Yahoo GBp↔GBP mislabel makes that fetch 100× off until the next fetch self-corrects (no stored pence flag exists to reconcile against).
- This routing exists because Finnhub's free plan returns 403 on non-US `/quote`.
- Symbol search stays Finnhub-first (covers global symbols on the free tier). The INTERACTIVE endpoint resolves **Redis → Finnhub → local `StockAsset` DB → error**: if Finnhub is unavailable (no `interactive` slot, or a thrown call) it degrades to the local `StockAsset` master (matches symbol-prefix AND company-name, the latter `pg_trgm`-indexed). The fallback is NOT Redis-cached and an empty result re-raises the rate-limit error (never a fabricated "no matches"). **The daily enumerations make that fallback COMPLETE for US** (and for HK, via HKEX's own file) — the daily off-hours enumerations pre-populate the whole US + HK universes, so when Finnhub is rate-limited/down a US or HK search resolves from the DB instead of only previously-searched symbols (graceful survival under the high-load case). A **DB-first** flip (Redis → DB → Finnhub) was tried and reverted: a US-only DB isn't complete for the app's many supported exchanges, so DB-first would hide non-US listings on a name/prefix collision (e.g. "tencent" → US ADR `TCEHY` masking `0700.HK`). The import lanes (`live`/`priority`) keep provider-only behavior — no DB fallback.
- **Search-match VENUE is master-first (see symbol-venue.ts).** A match's exchange resolves as: the stored `StockAsset.exchange` (authoritative — the US enumeration stores `exchangeId = US` for dotted class shares, so `MKC.V` places on NYSE, not TSX Venture) → the symbol's suffix → the string-provable US class-share rule (`BRK.B`: single-letter non-venue suffix ⇒ US) → drop (e.g. multi-letter preferred-share suffixes, unchanged). Before venue-authoritative resolution the suffix was the only resolution, so every dotted US class share was silently dropped from the picker.
- **Search-match currency is per-symbol, not per-exchange.** Each match's `exchange.currency` (the position-currency default the add-dialog locks to) prefers the per-symbol `StockAsset.currency` over the exchange's nominal currency, because they DIFFER for dual-counter securities (the HK RMB counter `80700.HK` is CNY, not the HK exchange's HKD; some HK listings are USD). Both search paths honour it: the Finnhub path batch-looks-up `StockAsset.currency` for the matched symbols (Finnhub search returns no currency), and the DB fallback reads the row's own currency; both fall back to `exchange.currency` when the master has none. The HK enumeration is what populates the correct per-symbol currency for the whole HK universe.
- Symbol search results are **written through to the `StockAsset` master** on a Redis cache miss, so each symbol's Finnhub resolution is a one-time cost — later resolutions (the data-import preview, and the interactive DB fallback) read the DB. The write-through seeds `StockAsset.name` from the Finnhub `description` as a provisional name (empty → null; the Yahoo backfill upgrades it later) and fills the name on pre-existing pending rows. Best-effort: a write failure never affects the search response.
- **Cold-start cache hydration:** on a fresh boot `MarketDataService.onApplicationBootstrap` warms the query-keyed search cache from the DB (exact-symbol entries only) for `StockAsset` rows updated within the 24h TTL that have a name + exchange — guarded to cold-start (`RedisService.hasKeyMatching`) and written `NX` so it never clobbers a live result. So searches right after a restart serve from Redis instead of re-hitting the rate-limited Finnhub.
- Stock refresh interval: `@Interval(60_000)`.
- **The live stock cache is keyed by LISTING, not by the typed ticker** (ADR-76
  amendment 2026-09-26). The key is `price:STOCK:<canonicalSymbol ?? ticker>`
  (`stockListingSymbol` + `stockPriceCacheKey` in `stock-price-cache.ts`) —
  the same key as `stock_price_history`. The refresh queue, the
  `primeCacheIfMissing` coalescing, the `price_miss:STOCK:*` marker, the
  result map of `getBatchPriceDetails` (`priceResultKey`), the off-hours heal and
  the provisional-close sweep all use it. The cache is shared by every user,
  so keying on what the user typed let two listings (`SHOP` → SHOP.TO and
  `SHOP` → SHOP) share one price. Every record also stores its `listing`
  (`null` = written before this change, and possibly another listing's
  price): the provisional-close writer refuses a record whose `listing` is not
  its key, and the refresh queue rebuild deletes such old records under keys
  named after a typed ticker that differs from its listing.

## Crypto

- `CryptoAssetRefreshService` uses CoinGecko `/coins/markets` on startup and daily at 03:00 server time to upsert the top 1,000 assets by market cap into Postgres and cache the selectable list in Redis. Requests are spaced across pages; HTTP 429 triggers delayed retries. Assets that previously ranked remain in Postgres so the selectable list can grow beyond 1,000 over time. To re-sync without starting the HTTP server, run `npm run ranked-crypto:populate` from `r_trading_journal_backend/`.
- `/market/coins` is frontend-facing and reads the ranked selectable list from Redis first, then Postgres as a cold-cache fallback. It must not call CoinGecko on request.
- `CryptoRefreshService` refreshes prices for user-held crypto positions (plus
  the BTC/ETH benchmarks) through `CryptoLivePriceRouter` — a
  priority-ordered registry of live-price-capable providers
  (`LIVE_CRYPTO_PRICE_PROVIDERS` in `market-data.module.ts`; currently
  `CoinGeckoProvider` → `BinanceLivePriceProvider`). The router resolves assets
  via `CryptoProviderMapping` generically: one batch call per provider, falling
  through to the next provider when one throws or omits a quote; an unpriceable
  asset stays absent — never a fabricated price. The router's `isLivePriceable`
  ("some registered live provider has a MAPPING") is the SAME rule backing the
  `CRYPTO_ASSET_NOT_PRICEABLE` gates in position-create and the import symbol
  resolver. Adding/swapping a live provider = one `LiveCryptoPriceProvider`
  adapter + one registry entry.
- **Binance live fallback.** Keyless. Addressing mirrors the
  historical backfiller's §3.4 pattern: a `provider = 'binance'` mapping row
  wins (its `providerAssetId` IS the pair), else the pair is **derived** from
  the canonical symbol (`BTC` → `BTCUSDT`; USDT≈USD, the same accepted
  approximation as crypto history) — the symbol query is lazy, so the common
  CoinGecko-prices-everything path never pays it. Requests are **per pair**
  (`/api/v3/ticker/24hr?symbol=`, pool of 5, 10s timeout) — NOT the
  `?symbols=[...]` batch form, which 400s wholesale when ANY pair is unlisted
  and derived pairs aren't guaranteed listed. Only HTTP 400 counts as
  "not listed" (quote-absent); 429/418/5xx are provider-down (throw →
  `failedProviders` → prime cooldown). The create/import gate stays
  **mapping-only** — a derived pair is unverifiable at gate time, so derivation
  may heal prices but never admits a position (fetch ⊇ gate, one-directional).
  CoinGecko deliberately has no derivation (symbol lookup re-opens the ADR-23
  shared-symbol impostor ambiguity).
- Positions store `cryptoAssetId`, an internal provider-agnostic FK to `CryptoAsset`.
- CoinGecko-specific IDs live in `CryptoProviderMapping` rows with `provider = "coingecko"`.
- CoinGecko prices come from one batch call to `/simple/price` covering all mapped crypto assets.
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
- Crypto prices: 7 days, same safety-TTL contract as stocks (freshness is the
  cached `updatedAt`, governed by the 5-minute refresh interval; the TTL only
  auto-reaps orphan keys for assets nobody holds anymore). The long TTL lets
  the last-known real price survive backend downtime instead of expiring into
  a `--` gap until the next successful refresh tick.
- Symbol info: 30 days.
- FX rates: 15 minutes.
- Live-price **negative** markers (`price_miss:*`): 15 minutes, renewed on every
  request where the ticker is still missing — short on purpose, so a marker
  cannot outlive the failure that created it. The value is the epoch-ms instant it FIRST failed, and
  the wait is only skipped once that is **more than 5 minutes** ago — a single
  expired poll means "slow" (rate-limited prime, provider cooldown, mass-cold
  cache), not "unpriceable", and skipping on it would turn a slow success into
  a gap. Never gates a real price: it is only consulted when the price key is
  also absent, and recovery arrives via the background primes, which still fire
  for skipped tickers.
  Accepted: when Redis cannot be read, the marker set is empty and every ticker
  is waited for again (the old slower behaviour, never a wrong price). Rejected:
  a shorter poll timeout (it would hurt the real cold-cache case, ~1-2s) and a
  permanent "delisted" flag on the position (a product decision, not a cache
  concern).
- CoinGecko symbol map: 1 hour (legacy helper for symbol-based price fallbacks).
- Ranked crypto asset selector list: no Redis TTL; refreshed by the daily asset job and rebuilt from Postgres if Redis is cold.

## FX Rates

- ExchangeRate-API (`open.er-api.com`) provides FX rates.
- It is free, requires no API key, and supports 161+ currencies.
- The backend proxies rates through `GET /market/fx-rates?base={currency}`.
- **Pre-warmed, not lazily filled.** `FxRefreshService` refreshes
  `fx_rates:<base>` every **5 minutes** against the 15-minute TTL, for the base
  currencies actually in use (`distinct Portfolio.currency`). The margin is
  deliberate: two consecutive failed ticks still leave a valid key. It calls
  `refreshFXRates`, which always fetches and rewrites — going through
  `getFXRates` would find the still-valid key, return early, and let it expire
  anyway.
- **Cold-cache READ fetches are single-flighted** per base currency, so the two
  concurrent dashboard endpoints that both need FX cause one provider call, not
  two. (`refreshFXRates` — the pre-warm tick — deliberately does not join that
  map: it must always fetch to reset the TTL, and it is the recovery probe.)
- **A failed fetch backs off for 5 min** per base, so a sustained outage does not
  make every request pay the full 10s provider timeout. The tick bypasses the
  backoff and clears it on success.
- **Last-known-good fallback.** If the provider fails, callers that pass
  `allowStale` may get the `FxRate` table's rates. Gates, all measured on the
  **newest** `updatedAt` (a durable record of last successful provider contact
  — deliberately *not* cache absence, since `RedisService.get` returns "missing"
  for a broken Redis just as it does for an expired key):
  - the outage must have lasted at least **15 min** — below that it is a
    transient blip and the request stays loud, which is what stops a one-second
    provider hiccup showing an outage banner while Redis is down;
  - it must be under **24h** — past that an honest gap beats a plausible wrong
    NAV;
  - only rows from the newest write batch are served: upserts never delete, so
    a currency the provider drops would otherwise keep a frozen `updatedAt` and
    permanently disable the fallback for that base;
  - a stored `0` (the in-band "provider omitted this currency" sentinel) is
    dropped, never served as a rate.

  Otherwise the gap surfaces as before (503 `FX_RATES_UNAVAILABLE`).
  `allowStale` is an explicit lane: the read paths
  (`/portfolio/nav`, `/positions/open`) opt in; `convertAmount` (recurring FX
  generation) and this proxy endpoint do **not**, because they would bake a
  stale rate into a permanent record. The response carries `asOf` + `stale`, and
  `GET /portfolio/nav` forwards them as `fxRatesAsOf` / `fxRatesStale` so the UI
  can say so.
- **`asOf` is the PROVIDER's publication time** (`time_last_update_unix`,
  persisted as `FxRate.providerAsOf`), never our fetch time. The open endpoint
  republishes roughly daily, so a rate fetched seconds ago can carry a quote
  ~24h old — stamping the fetch time would show the user a wrong age. Absent →
  `null`, never invented. `FxRate.updatedAt` is the separate "when did we last
  reach the provider" fact that drives the gates above.
- **FX: rejected designs.** A longer TTL instead of pre-warming (it only moves
  the cliff, and lengthens staleness when the backend was down); warming all
  `SUPPORTED_CURRENCIES` (pointless provider calls — only held bases are
  warmed); serving stale rates without a bound (past 24h we would be guessing);
  inferring `allowStale` from the caller (a future caller must not inherit
  degraded rates silently); two separate banner stacks (the stale-FX notice
  shows in the one `AuthenticatedLayout` stack, so every page that spends
  fallback rates says so).
- **FX: accepted residuals.** The tick makes ~288 provider calls/day per base
  against an endpoint that republishes about daily (the TTL is also the outage
  detector, so the tick must stay inside it), and ~161 `FxRate` upserts per
  base every 5 min. `syncFxRatesToDb` is fire-and-forget, so a failed write
  leaves the table staler than the cache; it heals on the next fetch and the
  24h bound turns an unrecoverable table into an honest gap. The pre-warm does
  not cover the recurring-FX write path (`convertAmount` uses the target
  currency as base, which need not be any portfolio currency), so an hourly
  occurrence can still pay a cold fetch; with an outage the backoff makes it
  fail fast and defer. `/positions/open` spends fallback rates without its own
  provenance fields: if `/portfolio/nav` fails with a price error at the same
  time, the user sees the price banner but no stale-FX banner. During a long FX
  outage the fallback `FxRate.findMany` runs once per request (one indexed
  read, not worth a cache).

## Market-hours gating (live refresh)

- `src/market-data/market-hours.ts` maps a listing's **exchange** — the
  canonical symbol's suffix (`exchangeCodeFromSymbol` in `common/symbol.ts`:
  "AAPL" → US, "700.HK" → HK), the same venue identity `StockAsset.exchangeId`
  is derived from — to a coarse daily UTC trading window. Every seeded
  `Exchange.exchangeCode` has a window. The **quote currency** is only the
  last-resort fallback for legacy rows with no canonical symbol (currency does
  not identify the venue: USD-quoted LSE listings, CNY dual-counters on HKEX —
  `DECISIONS.md` see `market-hours.ts`). Holidays and half-days are NOT modelled; DST is
  absorbed by deliberately wide windows.
- `isStockMarketOpen(canonicalSymbol, currency, now)` — an **unresolvable
  listing (unknown exchange code AND unknown currency) errs OPEN** (never
  silently stop refreshing a market we did not map). Mapped markets are closed
  on weekends — Fri+Sat for the Sunday–Thursday venues (Tadawul, Qatar,
  Tel Aviv; `weekend: 'FRI_SAT'`), Sat+Sun otherwise — judged on the UTC day
  the **session belongs to**, not the raw clock day: the pre-midnight arm of a
  midnight-wrapping window (Tokyo, Korea, ASX, NZX) trades the NEXT UTC day's
  session, so ASX Sunday 22:30 UTC (Sydney Monday morning) is open and ASX
  Friday 23:00 UTC (Sydney Saturday) is closed. `isExchangeOpen(exchangeCode,
  now)` gates on a venue directly (used by the backfill's "defer during the US
  session" check).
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
- **Read self-heal (both asset types):** `MarketDataService.getBatchPrices()`
  is still Redis-first, but any entry absent from Redis triggers an on-demand
  fire-and-forget prime. **STOCK** misses go through
  `StockRefreshService.primeCacheIfMissing` (market-hours bypassed) — with the
  long (7d) TTL this only fires for a ticker never primed (brand-new position
  added off-hours) or after a Redis restart/flush; without it the user would
  see `--` for hours. **CRYPTO** misses are batched into ONE
  `CryptoRefreshService.primeCacheForAssets` call (one `/simple/price` request
  for all missing assets) — the typical trigger is a key that expired during
  backend downtime under the pre-2026-07 15-min TTL era, or a Redis flush;
  without it crypto waits up to 5 min for the background cron (a single
  CoinGecko 429 fails that provider's whole batch). Both prime paths coalesce concurrent
  calls (per-ticker / per-asset in-flight maps); the stock path additionally
  respects the Finnhub rate limiter, while the crypto path — which has no
  hard upstream limiter — pauses itself for a 60s cooldown after a failed
  fetch so a CoinGecko 429 storm is not prolonged by per-request re-fires.
- **Poll window + missing-price semantics (ADR-61):** `getBatchPriceDetails`
  accepts `timeoutMs` (poll Redis every 500ms so the fire-and-forget primes
  above can land in-request) and `onMissing: 'throw' | 'omit'`, which only
  applies when `timeoutMs > 0` — `'throw'` (default) raises 503
  `PRICE_DATA_UNAVAILABLE` for tickers still missing at the deadline;
  `'omit'` leaves them absent from the returned map. With the default
  `timeoutMs = 0` a miss is always silently omitted (the pre-existing
  non-blocking contract the benchmark readers rely on). The shared
  portfolio-state loader (`GET /portfolio/nav` + `GET /positions/open`) polls
  3s with `'omit'`, then the metrics endpoint fails loud on any still-missing
  price while the positions list serves structural nulls — a missing price
  is never a fabricated 0 anywhere on the read path.
- `isForexActive(now)` — forex approximated as closed all UTC Sat/Sun.
- Crypto refresh is unchanged: 24/7, no gating.
- **Crypto boot stagger:** the two CoinGecko consumers defer their first runs
  off `onModuleInit` (non-blocking boot) at staggered delays — price tick 30s,
  ranked-asset sync 90s — so the 4-page ranked sync (which retries 429s
  aggressively) cannot starve the first price tick on the keyless tier.

## On-demand quotes

- **Routes.** `GET /market/ticker/stock/:ticker` (the path value is the LISTING
  symbol, e.g. `0700.HK`) and `GET /market/ticker/crypto/:ticker?cryptoAssetId=`.
  They price one asset a user looks up by hand — usually one nobody holds, so
  the refresh loops do not know it. Consumers: the Add position dialog's
  live-price hint and the Tools page's buy-quantity calculator.
- **Three steps** (`on-demand-quote.ts`; window = `ON_DEMAND_QUOTE_FRESH_SECONDS`,
  5 min): (1) the shared `price:` record, only if `updatedAt` is inside the
  window; (2) the on-demand record `quote:STOCK:<listing>` /
  `quote:CRYPTO:<cryptoAssetId>` (TTL = the window); (3) the provider — stocks
  through the stored-venue routing (Finnhub `interactive` lane for US, Yahoo
  for the rest), crypto through `CryptoLivePriceRouter` — and the answer is written to
  the `quote:` key ONLY. The shared `price:` cache is never written here: it
  has a 7-day TTL and nothing would refresh an unheld asset there.
- **Reuse by `POST /positions`.** The add-position form looks up the price of
  the symbol the user picked. When that position is saved within the window,
  the new-ticker check reuses this `quote:STOCK:<listing>` record instead of
  calling the provider again (only when no shared `price:` key exists), and
  copies it to `price:` (`NX`) only AFTER the position is saved — the listing
  is then held, so the refresh loop keeps it current
  (`StockRefreshService.checkListingForNewPosition`).
- **No price → 503** (`PRICE_DATA_UNAVAILABLE`, or `FINNHUB_RATE_LIMITED`),
  never an older record. Unknown stock symbol → 404 `STOCK_SYMBOL_NOT_FOUND`.
- **Rate limit.** Per user (`UserThrottlerGuard`): 15 per minute, 90 per
  15 minutes, on each route. It bounds one account, not the providers'
  app-wide budgets (see the accepted residuals below).
- **Input.** The path symbol may not hold control characters or be longer
  than 32; `cryptoAssetId` must be a UUID. Otherwise 400 `INVALID_SYMBOL`.
- **Crypto failure pause.** After a lookup that a failed provider left
  unpriced, on-demand fetches of THAT asset pause 60s (503). This pause is
  separate from the read-path self-heal's.
- **Accepted residuals.** A HELD stock whose market is closed has a shared
  record older than the window, so a lookup costs one provider call per 5 min
  per listing, and with the provider down it is a 503 (it used to serve the
  cached close); telling "held" apart would need a DB query per lookup. A held
  crypto asset refreshes every 5 min, the same as the window, so a lookup just
  before the tick can cost one call. The per-user limit bounds ONE account, not
  the providers' app-wide budgets: stock lookups use the Finnhub `interactive`
  lane, whose 5 reserved slots one user can use up (the limiter fails closed), and Yahoo and the crypto
  providers have no hard limiter. A symbol no provider knows is not remembered
  (each repeat costs a call, bounded by the per-user limit), and a crypto asset
  no provider can price answers 503 like an outage. An on-demand quote says
  nothing about a market being closed: it is the provider's last price.

## Stale live-price alarm + per-listing failure record

- **Failure record.** `StockRefreshService` writes
  `price_health:STOCK:<listing>` (`stock-price-health.ts`: run start, count,
  last error, provider; 7d TTL) when a refresh-loop fetch fails, and deletes it
  on any successful fetch (loop or on-demand prime). The on-demand prime never
  WRITES one, so a typo at position creation leaves nothing behind. The error
  text is redacted (`describeFetchError` — Finnhub carries its key in the URL)
  and is the same text the loop logs.
- **Alarm.** `StalePriceAlarmService` (`*/5 * * * *` UTC) checks every listing
  from `StockRefreshService.collectTrackedListings()` — the SAME set the queue
  rebuild uses — whose market is open now AND was open 20 min ago; stale =
  `now − updatedAt > 20 min`. It emails `ADMIN_EMAILS`, keeps its own state in
  `price_stale_alert:STOCK:<listing>` (cooldown + reported run), and includes
  `getHeartbeat()` (last full cycle, running tick, queue length, Finnhub key).
  Rules live in the pure `stale-price-alarm.ts`. Operator guide: `DEPLOY.md`
  §7c-ter.

## Off-hours live-price reconciliation (heal a stale Redis price)

- The live Redis price is just the last value the refresh loop fetched. If that
  loop stops **before** the official close settles (server restart mid-session,
  a deploy around the close, a provider frozen on an intraday print), Redis keeps
  a mid-session price, not the settled close. Every live-price reader then drifts:
  a position's `currentPrice` / NAV, and a benchmark's window-end (the benchmark
  `atEntry` comes from the settled `stock_price_history` but `atWindowEnd` from
  the live cache, so a stale live price fabricates a spurious benchmark % return).
- **Self-heal.** `StockBackfiller` emits `historical.close.ingested`
  (`{ ticker, currency }`) after writing settled bars; market-data's
  `LivePriceReconcileListener` overwrites the live cache with the latest settled
  close under two guards: (1) `isStockMarketOpen(ticker, currency)` must be
  **false** (a fresh intraday quote during a session + grace is never
  clobbered; session resolved from the ticker's exchange suffix); (2)
  the latest settled-close date must be **≥** the live price's own trading day
  (`liveTradingDayUtc(updatedAt, …)` — wrap-aware: a snapshot stamped in the
  pre-midnight arm of a midnight-wrapping session belongs to the NEXT UTC day's
  bar) so we never roll a grace-captured or mid-session price back to a prior
  session's close. Only an existing live key is touched; the write is
  idempotent; `change`/`previousClose` are recomputed from the prior settled
  close (null when absent — never a fabricated 0); intraday `open`/`high`/`low`
  drop to null. Production usually avoids the staleness via the 2h grace +
  uptime; this is the integrity backstop for the residual cases. Full rationale
  + the rejected alternatives: the doc comment in `live-price-reconcile.listener.ts`.
- **All markets, not just US.** The backfill cron fires 4×/day at fixed UTC
  hours (00:02 / 06:02 / 12:02 / 18:02). Every mapped session window (open span
  < 12h including the 2h grace; the long German-regional floor window is the
  one exception, covered by the 00:02 tick) is closed for **≥1** of those four
  ticks, so the heal reliably lands for every market on the next off-hours tick
  after the close settles — not US-only. (The former midnight-wrapping Guard-2
  edge was fixed by the wrap-aware `liveTradingDayUtc`.)

## Historical backfill worker

- `src/historical-data/` (`HistoricalDataModule`) backfills daily price /
  FX history + corporate-action splits into the TimescaleDB hypertables.
  Consumed by `GET /portfolio/nav/history` (equity-curve endpoint), the
  prior-year-end opening NAV used by `ytdReturn`, and the date-FX flow
  conversion used by `ytdPnl` / `totalPnl`. The approved design lives in
  `HISTORICAL_DATA_DESIGN.md`.
- `BackfillService` runs a low-frequency tick (6 h): discover needed keys
  → enqueue in `backfill_state` → **drain** the eligible queue in bounded
  batches (PENDING + crash-stale `IN_PROGRESS` + the settled-key
  re-claim — once per TICK while a key is behind, bounded by the market's own
  cadence: most-recent-weekday for STOCK/FX, yesterday for 24/7 crypto) → per-key
  watermark-resumed fetch → `DONE` / `EXHAUSTED`, failures back to
  `PENDING`. Idempotent PK upserts. Provider pressure is bounded by
  per-tick key concurrency + the shared Yahoo limiter, not the batch size
  (`claimBatch` in `backfill.service.ts`).
- **Providers.** **FX** Frankfurter (primary, no key) + Alpha Vantage
  (`ALPHA_VANTAGE_API_KEY`, optional fallback for non-ECB currencies —
  currently dormant because every `SUPPORTED_CURRENCIES` entry is
  ECB-covered, see `fx-backfiller.ts` `discoverKeys`). **Stock** Yahoo `chart`
  (`interval=1d&events=div|split` — one call returns bars, splits,
  dividends, and exchange tz; see ADR-47
  for the dividend parse; reuses the live Yahoo concurrency limiter).
  **Crypto** CryptoCompare `histoday`
  (`CRYPTOCOMPARE_API_KEY` optional, raises rate limit) + Binance
  `klines` fallback (USDT≈USD).
- **Decimal contract.** Provider values are carried as plain decimal
  **strings** end-to-end and cast `::numeric` at the raw-SQL boundary —
  no IEEE-754 anywhere on the path. See convention 9 in `.agent/rules/conventions.md`.
- **FX scope: preemptive.** `FxBackfiller.discoverKeys` returns the full
  `SUPPORTED_CURRENCIES \ {USD}` set unconditionally, so every supported
  currency's FX history is populated from the first deploy tick — no
  demand-driven scan, no "first cashflow in a never-used currency"
  gap. New currencies added to `SUPPORTED_CURRENCIES` must be
  Frankfurter-supported (see `fx-backfiller.ts` `discoverKeys`).
- **Off-hours placement.** STOCK backfill keys are deferred while the US
  market is open (the dominant live-refresh load), via an exclusion on
  the claim query — never via an in-loop skip (the latter would let
  oldest-`updatedAt` STOCK rows starve FX / CRYPTO of the bounded batch).
  FX and crypto are never gated.
- **Prime-on-create (design §6.6).** When a position introduces a new
  STOCK ticker or crypto-id, `PositionsService.create` calls
  `BackfillService.primeKey` to enqueue + dispatch the fetch immediately,
  bypassing the off-hours gate. The create path waits up to 3 s
  (`PRIME_SYNC_TIMEOUT_MS`) for a best-effort synchronous warm-up — wins
  render the curve immediately, losses fall back silently to the async
  dispatch. The write path never hard-depends on a provider. See
  HISTORICAL_DATA_DESIGN.md §6.6.
- **Pending indicator.** `GET /portfolio/nav/history` returns
  `pending: [{ key, since }]` for in-flight backfills so the UI can
  render "building price history for X…" instead of a fabricated 0
  (gap policy is unchanged — never fabricate, see convention 14 in `.agent/rules/conventions.md`).
- **Single-instance claim.** `processBatch` claims via `findMany` +
  separate `IN_PROGRESS` write — not atomic. Safe at single-Droplet
  scale; the atomic-claim upgrade path is documented in `TODO.md` and
  required before any horizontal scaling. See the `processBatch` docblock in `backfill.service.ts`.
- **Split-aware position recompute.** Split ingestion fires an
  event-emitter event consumed by `portfolio/SplitIngestionListener`,
  which recomputes affected open positions' denormalized columns.
  Dependency direction is `portfolio → historical-data` (correct).
  See the header of `historical-data/events.ts`.

## Benchmark history read endpoint

- `GET /market/benchmark-history?symbols=SPY,QQQ,BTC&from=&to=` serves the
  daily close series for whitelisted benchmarks (`SUPPORTED_BENCHMARKS`) from
  the backfilled `stock_price_history` / `crypto_price_history` tables — **never
  a live *provider* call**. Backs the dashboard performance chart. Contract
  details in `API_CONTRACTS.md`; benchmark display names are a frontend catalog (`benchmarkCatalog.ts`), not the asset masters.
- **Live intraday terminal.** When `to == today`,
  `BenchmarkHistoryService.spliceLiveTerminal` appends a live today-point per
  series, read from the **live Redis price cache** via the shared
  `MarketDataService.getLiveBenchmarkPricesByKey` (`getBatchPriceDetails` with
  `timeoutMs=0` → non-blocking; a missing price is simply absent), so the
  chart's benchmark lines reach the same right edge as the live-NAV portfolio
  line. Market open → it moves intraday; market closed → the live cache is the
  reconciled last settled close (see the reconciliation section above), so the
  line carries **flat through the weekend/holiday**. This is still a Redis read
  of an already-fetched price, not a live provider fetch. Guards: (a) only series
  with ≥1 settled close in the queried range get a point (no re-base base
  otherwise); (b) the last settled close must be recent (≤ `LIVE_TERMINAL_MAX_STALE_DAYS`
  = 7, the normal-market-gap tolerance) — a stale last close means the backfill
  is behind, so splicing would jump across a data gap (this also avoids
  appending onto a stale close that only exists in the frontend's pre-window
  baseline buffer); (c) an already-landed settled today close is *replaced*
  (never duplicated). No split adjustment is applied — `to == today` shares the
  basis the historical closes are adjusted onto. The same
  `getLiveBenchmarkPricesByKey` helper backs the per-position benchmark
  window-end (`BenchmarkPriceService`) — one source of truth for live-benchmark
  price resolution.
- The controller + service live in `historical-data/`
  (`benchmark-history.controller.ts` / `benchmark-history.service.ts`), not
  `market-data/`, because `HistoricalDataModule` already imports
  `MarketDataModule` (Yahoo limiter reuse) — the reverse import would be a
  module cycle. The `/market` URL prefix is kept for API-surface grouping.
- Stock closes are **total-return** at compute time (ADR-47): the raw stored
  close is split-adjusted onto the requested `to`-day basis (immutable raw close,
  ADR-25/26, via `common/splits.ts#cumulativeSplitRatio`) AND multiplied by a
  dividend-reinvestment factor (`common/total-return.ts#buildTotalReturnFactor`,
  reinvest-at-ex-date-prior-close). Benchmark dividends are auto-ingested by the
  daily backfill into the separate `dividend_history` table (NOT
  `stock_split_history` — kept out of the split-only NAV sweep). The read loads a
  small pre-window close buffer so an early-window dividend's prior close
  resolves; the live today-point is scaled by the same factor. Crypto closes are
  raw consolidated USD (no splits, no dividends). Gap days are simply absent —
  never fabricated; a dividend with no resolvable prior close is skipped (honest
  under-count, logged), never a fabricated yield.
- The legacy `GET /market/benchmark/:symbol` endpoint (live Finnhub
  `stock/candle`, float OHLCV, errors swallowed to `[]`) was removed (wrong source, float types and swallowed errors made it cheaper to replace than fix), along with the now-orphaned `getHistoricalData` method on the
  `MarketDataProvider` interface and both provider implementations.
