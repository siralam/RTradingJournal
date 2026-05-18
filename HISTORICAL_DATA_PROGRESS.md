# Historical Data — Progress Tracker

Companion to `HISTORICAL_DATA_DESIGN.md`. This is a **multi-session** task. Each
phase below is an independently commit-able (and where possible independently
shippable) unit. Update this file at the end of every session: tick boxes, fill
the session log, and note any decision changes (which must also be reflected in
the design doc in the same commit).

Legend: `[ ]` todo · `[~]` in progress · `[x]` done

---

## How to Resume (read first after a context compact)

1. Read `HISTORICAL_DATA_DESIGN.md` in full — it is the complete, approved
   design. **No open questions remain; do not re-open the design discussion.**
2. Read this tracker's "Current Status" + "Phases". Start at the first `[ ]`
   phase, top to bottom. Phases are ordered so each is independently commit-able.
3. Production fact-table seeding procedure:
   `r_trading_journal_backend/HISTORICAL_DATA_SEED.md` (referenced by Phases 0/7).
4. After any submodule change, bump the parent-repo submodule pointer (project
   rule). Update the design doc + this tracker in the **same commit** as code.
5. Update "Current Status" and the "Session Log" before ending each session.
6. **Local dev DB must be the `timescale/timescaledb` image** (not bare
   `postgres`). The `20260517000000_historical_data_schema` migration calls
   `create_hypertable()`; `prisma migrate dev` replays every migration on a
   Prisma-created **shadow database** on the same server, so a bare-`postgres`
   local server fails the shadow replay and blocks authoring any new migration.
   `prisma migrate deploy` (prod `api` boot) is unaffected — it runs against the
   real Timescale container. Use the compose Postgres service for local dev.
7. **PAUSE BEFORE EVERY COMMIT — do not commit autonomously.** When a phase /
   sub-commit reaches a commit-able state, STOP: write the user a summary and
   run `/code-review` first. Only commit after the user has reviewed and
   explicitly approves. This applies to every commit in this feature
   (backend submodule, root pointer, docs — all of them).

## Current Status

- **Phase in progress:** Phase 5 (Phases 0–3 committed; Phase 4 staged,
  awaiting review/commit)
- **Next action:** Phase 5 — historical NAV sweep service + endpoint. Single
  chronological pass (events + days × positions), Redis cache per design §6.5,
  `GET /portfolio/nav/history?from=&to=`. See design §6.3 / §6.5 / §7.
- **Blockers:** none (all design blockers resolved; decisions locked in design §2)

---

## Phases

### Phase 0 — Infra: TimescaleDB
- [x] Swap Postgres service to `timescale/timescaledb` image in `docker-compose.yml`
      (`timescale/timescaledb:2.17.2-pg16`, pinned, Alpine, community/Apache-2)
- [x] Local stack comes up; `CREATE EXTENSION IF NOT EXISTS timescaledb` verified
      (TimescaleDB 2.17.2 on Postgres 16.6)
- [x] `DEPLOY.md` updated with the image swap + hypertable migration note
- **Commit:** `chore: switch Postgres to TimescaleDB image`

### Phase 1 — Schema & migrations (no behaviour change)
- [x] Prisma models: `stock_price_history`, `crypto_price_history`,
      `fx_rate_history`, `corporate_actions`, `backfill_state`
- [x] Migration adds raw-SQL `create_hypertable(...)` for the three time-series
      tables (composite PKs include `date`); migration also runs
      `CREATE EXTENSION IF NOT EXISTS timescaledb`. Verified end-to-end:
      `prisma migrate deploy` on a fresh TimescaleDB applies clean, all three
      hypertables register, `prisma migrate status` = up to date
- [x] `CryptoProviderMapping`: confirmed no schema change (design §3.4 —
      rows-only for `cryptocompare` / `binance` providers)
- **Commit:** `feat(db): historical price/FX/corporate-action schema`

