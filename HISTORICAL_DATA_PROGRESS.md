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

- **Phase in progress:** Phase 6 (Phases 0–5 committed; sub-commit 1
  `ytdReturn` committed `4add191`/`52aeae0`; sub-commit 2 — dashboard return
  metrics + KPI-card rework + stub-chart removal — **staged, awaiting
  review/commit**; sub-commit 3 — YTD date-FX bug fix + de-annualised-XIRR
  redefinition (Method A; Modified Dietz Method B was implemented
  transiently then replaced per user preference) — also **staged, awaiting
  review/commit**, see below)
- **Next action:** PAUSE — sub-commits 2 + 3 staged together. Sub-commit 2
  adds the 3 supplementary metrics + the 4-card layout (no `ytdSimpleReturn`).
  **Sub-commit 3 fixes a real bug the user spotted in production data** —
  `ytdPnl` was 219K vs an expected ~250K because YTD external flows were
  valued at TODAY's FX rate while the prior-year-end opening NAV uses
  date-FX; that mismatch was stripping real FX P&L on deposited capital out
  of the metric. Fix: new `NavHistoryService.ytdExternalFlowsInBase` resolves
  each flow against `fx_rate_history` via the same `convertToBaseUsdPivot`
  helper the daily sweep uses (single source of truth). Missing historical
  FX ⇒ "0" fallback (never fabricated). In the same sub-commit, the user
  also flagged that `ytdReturn` of 18.77% (annualised) made no sense for a
  ~5-month account with a true ~7.6% gain — annualised XIRR was the wrong
  metric. After a further user note ("absolute portfolio return, money-
  weighted, no annualisation distortion, no late-cash-flow dilution; Method
  A — de-annualised XIRR — preferred over Method B — Modified Dietz") both
  YTD and lifetime metrics were settled on **Method A**: standard
  `calculateXirr` on the period series, then return
  `(1 + r)^(daysPassed / 365) − 1` × 100. Single `deannualise` helper used
  by both `ytdReturn` (period = 1 Jan → now; series prepends opening NAV
  capital-in) and `pnlSinceInceptionReturn` (period = earliest external
  flow → now; series = lifetime D/W + terminal NAV). XIRR's exponential
  discounting handles non-late-flow-dilution natively. Solver-null + total-
  loss branches mirror the existing `resolveXirr`; one extra
  `1 + r ≤ 0` guard prevents `pow` NaN on severe solver overshoot. Method
  `ytdExternalFlowsInBase` was renamed `externalFlowsInBaseAtDateFx` (works
  for any flow list — YTD and lifetime both call it). Frontend unchanged
  (Dashboard renders the same fields; meaning corrected server-side).
  CLAUDE.md / design §6.4 / DTO all updated.
  Two Opus code-review passes during the Method B run cleaned doc stragglers
  and added edge tests (same-day-only series → "0", same-date ties combine,
  late-deposit non-dilution); the tests survived the switch to Method A
  with expectations updated where the XIRR formulation diverges
  (mid-period deposit 20% → 21% as compounding within the period is now
  captured; same-day-only inception 5% → "0" because undefined IRR is
  the honest answer when no period has elapsed). All gates green: backend
  lint0/prettier/build/jest **375**/27; web lint (0 errors, pre-existing
  warnings only)/prettier/build/vitest **153**. Awaiting explicit approval
  before commit (resume-rule 7).
  Phase 5 committed `9e35a63`; standalone fixes `a7956bf`/`ca10919` and
  sub-commit 1 `4add191`/`52aeae0` precede this. Remaining Phase 6:
  fresh-symbol priming/pending UX (§6.6); the real equity-curve chart is
  owner-led, out of this tracker.
- **Env follow-up (post-commit, non-blocking):** dev DB now runs on a
  *standalone* `timescale/timescaledb:2.17.2-pg17` container with an
  **anonymous** volume (fragile). Move dev onto the compose stack with a
  **named** volume; then prune leftovers (stopped `postgres_pg17_backup`,
  old pg17 volume `848f7e0c`, 3 stale pg16 volumes, `.db_backup/`) once the
  user confirms. Compose image already bumped to pg17 this phase.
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
- [x] Single-pass sweep service in `portfolio/` (events + days × positions):
      pure `calculators/nav-sweep.ts` (framework-free; SPLIT-before-same-day-txn
      §6.1; flat-day forward-fill; USD-pivot FX-at-date; graceful 0 on missing
      price/FX per §9.8) + `nav-history.service.ts` (loads txns/cashflows/FX/
      splits/history, builds last-known-on/before resolvers, calls the pure
      sweep). pnl = NAV − net external contribution (Σ DEPOSIT − Σ WITHDRAWAL at
      each flow's own-date FX); PROFIT/COST/trade/FX cash excluded (same split
      as live XIRR).
- [~] Index strategy: did **not** pre-add a speculative sweep index (review
      finding 2 honoured). Side effect found+fixed: `prisma migrate dev`
      drift-dropped TimescaleDB's auto-created `*_date_idx`; declared
      `@@index([date(sort: Desc)])` on the three history models (names match
      Timescale's auto index) so future migrations don't drift. `EXPLAIN
      (ANALYZE)` on a seeded DB still **deferred** — no seeded DB in local dev
      (logged below / TODO).
- [x] Redis cache per design **§6.5**: per-`(portfolioId,from,to)` serialized
      series; period options are slices; longer custom range = wider single
      sweep; 6 h TTL only bounds abandoned keys.
- [x] Cache key = `portfolioId` + window + mutation version + **fact version**,
      **full precise** (user-locked). Versions embedded in the key → automatic
      miss on any change, lazy single recompute, **no incremental splice**.
      Both DB-derived (zero write-path edits): mutation = max(updatedAt)+count
      over Transaction/Cashflow/FXConversion/Position (new `@updatedAt`
      migration); fact = backfill_state max(updatedAt)+count for the user's keys
      + corporate_actions count for the user's tickers.
- [x] `GET /portfolio/nav/history?from=&to=` → `{ data: [{date,nav,pnl}] }`
      (Decimal-as-string); `resolveRange` defaults (365 d window / today) +
      strict validation (calendar-valid date — not just regex, so a bad
      `2026-02-31` is a 400 not a 500; future `to` rejected; from≤to;
      ≤100 y guard).
- [x] Missing-data policy (user-aligned, supersedes "graceful 0"): a day with
      a held position lacking price, a missing required FX, or an unconvertible
      past contribution is **omitted (gap), never 0**; a genuinely empty day is
      a real 0. Design §6.3 / CLAUDE.md updated; memory rule saved.
- [x] Tests: pure sweep (split mid-curve, same-day split-before-sell,
      forward-fill + real-0 empty day, USD-pivot FX, crypto-USD,
      gap-on-missing-price, gap-on-missing-FX, gap-from-unconvertible-contrib,
      contribution baseline, PROFIT/COST in pnl) + service (resolveRange, cache
      hit/miss, mutation/late-split/backfill version shifts, e2e value).
      +21 tests → 334 total / 27 suites, all gates green.
- **Commit:** `feat(portfolio): historical NAV sweep endpoint`

### Phase 6 — True calendar-YTD + frontend
- [x] `ytdReturn` on `GET /portfolio/nav` (NAV@1Jan inflow + terminal NAV@now,
      reuse `calculateXirr`, `"0"`/`"-100"` fallbacks). `NavHistoryService.
      getNavOnDate` (Redis-cached single-day sweep, same mutation+fact version
      key; empty-string = §6.3 gap sentinel, distinct from real "0"); null
      opening → "0" fallback (never fabricated); zero opening (account younger
      than this year) skipped → series = intra-year flows + terminal.
      DTO + controller + CLAUDE.md updated. Code-reviewed (Opus): Should-fix
      (1-Jan double-count). Final model (per user): opening = prior-year
      31 Dec close (windowed-return baseline invariant), flows `≥ 1 Jan`, no
      special-case; invariant documented in design §6.4 + CLAUDE.md as a
      general rule for all future period returns. Second Opus review: no
      Critical; one Should-fix (no YTD `-100` total-loss test) addressed +
      a midnight-UTC hardening comment. +10 tests (6 service ytd incl.
      single-count + total-loss guards, 4 getNavOnDate); 354 / 27 suites.
      **Committed (see session log).**
- [x] **Dashboard KPI cards reworked (replaces the equity-curve chart task —
      owner redesigning the real chart separately; old stub chart deleted).**
      New `GET /portfolio/nav` metrics (all base-ccy, "0" fallbacks, never
      fabricated): `ytdPnl` = (NAV − priorYearEndNAV) − net YTD deposits/
      withdrawals (only complete period-P&L form; the − flows term removes
      capital — never P&L); `pnlSinceInceptionReturn` = totalPnl ÷ net
      lifetime contributions (simple); `exposurePercent` = marketExposure ÷
      NAV. The drafted `ytdSimpleReturn` (P&L ÷ capital) was **rejected by
      the user and removed** — meaningless with mid-year contributions; the
      money-weighted `ytdReturn` (sub-commit 1) is the YTD %. Frontend
      types/parsers updated; Dashboard 4 cards **NAV · P&L-since-inception
      (totalPnl + pnlSinceInceptionReturn) · YTD (ytdPnl + ytdReturn) ·
      Exposure (exposurePercent + value/cash)**; stub LineChart + fake data
      removed; Exposure-by-Tag pie kept; i18n en+zh-TW (unused
      `annualised`/`xirr` keys removed); responsive preserved.
- [ ] ~~Equity-curve chart~~ — **dropped from scope** (owner redesigning the
      real chart later; do not re-add a stub).
- [ ] Fix / re-label `projectedAnnualReturn` card per `TODO.md` note
      (superseded — the projectedAnnualReturn card was removed; the TODO.md
      label-limitation note can be closed when the user confirms)
- [ ] Fresh-symbol priming & pending UX (design **§6.6**, user-locked):
      (a) prioritized queue-jumping async backfill of the displayed window on a
      new key, bypassing the STOCK off-hours gate (needs a queue priority
      concept); (b) `GET /portfolio/nav/history` returns additive
      `pending: [{ key, since }]`; (c) frontend shows "building history…" for
      pending keys instead of a blank curve; (d) best-effort short-timeout
      synchronous warm-up on create that NEVER fails the request / surfaces
      provider errors. Invariant: write path never hard-depends on a provider;
      missing-data still gaps, never 0.
- [ ] i18n `en` + `zh-TW`; responsive / mobile
- **Commits:**
  `feat(portfolio): true calendar-YTD return` ·
  `feat(portfolio): dashboard return metrics (ytdPnl, inception %, exposure %)` ·
  `feat(web): rework dashboard KPI cards; remove stub chart`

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
| 2026-05-18 | Phase 4 (committed backend 7967f7b / root 0783b60): split-aware replay. `pnl-calculator` `applySplitToPnl` (qty ×ratio, totalCost unchanged → avg ÷ratio, realised P&L untouched) + `applyEventToPnl` dispatch; `CalcSplit`/`CalcEvent` types; adapter `toCalcSplit` + `mergeEvents` (date asc, SPLIT before same-day txns, createdAt tiebreak). `position-hooks.recomputePositionDenormalized` now folds the merged txn+split stream (splits queried only for STOCK, matched on `canonicalSymbol ?? ticker`). New trigger: `StockBackfiller.recomputeAffectedPositions` recomputes open positions after a split upsert (per-position `$transaction`, best-effort, logged). Code-reviewed (Opus, no blockers): split math + canonicalSymbol key-parity verified correct. Added before commit: same-day split+SELL regression test (realised 350, design §6.1 same-day-ordering note added), commutativity comment on the same-day-split tiebreak, recompute-trigger tests; plus a SELL-then-later-split test and a §6.1 doc note clarifying split-first is the market mechanic, not a tie-break assumption. Then per user layering concern: **decoupled the split→recompute trigger via `@nestjs/event-emitter`** — `historical-data` emits `historical.split.ingested`, new `portfolio/SplitIngestionListener` consumes; `historical-data` no longer imports `portfolio` (dependency now points the correct way). New `historical-data/events.ts` contract; `EventEmitterModule.forRoot()` in AppModule; recompute-trigger tests moved to a listener spec. Re-reviewed (Opus): decoupling verified correct (zero historical-data→portfolio imports, no cycle, self-heal claim verified true); HIGH fixed — listener body fully wrapped (emitter does not await async `@OnEvent`, so an unguarded pre-loop `findMany` rejection would be an unhandled rejection) + rejection test added. 23 new unit tests; full suite 313 green; lint/format/build green. | Phase 4 |
| 2026-05-19 | Phase 6 sub-commit 1 (staged, awaiting review/commit): backend true calendar-YTD. `NavHistoryService.getNavOnDate(portfolioId, day)` — version-cached (`navday:` key reusing the Phase-5 mutation+fact version scheme so it auto-invalidates with zero write-path edits) single-day sweep; returns `Decimal | null`, Redis empty-string sentinel encodes a §6.3 gap (distinct from a real "0" which serializes non-empty). `getPortfolioMetrics` adds `ytdReturn`: opening NAV @ **prior year's 31 Dec close** (negated, capital-in, dated at the 1 Jan boundary) → this-year external flows (`date ≥ 1 Jan`) → live terminal NAV @ now, via the existing `resolveXirr` (shares "0"/"-100" fallbacks); `null` opening → "0" (never fabricated, per never-display-incorrect-data); zero opening (sub-1-year account) skipped → series = intra-year flows + terminal. `PortfolioMetrics` type + controller + `PortfolioNavResponseDto` + CLAUDE.md (domain concept + read-path line) updated. Code-reviewed (Opus, one Should-fix — 1-Jan double-count): initial fix was a `≥ 2 Jan` cutoff; per user feedback this was replaced with the structurally-correct model — opening snapshot = the prior year's 31 Dec close, which holds zero current-year events, so flows are `≥ 1 Jan` with no special-case and the double-count is impossible by construction. The general **windowed-return baseline invariant** (baseline on the close of the day *before* any window — a `getNavOnDate(D)` sweep folds all events ≤ D, so the window's first day double-counts its own flows; binds every future period return, e.g. 14-day → day −15) was written into design §6.4 + CLAUDE.md. #2 hot-path post-write cold-sweep latency caveat documented in code + design §6.4. Second Opus code review (post-rework): no Critical; one Should-fix — DTO/docs promised a `-100` YTD fallback with no test — addressed with a total-loss test; #1 midnight-UTC ISO-slice hardening comment added. +10 tests (6 service: gap-fallback, mature-account growth, zero-opening-skip == xirr, pre-year-flow-excluded, 1-Jan single-count guard, total-loss `-100`; 4 getNavOnDate: real-0 cache, gap sentinel, cached-decimal no-recompute, cached-gap no-recompute) → 354 / 27 suites; lint 0 / prettier / build green. Context: Phase 5 was committed `9e35a63`; two standalone bug fixes followed (`a7956bf` off-hours price disappearance, `ca10919` backfill PG 42804 numeric cast). | Phase 6 |
| 2026-05-18 | Phase 5 (committed backend `9e35a63` / root pointer): historical NAV sweep + endpoint. **Env unblock first:** local DB was bare `postgres:17` (couldn't author the migration — Timescale shadow-replay fails on bare PG, resume-note 6). Recovered after an accidental container drop (data was safe in anon volume `848f7e0c`), then dumped pg17 → restored into `timescale/timescaledb:2.17.2-pg17` (same major, no downgrade) → `migrate deploy` applied the pending hypertable migration; dev is now on Timescale (resume-note 6 satisfied), data intact (67 pos/114 txn), backups kept (container `postgres_pg17_backup`, volume `848f7e0c`, `.db_backup/` git-ignored). **Code:** pure `calculators/nav-sweep.ts` + `nav-history.service.ts` + `GET /portfolio/nav/history` + `NavHistory*Dto`; `@updatedAt` migration on Transaction/Cashflow/FXConversion/Position (DB-derived precise mutation version, user-locked full-precise); fact version from backfill_state + corporate_actions. Fixed: Prisma↔Timescale drift (declared `@@index([date(sort: Desc)])` on the 3 history models so `migrate dev` stops drift-dropping Timescale's auto `*_date_idx`); latent Phase-4 clean-build TS1272 in `split-ingestion.listener.ts` (`import type`). +19 tests → 332 / 27 suites; lint 0 / prettier / build green. PAUSED for `/code-review` + approval before commit. | Phase 5 |
