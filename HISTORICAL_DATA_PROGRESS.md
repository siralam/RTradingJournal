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

- **Phase in progress:** ✅ **Feature COMPLETE** — Phases 0–7 all
  committed. Backend on `9b3369c` (sub-commit 5c); root on `b14241f`
  (Phase 7 docs). Final test count: backend **403** / 27 suites, lint 0,
  prettier, build all green.
- **Next action:** Nothing required for this feature. Push when ready
  (10 unpushed root commits, 9 backend, 0 web — web's last commit
  `8d10c9f` was already pushed during sub-commit 2+3 / Phase 6).
  Remaining follow-ups in `TODO.md` (per-user timezone P1, backfill-
  hardening P3 list, SPY-YTD card) are independent work items, NOT
  blockers on closing this feature.
- **Sub-commit history:**
  - Sub-commit 1 `4add191` + root `52aeae0` — true calendar-YTD `ytdReturn`
    (opening NAV @ prior-year 31 Dec close, windowed-return baseline
    invariant documented in design §6.4 + CLAUDE.md).
  - Sub-commits 2+3 (bundled) `4f556e9` (backend) + `8d10c9f` (web) + root
    `10f0a9e` — dashboard 4-card rework (NAV · P&L since inception · YTD ·
    Exposure; stub equity-curve chart deleted); the YTD date-FX production
    bug fix (`NavHistoryService.externalFlowsInBaseAtDateFx` over
    `fx_rate_history` via the shared `convertToBaseUsdPivot` helper, gap → "0");
    de-annualised-XIRR Method A redefinition of `ytdReturn` AND
    `pnlSinceInceptionReturn` (standard XIRR → `(1+r)^(daysPassed/365)−1` × 100;
    XIRR's exponential discounting handles late-flow non-dilution natively).
  - Sub-commit 4 (this commit): `totalPnl` NAV-identity rewrite. Triggered
    by user debugging: even with all transactions nominally in 2026,
    `totalPnl` and `ytdPnl` still differed (294K vs 263K HKD). Root cause:
    the old per-event `totalPnl` = `Σ position.totalPnl × FX_today + Σ
    (PROFIT − COST) × FX_today` structurally missed FX-revaluation P&L on
    foreign cash balances (e.g. holding negative USD balance against an HKD
    base while USD/HKD drifts — a real economic loss/gain reflected in NAV
    but invisible to per-event accumulation). Replaced with the same
    NAV-identity form `ytdPnl` already uses, just over the lifetime window:
    `nav − lifetimeFlows.total` (where `lifetimeFlows.total` is the signed
    sum of every lifetime DEPOSIT/WITHDRAWAL at each flow's own-date FX).
    PROFIT/COST need no explicit term — the cash-effect write-hooks already
    moved them into Balance → NAV. In single-currency portfolios the two
    formulas agree; in multi-currency the new form captures real FX
    revaluation. Removed `closedSums` Prisma query, `closedPnlInBase`,
    `openPnlInBase`, `profitCostAdjustment` accumulator; narrowed the
    `cashflow.findMany` WHERE to `['DEPOSIT','WITHDRAWAL']`. DTO description
    + CLAUDE.md + this tracker + design §6.4 dashboard-cards bullet
    rewritten for consistency.
  - Sub-commit 4 also documents a P1 in `TODO.md`: **per-user timezone
    + tz-aware date-window metrics**. Picker creates `Date` at local
    midnight → `toISOString()` shifts to UTC, so a HK "1 Jan 2026" entry
    stores as `2025-12-31T16:00:00Z` and fails the `f.date >= jan1_UTC`
    test even though the user thinks of it as YTD. The 31K residual gap
    after this commit comes from price moves on the boundary day — a real
    bug, deliberately deferred to its own P1 work item (industry-standard
    fix: `UserSettings.timezone` IANA name + `zonedTimeToUtc` for window
    boundaries + tz-aware sweep `isoDay` formatter). Not addressed in
    sub-commit 4 — flagged for the next focused effort.
  - Sub-commit 4 tests (+7): `totalPnl` NAV-identity happy path; `totalPnl`
    gap fallback; defensive filter on `lifetimeExternalFlows`; `totalPnl ≡
    ytdPnl` consistency identity (locks the invariant that motivated the
    rewrite and would have failed-loudly on the timezone bug as soon as a
    boundary-day flow appeared); `totalPnl ≡ ytdPnl` multi-currency variant
    (proves the identity also holds through the date-FX code path);
    PROFIT/COST absorption (with `expect(externalFlowsInBaseAtDateFx)
    .toHaveBeenCalledWith(..., [only-the-DEPOSIT])` so the filter is a
    tested contract); PROFIT/COST-only-no-deposits (locks the empty-flows
    fast path → `totalPnl = nav`); BUY+SELL cash-effect-and-NAV sweep test
    (5-day fixture: deposit → BUY 10@$100 → price up to $150 → SELL 5@$150
    → flat, verifies NAV-neutral SELL); FX-conversion sweep test (HKD-base:
    deposit HKD → FX-convert HKD→USD → BUY USD stock → price tick).
  - Opus code review (sub-commit 4): no Critical/Should-fix; 4 cheap
    nice-to-haves all addressed in the same commit (stale `pnlSince
    InceptionReturn = totalPnl ÷ contributions` text in design §8 + this
    tracker; PROFIT-only-no-deposits test; tightened PROFIT/COST absorption
    assertion; multi-currency consistency-identity variant). Verified-good
    list confirmed the signed-flow convention, FX-scope coverage, no stale
    `profitCostAdjustment` references anywhere, DTO description
    completeness, and the end-to-end fixture's 1226 derivation.
  - All gates green: backend lint 0 / prettier / build / jest **382**/27.
    Frontend untouched (the metric is server-side; client already renders
    the same fields verbatim).
  - Sub-commit 5a `c8b2776` (backend) — §6.6 part 2: additive
    `pending: [{ key, since }]` field on `GET /portfolio/nav/history`. New
    `NavHistoryService.getPendingBackfills(portfolioId)` aggregates
    `backfill_state` rows for the portfolio's dependent keys whose status
    is PENDING or IN_PROGRESS. Controller `Promise.all`'s it alongside
    `getNavHistory`. +4 tests → 386/27. Two latent gaps documented as
    follow-ups in `TODO.md` (`factVersion` doesn't include base currency;
    stale `IN_PROGRESS` rows surface with hour-old `since`). Frontend
    untouched — API field is ready for the chart whenever it lands.
- **Remaining Phase 6:** §6.6 parts (a) and (d) — sub-commit 5b
  (prime-on-create with BackfillOptions arg + STOCK off-hours bypass for
  new keys) and 5c (best-effort sync warm-up). The real equity-curve chart
  is owner-led, out of this tracker.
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
      withdrawals at date-FX (only complete period-P&L form; the − flows
      term removes capital — never P&L); `pnlSinceInceptionReturn` = lifetime
      de-annualised XIRR (Method A, §6.4 — money-weighted, non-annualised);
      `exposurePercent` = marketExposure ÷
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
      (a) prioritized queue-jumping async backfill on a new key, bypassing
      the STOCK off-hours gate — **DONE (sub-commit 5b, staged)**. New
      `BackfillService.primeKey(assetClass, key)`: idempotent enqueue (one
      `createMany skipDuplicates`) on the critical path of the mutation;
      provider fetch fire-and-forget via private `dispatchPrime` which
      reuses the existing `processKey` path. **Off-hours gate is bypassed
      by construction**: the gate lives in `processBatch`'s claim query
      (which `processKey` never sees), so a STOCK key primed during US
      market hours is fetched immediately. Hooked into
      `PositionsService.create` for STOCK (`canonicalSymbol ?? ticker`),
      CRYPTO (`cryptoAssetId`), and FX (position currency when non-USD).
      Prime errors are **swallowed** by `PositionsService` so the create
      response NEVER fails on a backfill hiccup (§6.6 invariant — the
      unprimed key drops back to the regular 6 h tick). +9 tests
      (BackfillService primeKey × 4: enqueue-then-dispatch with off-hours
      bypass / already-tracked skip / asset-class routing / dispatch error
      swallowed; PositionsService × 5: STOCK prime by canonicalSymbol /
      canonicalSymbol fallback / STOCK + non-USD FX prime / CRYPTO prime
      no STOCK / primeKey error swallowed). Cashflow / FX-conversion
      prime hooks deferred to follow-up TODO (only positions are in scope
      per §6.6; cashflow-introduced new currency falls back to 6 h tick).
      Window-hint approach (BackfillOptions `recentWindowDays`) was
      considered but **deferred along with backward-resume** — the
      existing backfillers do a full-range fetch on first call, and
      windowing without backward-resume would regress vs current behaviour;
      tracked under the existing P3 "Backwards pagination resume" TODO.
      (b) **DONE (sub-commit 5a, staged)**
      `GET /portfolio/nav/history` returns additive `pending: [{ key, since }]`
      — `NavHistoryService.getPendingBackfills(portfolioId)` aggregates
      `backfill_state` rows for the portfolio's dependent keys (positions'
      canonicalSymbol/ticker, crypto-id, every position currency, plus the
      portfolio base currency when non-USD) whose status is PENDING or
      IN_PROGRESS; controller `Promise.all`'s it next to `getNavHistory`,
      response shape additive (non-breaking). +4 tests; 386/27.
      (c) frontend shows "building history…" for pending keys instead of a
      blank curve — **deferred** with the equity-curve chart (owner is
      designing the real chart; the API field is shipped ready for the
      consumer); (d) best-effort short-timeout synchronous warm-up on create
      that NEVER fails the request / surfaces provider errors — **sub-commit
      5c**. Invariant: write path never hard-depends on a provider;
      missing-data still gaps, never 0.
- [ ] i18n `en` + `zh-TW`; responsive / mobile
- **Commits:**
  `feat(portfolio): true calendar-YTD return` ·
  `feat(portfolio): dashboard return metrics (ytdPnl, inception %, exposure %)` ·
  `feat(web): rework dashboard KPI cards; remove stub chart`

### Phase 7 — Docs & cleanup
- [x] `CLAUDE.md`: `historical-data/` module mentioned in Backend section;
      pointer to `DECISIONS.md` added; inline TimescaleDB hypertable
      caveat and inline deploy caveats (a)/(b)/(c)/(d) removed and
      relocated (caveat → `DECISIONS.md` ADR-16; deploy caveats (a)+(b)
      → `DEPLOY.md`; build-determinism (c)+(d) → `DECISIONS.md` ADR-17).
      Domain Entities table intentionally NOT extended with the five
      historical-data tables — per user direction, CLAUDE.md announces
      existence and location, not implementation detail. Env vars
      already present from earlier phases.
- [x] `MARKET_DATA.md`: "Historical backfill worker" section rewritten —
      dropped the stale "populate-only" claim, added preemptive FX
      (ADR-05), prime-on-create (ADR-11), `pending` indicator (ADR-06),
      decimal-string carry-through (ADR-15), single-instance claim
      (ADR-10), split-aware recompute (ADR-14), Yahoo `chart` provider
      choice (ADR-13). Each ADR cross-reference is one line.
- [x] `DEPLOY.md`: absorbed deploy caveats (a) (NODE_ENV=production
      disables Swagger) and (b) (URL-safe `POSTGRES_PASSWORD`); added
      "Hypertable restore" note in step 7 explaining the
      `timescaledb_pre_restore()` / `_post_restore()` bracketing for
      the manual `pg_dump` workflow (with a pointer to
      `HISTORICAL_DATA_SEED.md` for the full procedure).
- [x] `HISTORICAL_DATA_SEED.md` `--table` list verified against the
      final Prisma schema (stock_price_history, crypto_price_history,
      fx_rate_history, corporate_actions, backfill_state — all match).
- [x] `TODO.md`: removed the pre-design "Time-series storage" entry
      (shipped); removed the "True calendar-YTD" SHIPPED entry; added
      a concise "SPY YTD comparison" entry as the remaining unblocked
      follow-up.
- [x] §9 limitations: verified each item is documented where the code
      lives (`market-hours.ts`, `stock-backfiller.ts`,
      `asset-backfiller.interface.ts`, `crypto-backfiller.ts`,
      `backfill.service.ts`).
- [x] New `DECISIONS.md` (19 ADR entries; ADR-13a + ADR-13b added in
      the post-review pass for single-pass NAV sweep and Redis fact-version
      cache-key composition) created at root as the canonical index for
      non-obvious, hard-to-reverse technical decisions. CLAUDE.md points
      readers at it; subsequent docs cross-reference specific ADRs by
      number. The pattern is "CLAUDE.md announces existence and location;
      persistent docs hold the detail".
- [x] No submodule changes; single root commit.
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
| 2026-05-19 | Phase 6 sub-commit 1 (committed backend `4add191` / root `52aeae0`): true calendar-YTD `ytdReturn`. See prior session log row for full detail — re-tagged here to reflect committed status (the original "staged, awaiting review/commit" wording was stale once the commit landed). | Phase 6 |
| 2026-05-19 | Phase 6 sub-commits 2 + 3 (bundled, committed backend `4f556e9` / web `8d10c9f` / root `10f0a9e`): dashboard 4-card rework (NAV · P&L since inception · YTD · Exposure; stub equity-curve chart deleted; `ytdSimpleReturn` draft rejected by user and removed) + the YTD date-FX production bug fix the user spotted (`ytdPnl` 219K vs ~250K expected: external flows were valued at TODAYs FX while opening NAV used date-FX → real FX P&L on deposited capital was being stripped out) via new `NavHistoryService.externalFlowsInBaseAtDateFx` over `fx_rate_history` (same `convertToBaseUsdPivot` helper the daily sweep uses, single source of truth, gap → "0") + de-annualised-XIRR **Method A** redefinition of `ytdReturn` AND `pnlSinceInceptionReturn` (`(1+r)^(daysPassed/365) − 1` × 100; Modified Dietz Method B was implemented transiently then replaced per user preference). Method `ytdExternalFlowsInBase` renamed `externalFlowsInBaseAtDateFx` (used by both YTD and lifetime callers). Per-scope gap independence: a missing 2018 EUR rate gaps only inception, not YTD. Code review (Opus, two passes): no Critical; doc stragglers + a same-day-only-series → "0" edge test + mid-period 20→21% expectation adjustment after the Method A switch (Method A captures intra-period compounding). 375/27. | Phase 6 |
| 2026-05-20 | Phase 6 sub-commit 4 (committed backend `b8342b1` / root pointer follows): `totalPnl` NAV-identity rewrite. **User-driven debugging session**: even after every transaction was nominally in 2026, `totalPnl` and `ytdPnl` still differed (294K vs 263K HKD). Two issues uncovered: (1) **structural** — the old per-event `totalPnl` was incomplete in multi-currency portfolios (worked case: holding a negative USD balance against an HKD base while USD/HKD drifts; real economic P&L lives in NAV but the per-event sum missed it). Replaced with `nav − lifetimeFlows.total` — same NAV-identity shape as `ytdPnl`, just over the lifetime window. PROFIT/COST need no explicit term (cash-effect hooks already moved them into Balance → NAV). Removed dead `closedSums` query + `closedPnlInBase` + `openPnlInBase` + `profitCostAdjustment`; narrowed `cashflow.findMany` to `[DEPOSIT,WITHDRAWAL]`. DTO + CLAUDE.md + design §8 + this tracker rewritten. (2) **timezone bug** (deliberately deferred to a new P1 in `TODO.md`): picker creates `Date` at local midnight → `toISOString()` shifts to UTC; HK "1 Jan 2026" stores as `2025-12-31T16:00:00Z`. The 31K residual after this commit is the price action on the boundary day getting bucketed into `openingNav` (pre-YTD) instead of YTD. Industry-standard fix: `UserSettings.timezone` IANA + `zonedTimeToUtc` for window boundaries + tz-aware sweep `isoDay`. Code review (Opus, no Critical / Should-fix; 4 nice-to-haves all batched into the same commit): stale `pnlSinceInceptionReturn = totalPnl ÷ contributions` text fixed in design §8 + this tracker; PROFIT/COST-only-no-deposits test added; PROFIT/COST absorption test tightened with `toHaveBeenCalledWith` assertion on the filter; `totalPnl ≡ ytdPnl` consistency-identity test added in single-ccy AND multi-currency variant (locks the invariant that motivated the rewrite — would have failed-loudly on the timezone bug as soon as a boundary-day flow appeared); BUY+SELL cash-effect-and-NAV sweep test; FX-conversion (HKD→USD → BUY USD stock) sweep test. +7 tests → **382**/27; backend lint 0 / prettier / build green. Frontend untouched. | Phase 6 |
| 2026-05-22 | Phase 6 sub-commit 5a (committed backend `c8b2776` / root pointer follows): §6.6 part 2 — additive `pending: [{ key, since }]` field on `GET /portfolio/nav/history`. New `NavHistoryService.getPendingBackfills(portfolioId)` aggregates `backfill_state` rows for the portfolio's dependent keys (via existing `collectFactKeys` — positions' canonicalSymbol/ticker, crypto-id, position currencies — plus portfolio base currency when non-USD; the base-currency add is intentionally kept out of `collectFactKeys` to preserve the cache-hit-no-extra-DB invariant on `getNavHistory` / `getNavOnDate` fast paths) whose status is PENDING or IN_PROGRESS, returns `{ key, since: updatedAt.toISOString() }` ordered `updatedAt asc`. Controller `Promise.all`'s `getNavHistory` + `getPendingBackfills`; response additive, non-breaking. New `PendingBackfillDto` + `pending: PendingBackfillDto[]` on `NavHistoryResponseDto`. CLAUDE.md read-path line updated. Frontend untouched (no consumer yet — chart owner-led). Code review (Opus, no Critical/Should-fix): 2 nice-to-haves batched in (orderBy `{ updatedAt: 'asc' }` contract assertion in test; editorializing comment removed); 1 nice-to-have skipped (controller spec — no precedent in codebase, reviewer marked optional); 2 followups added to TODO.md (latent `factVersion` base-currency cache-key gap; stale `IN_PROGRESS` rows surfacing with hour-old `since`); 5b checklist note added (create-path hook must write the PENDING `backfill_state` row before the response returns so the next `nav/history` observes it). +4 tests → **386**/27; backend lint 0 / prettier / build green. | Phase 6 |
| 2026-05-22 | Phase 6 sub-commit 5b (committed backend `112e0c6` / root pointer follows): §6.6 part 1 — `BackfillService.primeKey(assetClass, key)` (idempotent `createMany skipDuplicates` enqueue on the critical path; fire-and-forget dispatch via private `dispatchPrime` reusing existing `processKey`; off-hours STOCK gate bypassed by construction since the gate lives only in `processBatch`'s claim query). `PositionsService.create` hooks via `Promise.allSettled([primeKey for STOCK/CRYPTO, primeKey for FX when non-USD])`; errors swallowed at `logger.error` (§6.6 invariant — position already persisted, must never fail the create). Defence in depth: 3 layers of unhandled-rejection guards (caller `.catch`, `dispatchPrime` outer try/catch, `processKey`'s own try/catch); pinned by a new test where even processKey's catch-path update rejects. Scope reductions (both documented as P3 follow-ups in TODO.md): (1) BackfillOptions `recentWindowDays` window-hint deferred along with the existing P3 backward-resume TODO — without backward-resume, windowing regresses deep history; (2) cashflow/FX-conversion create-path hooks deferred — §6.6 explicitly lists positions; deposit-only-then-FX-convert workflow falls back to 6 h tick + the upcoming 5c sync warm-up. Code review (Opus, no Critical/Should-fix): all 5 nice-to-haves applied (Promise.allSettled for independent branches, error log level upgrade, USD-by-convention crypto comment, off-hours-bypass test proxy verified, defence-in-depth update-also-rejects test). +10 tests (5 BackfillService + 5 PositionsService) → **396**/27; backend lint 0 / prettier / build green. Frontend untouched. | Phase 6 |
| 2026-05-22 | Phase 6 sub-commit 5b' (committed backend `a94ea81` / root pointer follows): **FX preemptive coverage** (user-driven design refinement on top of 5b). `FxBackfiller.discoverKeys` was a 5-table demand-driven scan for distinct in-use currencies; now returns the full `SUPPORTED_CURRENCIES \ {USD}` set unconditionally. Eliminates the "first cashflow in a never-used currency waits 6 h" gap entirely — every supported currency's FX history is populated by the regular tick from first deploy. The cashflow / FX-conversion create-path priming TODO added in 5b is dropped (no longer applicable). Storage cost ~200 KB compressed per deploy; provider load = 7 Frankfurter calls (no API key, no rate limit, all 8 SUPPORTED_CURRENCIES entries are ECB-published). `PositionsService.primeBackfillForPosition` simplified: FX branch removed, `Promise.allSettled` wrapper no longer needed (at most one branch — STOCK xor CRYPTO — fires). Edge case acknowledged in code: a non-USD STOCK created in the first ~30 s after boot is gapped briefly and surfaces in the §6.6-part-2 `pending` field; accepted. Docs: HISTORICAL_DATA_DESIGN.md §3 (fx_rate_history) + §6.6 part 1 record the preemptive-FX decision; CLAUDE.md env-var note marks ALPHA_VANTAGE_API_KEY as currently dormant; SUPPORTED_CURRENCIES gains a "must be Frankfurter-supported" constraint in its doc-block. Code review (Opus, no Critical/Should-fix): all 5 nice-to-haves applied (dropped .toUpperCase no-op, edge-case comment, constant doc-block warning, design-doc cross-references, CLAUDE.md env-var clarification). Net +1 test → **397**/27; backend lint 0 / prettier / build green. | Phase 6 |
| 2026-05-22 | Phase 6 sub-commit 5c (committed backend `9b3369c` / root `b2990fd`): §6.6 part 3 — best-effort synchronous warm-up. `BackfillService.primeKey` now accepts `{ syncTimeoutMs }`; when set, races the existing fire-and-forget `dispatchPrime` against a `setTimeout` budget via `Promise.race`. Win → returns `{ enqueued: true, warmedSync: true }`, equity curve populated before the caller returns. Loss → returns `{ warmedSync: false }`, dispatch keeps running in the background (the existing `dispatchPrime` outer try/catch already guarantees no unhandled rejection escapes). Latency upper bound: `syncTimeoutMs` exactly — `setTimeout` handle is cleared on win, the lingering dispatch promise is unawaited. Default `PRIME_SYNC_TIMEOUT_MS = 3000` ms exported from `backfill.service.ts`; `PositionsService.primeBackfillForPosition` passes it for STOCK and CRYPTO (FX is preemptive per 5b'). Tests: warmedSync=true on prompt resolution; warmedSync=false + elapsed < 10× budget when dispatch outlasts the timeout (lingering promise resolved at teardown to keep jest tidy); omitted `syncTimeoutMs` preserves pure 5b fire-and-forget behaviour; idempotent-skip path returns inside ms even with a 10 s warm-up budget; NaN / non-finite `syncTimeoutMs` is treated as warm-up disabled; existing 5b tests updated for the new return shape `{ enqueued, warmedSync }`; PositionsService test asserts a strictly-positive `syncTimeoutMs` is passed on BOTH the STOCK and CRYPTO branches. Design §6.6 part 3 updated from "decision" to "implemented" with the race / budget mechanics. Code review (Opus, no Critical): 2 Should-fix applied — (1) explicit value-flow race (`Promise.race` returns `'warmed' | 'timeout'` tag instead of a shared-mutable closure flag — eliminates a load-bearing-subtle microtask-ordering assumption); (2) defensive `.catch(() => {})` on the tracked dispatch promise so a future refactor of `dispatchPrime` that lets a throw escape cannot turn a timeout-loser into an unhandled rejection — paired with a `Number.isFinite && > 0` guard on `syncTimeoutMs` so NaN does not silently degrade to ~1 ms. Plus 2 cheap test additions noted above. +6 tests → **403**/27; backend lint 0 / prettier / build green. Frontend untouched. | Phase 6 |
| 2026-05-22 | Phase 7 (staged, single root commit; no submodule changes): docs cleanup. Created new `DECISIONS.md` at root — 17 ADR entries indexing every non-obvious, hard-to-reverse decision taken across this feature and the broader project (windowed-return baseline, Method A XIRR, NAV-identity totalPnl, date-FX flows, preemptive FX backfill, gap-never-fabricate-0, PROFIT/COST P&L semantics, decimal end-to-end, soft-delete, single-instance backfill claim, sync warm-up, TimescaleDB-on-Postgres, Yahoo `chart` provider choice, event-emitter decoupling, decimal-string provider carry, hypertable index drift, build determinism). Slimmed `CLAUDE.md` per user direction — the principle is "CLAUDE.md announces existence and location; persistent docs hold the detail": added a `historical-data/` module mention pointing at `HISTORICAL_DATA_DESIGN.md`, added a pointer to the new `DECISIONS.md`, REMOVED the inline TimescaleDB Prisma↔hypertable caveat (relocated to ADR-16), REMOVED the inline (a)/(b)/(c)/(d) deploy-caveats block (operational caveats (a)+(b) moved to `DEPLOY.md`, build-determinism (c)+(d) to ADR-17). Did NOT add the five historical-data entities to the Domain Entities table per user direction — too granular for CLAUDE.md. Rewrote `MARKET_DATA.md` "Historical backfill worker" section: dropped the stale "populate-only" claim (the read path now consumes it via `GET /portfolio/nav/history`, `ytdReturn` opening NAV, and date-FX flow conversion), documented preemptive FX, prime-on-create, `pending` indicator, decimal-string carry, single-instance claim, split-aware recompute, off-hours placement, and the Yahoo `chart` provider choice — each with a one-line cross-reference to the relevant ADR. Updated `DEPLOY.md` to absorb the deploy caveats moved out of CLAUDE.md (Swagger-disabled-in-production note added before health-check section; URL-safe-password note now includes the "do not change after first boot" warning), and added a "Hypertable restore" subsection in step 7 explaining the `timescaledb_pre_restore()` / `_post_restore()` bracketing required for the manual `pg_dump` backup. Cleaned `TODO.md`: removed the pre-design "Time-series storage" entry (shipped); removed the "True calendar-YTD" SHIPPED entry; replaced with a concise "SPY YTD comparison" entry as the remaining unblocked follow-up. Verified `HISTORICAL_DATA_SEED.md` `--table` list against the final Prisma schema (all 5 names match: `stock_price_history`, `crypto_price_history`, `fx_rate_history`, `corporate_actions`, `backfill_state`). Verified each §9 limitation in the design doc is documented where the code actually lives (`market-hours.ts`, `stock-backfiller.ts`, `asset-backfiller.interface.ts`, `crypto-backfiller.ts`, `backfill.service.ts`). No code changed. Single root commit pending: `docs: finalise historical-data feature notes`. After this commit the historical-data feature work is complete; remaining follow-ups (per-user timezone P1, backfill-hardening P3 list, SPY-YTD card) stay in TODO.md as independent work items. Code review (Opus, two Critical): (1) DEPLOY.md health-check `curl http://localhost:3001/api` contradicted the just-added production-mode caveat (Swagger disabled → 404); fixed to probe `http://localhost:3001/` with an explanatory comment. (2) CLAUDE.md slim was incomplete — the `ytdReturn` / `projectedAnnualReturn` / supplementary-metrics / Cashflow-P&L bullets and the read-path-split paragraph still carried essay-length implementation detail that duplicated the new ADRs. Per user direction "moderate slim" (keep one-sentence semantic per metric, move methodology to ADRs), those bullets were rewritten to ~one line each with ADR cross-references. Plus all Should-fix + Nice-to-have applied: ADR-03 consistency-identity qualifier ("when every lifetime flow falls inside the YTD window"); TODO.md SPY-YTD entry moved out of "Blocked on prerequisites" into a new "Other P3" subsection (it is unblocked); bidirectional ADR-10 ↔ TODO.md atomic-claim cross-reference; ADR-14 phrasing cleanup; ADR-17 status date filled in. Added two missing ADRs flagged by the review: ADR-13a (single-pass NAV sweep over a merged event timeline — load-bearing for the whole read path) and ADR-13b (Redis cache-key embeds mutation + per-key fact-version watermarks — the self-correcting gap policy depends on it). DECISIONS.md now 19 ADRs. | Phase 7 |
| 2026-06-10 | **§6.5 superseded — persistent NAV snapshot store (ADR-38), backend commits `88159f4`→`8272151` (P1–P5; + docstring follow-up `4981981`) / root pointer follows.** The deferred "incremental recompute, trigger = earliest affected event date" optimization is now implemented as a date-scoped memoization layer, and the Redis version-keyed nav cache (ADR-13b, `navhist:`/`navday:` + mutation/fact versions) is REMOVED. P1: `nav_snapshot` hypertable + `nav_snapshot_meta.computedThrough` watermark. P2: suffix-capable sweep (price tail + `DISTINCT ON` seed; FX deliberately full-loaded for own-date flow conversion). P3: read-through `getDailyPoints` (present rows = lookups; recompute only the missing contiguous suffix; gap days have NO row). P4a: per-portfolio `pg_advisory_xact_lock` serializing recompute vs eviction (review caught + fixed an outside-the-lock watermark re-read that could leave a permanent hole). P4b: `evictNavSnapshotsFrom` wired into every NAV-affecting mutation `$transaction` (`earliestAffectedDay`: insert/delete → date, edit → min(old,new), bulk → earliest). P4c: fact eviction — `close.ingested`/`split.ingested` carry the earliest affected day; NEW `fx.ingested`/`crypto.ingested` events; `NavFactEvictionListener` reverse-maps key→holders (stock incl. now-flat positions; FX = broad base∪position∪cashflow∪fx-conversion from/to/cost-currency union — review caught the missing cost leg). P5: `getNavHistory`/`getNavOnDate` cut over; Redis nav cache + version machinery deleted; `collectFactKeys`→`collectBackfillKeys` (UI-hint only). Every phase cold-context Opus-reviewed pre-commit; 899 tests / 57 suites green; live dev-DB smoke: cold inception build 3.7 s → warm 8 ms, byte-identical across cold/warm/post-eviction reads. Accepted residuals (ADR-38): ~14-day over-eviction on no-op backfill re-ingest; fire-and-forget fact eviction (≤ ~6 h self-heal on crash); transient single-request shortness on inception-shifting edits. Docs: ADR-38 added; ADR-13b superseded; ADR-32/37 annotated; design §6.4/§6.5 supersede notes; CLAUDE.md historical-data bullet + ADR index; TODO.md — dead `factVersion` entry removed, "unbounded-below load" entry rewritten (bounding half shipped), HistoricalPriceCache-unification entry premise updated. | §6.5 follow-up |
| 2026-09-13 | **Same-day closes (ADR-76) + crypto unfinished candle.** Stock: `ProvisionalCloseService` writes our own post-session live price as a provisional `stock_price_history` bar (`isProvisional`) when the provider has not published the settled one; the backfill's upsert clears it; stock backfill drops bars for sessions still open. Sweep runs every 15 min, caches the instrument list (30 min) and remembers known rows, re-reading positions fresh before any write; rows still provisional after 7 days are listed in the admin console's Data health tab. Crypto: `CryptoBackfiller` now saves only finished UTC days (today's candle had pushed `latestFilled` to today, so yesterday's row kept a 00:02 price on alternating days). | stock/crypto history |