### Phase 2 — Backfill workers (populate only; not yet consumed)
- [x] `backfill_state` queue + durable, idempotent, resumable worker scaffold
      (`historical-data/` module: `BackfillService` orchestrator +
      `AssetBackfiller` interface; enqueue via `createMany skipDuplicates`,
      claim PENDING batch, IN_PROGRESS→DONE/EXHAUSTED, errors → PENDING +
      `lastError`. Bounded batch + low-freq tick; off-hours gating is Phase 3)
- [x] FX backfill: Frankfurter primary + Alpha Vantage fallback → `fx_rate_history`
      (USD-pivoted; `FxBackfiller` + `FrankfurterProvider` + `AlphaVantageProvider`;
      graceful degrade when `ALPHA_VANTAGE_API_KEY` unset; chunked raw upsert)
- [x] Stock backfill: Yahoo chart → `stock_price_history` **and**
      `corporate_actions` (splits from the same call). `StockBackfiller` +
      `YahooProvider.getDailyHistory` (raw close + currency + splits in one
      `interval=1d&events=split` call, exported from MarketDataModule to reuse
      its concurrency limiter); key = `canonicalSymbol ?? ticker`; currency
      falls back to the position's currency when Yahoo omits it; splits always
      upserted (idempotent on `ticker+exDate+type`); watermark-resume + 14-day
      overlap. Reviewed & committed (backend a97ce96 / root 632c8d1).
- [x] Crypto backfill: CryptoCompare primary + Binance fallback →
      `crypto_price_history`. `CryptoBackfiller` + `CryptoCompareProvider`
      (`histoday`, backward `toTs` pagination, key optional) +
      `BinanceProvider` (`klines` 1d, USDT≈USD, close-string verbatim);
      key = internal `cryptoAssetId`; symbols from `CryptoProviderMapping`
      override else derived from `CryptoAsset.symbol`; watermark-resume +
      14-day overlap; priceUsd carried as decimal string. Reviewed &
      committed (backend 44679eb / root 08cfaec).
- [x] Enqueue a `PENDING` row on new untracked ticker / crypto asset
      (FX keys done via `discoverKeys`; stock/crypto key discovery lands with
      their backfillers)
- [x] Horizon `max(2000-01-01, provider earliest)`; mark `EXHAUSTED` correctly
      (`BACKFILL_HORIZON` + provider-horizon tolerance → EXHAUSTED vs DONE)
- **Commits (one per source is fine):**
  `feat(backfill): worker scaffold + FX` ·
  `feat(backfill): stock prices + splits` ·
  `feat(backfill): crypto prices`

### Phase 3 — Market-hours gating + scheduler split (independent load win)
- [x] Quote-currency → approximate market window helper
      (`market-data/market-hours.ts`: coarse UTC windows, DST absorbed by wide
      windows, holidays not modelled, unknown currency errs OPEN, midnight-wrap
      markets handled; documented approximation)
- [x] Per-market live-refresh gating (chosen approach: single gated tick, not
      separate scheduler classes — user decision). `StockRefreshService`
      `rebuildQueue` only enqueues tickers whose market is open; closed ones
      re-evaluated next cycle. (Replaces a literal per-market scheduler split.)
- [x] FX on its own gating (`isForexActive`, weekends skipped); crypto
      unchanged 24/7
- [x] Backfill preferentially placed in off-hours window (STOCK backfill keys
      deferred while US market open; FX/crypto ungated)
- [x] `MARKET_DATA.md` updated (topology + approximation + worker)
- **Commit:** `feat(market-data): market-hours gating and per-market schedulers`

### Phase 4 — Split-aware replay
- [x] `pnl-calculator`: `SPLIT` handling (`applySplitToPnl` — qty `*= r`,
      totalCost unchanged so avgCost `/= r`, realised P&L untouched;
      `applyEventToPnl` dispatches). `mergeEvents` (adapter) merges
      transactions + splits by date; SPLIT ordered before same-day txns
- [x] `position-hooks`: recompute folds `mergeEvents(txns, splits)` via
      `applyEventToPnl`; splits fetched only for STOCK, matched on
      `canonicalSymbol ?? ticker`, `type=SPLIT`
- [x] New trigger: decoupled via domain event (user-requested layering fix).
      `StockBackfiller` emits `historical.split.ingested` (contract in
      `historical-data/events.ts`); `portfolio`'s `SplitIngestionListener`
      (`@OnEvent`, `@nestjs/event-emitter`) recomputes open positions
      (per-position `$transaction`, best-effort). historical-data no longer
      imports portfolio — dependency points portfolio → historical-data
- [x] Unit tests: forward split, reverse split, split between two buys,
      flat/short split, STOCK-only CA query, canonicalSymbol match,
      `mergeEvents` ordering + createdAt tiebreak (305 suite green)
- **Commit:** `feat(portfolio): split-aware position replay`

### Phase 5 — Historical NAV sweep + endpoint
- [ ] Single-pass sweep service in `portfolio/` (events + days × positions)
- [ ] Validate index strategy against the **actual** sweep query: the Phase 1
      composite PKs `(ticker|cryptoAssetId|quote, date)` serve single-key range
      scans, but the sweep reads many keys for one date range. `EXPLAIN
      (ANALYZE)` the real query on a seeded DB; add a `(date, key)`-ordered
      index only if the plan shows it is needed (TimescaleDB already partitions
      on `date`). Do not pre-add the index speculatively (review finding 2).
- [ ] Redis cache per design **§6.5**: one per-day-keyed structure (365d
      default), period options are slices, longer custom range = wider single
      sweep
- [ ] Cache key = `userId` + mutation version + **fact version** (or short TTL —
      pick per §6.5; precise fact version preferred). Invalidate + lazy single
      recompute; **no incremental splice**
- [ ] `GET /portfolio/nav/history?from=&to=` → `{ data: [{date,nav,pnl}] }`
      (Decimal-as-string)
- [ ] Tests: backdated transaction invalidates cache and yields a corrected
      curve; in-progress backfill correcting an early day surfaces (fact version)
- **Commit:** `feat(portfolio): historical NAV sweep endpoint`

### Phase 6 — True calendar-YTD + frontend
- [ ] `ytdReturn` on `GET /portfolio/nav` (NAV@1Jan inflow + terminal NAV@now,
      reuse `calculateXirr`, `"0"`/`"-100"` fallbacks)
- [ ] Equity-curve chart on dashboard (parse-on-ingress; `.toNumber()` only at
      Recharts boundary)
- [ ] Fix / re-label `projectedAnnualReturn` card per `TODO.md` note
- [ ] i18n `en` + `zh-TW`; responsive / mobile
- **Commits:**
  `feat(portfolio): true calendar-YTD return` ·
  `feat(web): equity curve + YTD card`

### Phase 7 — Docs & cleanup
- [ ] `CLAUDE.md`: modules, env vars (Alpha Vantage / optional CryptoCompare
      keys), TimescaleDB, new entities, accepted approximations (§9)
- [ ] `MARKET_DATA.md`: scheduler topology, market-hours approximation, backfill
      worker, new providers
- [ ] `DEPLOY.md`: TimescaleDB image swap + hypertable migration + pointer to
      `r_trading_journal_backend/HISTORICAL_DATA_SEED.md`
- [ ] Confirm `HISTORICAL_DATA_SEED.md` `--table` list matches final schema names
- [ ] `TODO.md`: remove the two completed items (+ SPY-YTD sub-note if shipped)
- [ ] Verify all §9 limitations are documented where the code lives
- [ ] Submodule pointer bump in the parent repo
- **Commit:** `docs: finalise historical-data feature notes`

---

## Session Log

| Date | Session summary | Phase touched |
|---|---|---|
| 2026-05-17 | Design discussion completed; design doc + this tracker created. No code written. | — |
| 2026-05-17 | Clarifications folded in: prod seeding = fact-table dump (decision 8 + new `backend/HISTORICAL_DATA_SEED.md`); cache §6.5 (per-day structure, slices, fact-version invalidation, no incremental splice); §9.8 backfill-window eventual consistency. Docs made resume-safe for post-compact. No code written. | — |
| 2026-05-17 | Phase 0 done: `docker-compose.yml` Postgres → `timescale/timescaledb:2.17.2-pg16`; verified extension loads (TimescaleDB 2.17.2 / PG 16.6); `DEPLOY.md` image-swap + hypertable note added. Root-only change (no submodule touched). | Phase 0 |
| 2026-05-17 | Phase 1 done: 5 Prisma models + 3 enums added; migration `20260517000000_historical_data_schema` creates the extension, tables, indexes, and 3 hypertables. Validated against fresh TimescaleDB (migrate deploy clean, hypertables registered, status up to date). Lint/format/build green. Backend submodule commit + root pointer bump. | Phase 1 |
| 2026-05-18 | Phase 2 sub-commit 1: `historical-data/` module — `BackfillService` scaffold (queue/state machine, 6h tick, stale-`IN_PROGRESS` reclaim, single-instance-claim documented) + FX backfill (`FxBackfiller`, Frankfurter + Alpha Vantage, USD-pivoted, graceful degrade, watermark-resume with 14-day overlap). Code-reviewed (Opus sub-agent): H1 watermark-resume + H2 stale-reclaim fixed in place; M1/M2/H1-deep deferred to `TODO.md` (new P3 "Historical-data backfill hardening"); M3 decimal exception documented; L1 date-bind fixed. 17 unit tests; full suite 253 green; lint/format/build green. `ALPHA_VANTAGE_API_KEY` wired into `.env.example`/compose/CLAUDE.md. Committed backend 91c6890 / root 4590437. | Phase 2 |
| 2026-05-18 | Phase 2 sub-commit 2 (committed backend a97ce96 / root 632c8d1): stock backfill. `YahooProvider.getDailyHistory` (raw close + currency + splits in one `events=split` call, exchange-local dates via `meta.gmtoffset`) exported from MarketDataModule; `StockBackfiller` (key=`canonicalSymbol ?? ticker`, position-currency fallback, idempotent split upsert, watermark-resume) registered in `BackfillService`. Code-reviewed (Opus): fixed in place — currency-null-with-bars now throws (key retries) instead of silent DONE; gmtoffset TZ fix for east-of-UTC split/bar alignment; added reverse-split / idempotent-rerun / exhausted-boundary / TZ regression tests. constants-extraction + DST-fidelity nits → TODO.md. Then per user decision: decimal-contract hardening — provider prices/rates/ratios now carried as plain decimal **strings** end-to-end (string providers verbatim, number providers normalised via `Prisma.Decimal.toFixed()`, split ratio via exact `Decimal.div`); §9.9 rewritten as contract-honoring (no float binding); applies to FX (incl. already-committed sub-commit 1) + stock + future crypto. Third code review (Opus) verified the hardening sound (toFixed no-arg non-exponential, div precision ≤30dp, safe param binding, prior fixes intact); LOW gap addressed with new `providers/fx-providers.spec.ts` (verbatim high-precision passthrough + non-exponential normalisation asserted). 19 new unit tests total; full suite 271 green; lint/format/build green. | Phase 2 |
| 2026-05-18 | Phase 2 sub-commit 3 (committed backend 44679eb / root 08cfaec): crypto backfill. `CryptoCompareProvider` (`histoday`, backward `toTs` pagination, optional key, number→string normalise, drops pre-listing 0s) + `BinanceProvider` (`klines` 1d, USDT≈USD, close-string verbatim, non-array guard) + `CryptoBackfiller` (key=internal `cryptoAssetId`; symbols from `CryptoProviderMapping` override else `CryptoAsset.symbol`; CryptoCompare→Binance fallback; watermark-resume + 14d overlap; decimal-string priceUsd) registered in `BackfillService` (now `[fx, stock, crypto]`). `CRYPTOCOMPARE_API_KEY` wired into `.env.example`/compose/CLAUDE.md. Code-reviewed (Opus, no blockers): shared backfill constants extracted into `asset-backfiller.interface.ts` (3-copy duplication removed; TODO item dropped); blank-mapping-symbol coalesce fix + test; multi-page CryptoCompare/Binance pagination tests added (all-zero-page heuristic judged safe, no doc needed per user). 21 new unit tests; full suite 285 green; lint/format/build green. Phase 2 backfill workers complete; off-hours/per-market scheduling is Phase 3. | Phase 2 |
| 2026-05-18 | Phase 3 (committed backend 5e81656 / root d331755): market-hours gating + scheduler split. New `market-data/market-hours.ts` (currency→coarse UTC window, unknown errs OPEN, weekends closed, midnight-wrap handled, `isForexActive`). `StockRefreshService.rebuildQueue` gates enqueue by `isStockMarketOpen` (chosen approach: single gated tick, not separate scheduler classes — user decision). `BackfillService` defers STOCK keys while US market open (off-hours placement); FX/crypto ungated. `MARKET_DATA.md` updated (gating + backfill topology). Code-reviewed (Opus): **HIGH fixed in place** — STOCK defer moved from an in-loop skip to the claim `where` (`assetClass: { not: STOCK }`); the in-loop skip would have let deferred STOCK rows (oldest `updatedAt`) re-fill the bounded 25-row batch every tick and starve FX/CRYPTO for the whole US session. Added mixed-batch regression test (FX still drains while US open). Midnight-wrap + unmapped-currency-no-regression verified correct by review. 8 new unit tests; full suite 293 green; lint/format/build green. | Phase 3 |
| 2026-05-18 | Phase 4 (staged, awaiting review/commit): split-aware replay. `pnl-calculator` `applySplitToPnl` (qty ×ratio, totalCost unchanged → avg ÷ratio, realised P&L untouched) + `applyEventToPnl` dispatch; `CalcSplit`/`CalcEvent` types; adapter `toCalcSplit` + `mergeEvents` (date asc, SPLIT before same-day txns, createdAt tiebreak). `position-hooks.recomputePositionDenormalized` now folds the merged txn+split stream (splits queried only for STOCK, matched on `canonicalSymbol ?? ticker`). New trigger: `StockBackfiller.recomputeAffectedPositions` recomputes open positions after a split upsert (per-position `$transaction`, best-effort, logged). Code-reviewed (Opus, no blockers): split math + canonicalSymbol key-parity verified correct. Added before commit: same-day split+SELL regression test (realised 350, design §6.1 same-day-ordering note added), commutativity comment on the same-day-split tiebreak, recompute-trigger tests; plus a SELL-then-later-split test and a §6.1 doc note clarifying split-first is the market mechanic, not a tie-break assumption. Then per user layering concern: **decoupled the split→recompute trigger via `@nestjs/event-emitter`** — `historical-data` emits `historical.split.ingested`, new `portfolio/SplitIngestionListener` consumes; `historical-data` no longer imports `portfolio` (dependency now points the correct way). New `historical-data/events.ts` contract; `EventEmitterModule.forRoot()` in AppModule; recompute-trigger tests moved to a listener spec. Re-reviewed (Opus): decoupling verified correct (zero historical-data→portfolio imports, no cycle, self-heal claim verified true); HIGH fixed — listener body fully wrapped (emitter does not await async `@OnEvent`, so an unguarded pre-loop `findMany` rejection would be an unhandled rejection) + rejection test added. 23 new unit tests; full suite 313 green; lint/format/build green. | Phase 4 |
