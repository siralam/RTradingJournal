# Architecture Decision Records

Short, indexed log of non-obvious, hard-to-reverse technical decisions taken
in this project. Each entry captures **what was chosen, why, and what was
rejected** so a future maintainer (or AI session) can find the reasoning in
one hop instead of re-reading hundreds of lines of design narrative.

**Keep entries kernel-only.** Record only what the code cannot express: the
why, the rejected alternatives with their reasons, deliberate omissions,
security trade-offs, and accepted residuals. Mechanics that are discoverable
from the code, its comments/tests, or the specialized docs
(`API_CONTRACTS.md`, `MARKET_DATA.md`, `IMPORT_DESIGN.md`,
`HISTORICAL_DATA_DESIGN.md`, `DEPLOY.md`, `.agent/rules/*.md`) do not belong
here — point to them instead.

**Status values:** *Accepted* (in force) · *Superseded by ADR-N* (no longer
in force). **`[retired]` in a heading** = tombstone: the decision still
stands, but its substance is fully documented at the named pointer, so the
entry was reduced to that pointer (2026-07-12 trim; the full original text
lives in git history).

Entries are roughly chronological; numbers are never reused. When a decision
is reversed, do **not** delete the old entry — mark it `Superseded by ADR-N`
and add the new ADR.

---

## ADR-01 — Windowed-return baseline is prior-day close, never the window's first day [retired]

- `HISTORICAL_DATA_DESIGN.md` §6.4 — the general `from − 1 day` baseline rule and its mandate for every future windowed-return surface; call-site rationale in the web `chartWindow.ts` / `performanceSeries.ts` comments.

## ADR-02 — De-annualised XIRR (Method A) for non-annualised period returns [retired]

- `HISTORICAL_DATA_DESIGN.md` §6.4 — Method A definition, fallbacks, and "Why we did NOT pick alternative metric forms" (annualised XIRR, simple ratio, Modified Dietz); also the `deannualise` helper comment in `portfolio/portfolio.service.ts`.

## ADR-03 — `totalPnl` is NAV-identity, not per-event accumulation [retired]

- The NAV-identity comment above the `totalPnl` computation in `portfolio/portfolio.service.ts` (incl. the rejected per-event form and the multi-currency FX-revaluation reason) + the pinned consistency tests in `portfolio.service.spec.ts`.

## ADR-04 — External flows valued at date-FX, never today's FX [retired]

- `HISTORICAL_DATA_DESIGN.md` Phase 6 ("YTD external flows are valued at each flow's own-date FX") + the `externalFlowsInBaseAtDateFx` docblock in `portfolio/nav-history.service.ts` (mechanics + the shared-resolver drift rationale).

## ADR-05 — FX backfill is preemptive over `SUPPORTED_CURRENCIES \ {USD}` [retired]

- The `discoverKeys` JSDoc in `historical-data/fx-backfiller.ts` (incl. the rejected holdings-only alternative) + `MARKET_DATA.md` "FX scope: preemptive". New currencies must be ECB/Frankfurter-covered or the Alpha Vantage fallback fires.

## ADR-06 — Gap-never-fabricate-0 policy for missing facts [retired]

- `.agent/rules/conventions.md` #14 (the standing never-fabricate rule) + `HISTORICAL_DATA_DESIGN.md` §6.3 "Missing-data policy" / §6.6 (pending indicator).

## ADR-07 — Cashflow P&L semantics: PROFIT/COST included, DEPOSIT/WITHDRAWAL excluded [retired]

- The external/internal cashflow split in the `portfolio/calculators/nav-sweep.ts` header (spec-pinned: "excludes PROFIT/COST from the contribution baseline"); sign mechanics in `write-hooks/cash-effect.ts`; summary in `CLAUDE.md` Business Context.

## ADR-08 — Decimal end-to-end, no IEEE-754 floats [retired]

- `.agent/rules/conventions.md` #9 "Decimal contract" (enforced by `@IsDecimalString()` backend-side and `src/utils/decimal.ts` web-side).

## ADR-09 — Soft-delete only for user-initiated removes [retired]

- `.agent/rules/conventions.md` #13 "Soft-delete policy" (incl. the hard-delete exceptions and the write-hooks-still-run rule).

## ADR-10 — Single-instance backfill claim, atomic-claim deferred [retired]

- The `processBatch` docblock in `historical-data/backfill.service.ts`; the atomic-claim upgrade path is tracked in `TODO.md` ("Historical-backfill hardening").

## ADR-11 — Best-effort sync warm-up on position-create, never hard-fail [retired]

- `HISTORICAL_DATA_DESIGN.md` §6.6 (fresh-symbol priming & pending UX) + the invariant comments in `positions/positions.service.ts` (create → `primeBackfillForPosition`) and `historical-data/backfill.service.ts` (`primeKey` / `PRIME_SYNC_TIMEOUT_MS`).

## ADR-12 — TimescaleDB extension on the existing Postgres vs a separate TSDB

- **Status:** Accepted (2026-05-17, Phase 0 of historical-data work).
- Time-series price/FX history is stored via the **TimescaleDB extension on the existing Postgres** — no second operational store, same connection pool and Prisma migration tooling. Decision detail + deploy impact: `HISTORICAL_DATA_DESIGN.md` §2 (decision 3) + `DEPLOY.md`; local-dev-image requirement and the Prisma↔hypertable index caveat: ADR-16.
- **Rejected:** a dedicated TSDB (InfluxDB / QuestDB / ClickHouse) — operational overhead + dual-write consistency risk; plain Postgres partitioning — manual, no continuous aggregates.

## ADR-13a — Single-pass NAV sweep over a merged event timeline [retired]

- `HISTORICAL_DATA_DESIGN.md` §6.3 + the `portfolio/calculators/nav-sweep.ts` header comment (snapshot-store evolution: ADR-38).

## ADR-13b — Redis cache key embeds mutation + per-key fact watermarks [retired]

- **Superseded by ADR-38**, which records why the version-keyed Redis nav cache was replaced; code-side history note in the `portfolio/nav-history.service.ts` docstring.

## ADR-13 — Yahoo `chart` API for stock history (bars + splits + tz in one call) [retired]

- `MARKET_DATA.md` § Historical backfill worker → Providers + the `getDailyHistory` comments in `market-data/providers/yahoo.provider.ts`.

## ADR-14 — `@nestjs/event-emitter` decoupling for split→position recompute [retired]

- The `historical-data/events.ts` header comment (contracts live with the emitter, consumers import them — never the reverse) + the never-throw invariant in `portfolio/split-ingestion.listener.ts` (spec-pinned).

## ADR-15 — Provider values carried as decimal strings end-to-end [retired]

- `MARKET_DATA.md` "Decimal contract" bullet + the `::numeric` cast comments in `historical-data/{stock,fx,crypto}-backfiller.ts`.

## ADR-16 — Prisma must declare hypertable date indexes to prevent drift-drop

- **Status:** Accepted (2026-05-18); amended 2026-06-15 (partial-index guard).
- Prisma-invisible indexes get drift-dropped by `migrate dev`. Two-tier fix: the hypertable `(date DESC)` indexes ARE expressible, so each `*_history` model declares `@@index([date(sort: Desc)])` in-schema (commented at each model — do not remove); **partial** indexes are NOT expressible in Prisma, so they get the bidirectional registry `prisma/partial-index-guard.sql` instead (its header holds the full mechanics; integration-smoke CI + `npm run verify:partial-indexes`; add a new partial index's name there in the same change).
- **Rejected:** hand-patching migration SQL after each `migrate dev` (brittle, relies on human memory); a denormalized nullable "active key" column + plain `@@unique` to model the single-WIP rule in Prisma — works for that one index but doesn't generalise to the expression/partial-index class, and denormalises a status the predicate already derives. The guard covers the whole class.
- Local dev DB must run a `timescale/timescaledb` image: bare `postgres` fails `migrate dev`'s **shadow-DB replay** of the hypertable migration (DEPLOY.md covers the prod/compose side). See ADR-12 for the TimescaleDB choice.

## ADR-17 — Production-build determinism: drop `tsbuildinfo`, fix `dist/main.js` path

- **Status:** Accepted (2026-05-12; codified in DEPLOY.md).
- **Context:** Docker image builds were intermittently shipping with a
  stale or missing `dist/main.js`, causing the container to crash on boot
  with `Cannot find module dist/main`. Two root causes interacted:
  (1) a developer's local incremental `tsbuildinfo` poisoned the image
  build (Docker layer cached the stale entry); (2) `nest build` /
  `nest start --watch` `deleteOutDir`'s `dist/` first, so any retained
  `tsbuildinfo` made `tsc` emit nothing afterwards.
- **Decision:** (a) `*.tsbuildinfo` is in `.dockerignore` so the image
  build always starts with a clean incremental cache; (b) backend
  `tsconfig.json` **drops `incremental`** entirely so `tsc` always
  re-emits; (c) build output is deterministically `dist/main.js` via
  `tsconfig.build.json` `rootDir` / `include`; (d) `start:prod`, the
  entrypoint, and that config are kept in agreement.
- **Consequences:** Slightly slower incremental dev builds (no
  `tsbuildinfo` reuse — acceptable, full build is ~5 s). The image build
  is now reproducible regardless of host state.
- **Rejected:** Relying on developer hygiene to clean `tsbuildinfo`
  (failed in practice).

## ADR-18 — `UserIdentity` is hard-deleted on unlink (intentional exception to the soft-delete convention)

- **Status:** Accepted (2026-05-25, Google sign-in feature).
- **Context:** `CLAUDE.md` §12 mandates soft-delete for every
  user-owned entity. `UserIdentity` rows (which bind a User to an
  external identity provider such as Google) are hard-deleted via
  `prisma.userIdentity.deleteMany` in
  `GoogleAuthService.unlinkFromUser`. Without this ADR a future reader
  would correctly notice the divergence and either "fix" it by adding
  `deletedAt` (adding speculative complexity) or quietly start
  hard-deleting other entities (silently eroding the convention).
- **Decision:** `UserIdentity` is treated as a credential binding, not
  user content. Hard-delete is the correct semantic — the same way a
  session record would be — because (a) nothing in the schema
  references `UserIdentity` rows historically (unlike Position →
  Transaction where soft-delete preserves resolvability), and (b) the
  recovery path for an accidental unlink is re-linking via
  `POST /auth/google/link`, not "restore the deleted row".
- **Consequences:** No `deletedAt` column on `UserIdentity`; reads do
  not need a `deletedAt: null` filter. Re-link creates a fresh row.
  An unlink leaves no audit trace in the DB; if audit history of
  provider links ever becomes a product requirement, revisit by adding
  `deletedAt` + history-aware reads rather than re-using this row.
- **Rejected:** (a) Adding `deletedAt` to `UserIdentity` for convention
  uniformity — speculative complexity that today serves no user, no
  query, and no recovery path. (b) Silent hard-delete without an ADR —
  the convention divergence has to be discoverable.

## ADR-19 — `POST /auth/login` deliberately leaks "this account uses Google sign-in"

- **Status:** Accepted (2026-05-25). Mechanism + the deliberate-disclosure rationale live in code: `auth.controller.ts` (401 body `code:'USE_GOOGLE_LOGIN'`) and the `LoginResult` JSDoc in `auth.service.ts`.
- **Kernel:** login is deliberately **asymmetric** with the anti-enumeration surface (forgot-password always-204, constant-time email-status — ADR-34). It discloses "email registered + federated-only" because routing Google-only users to the right flow is a concrete UX need; enumeration is low-impact for this threat model and bounded by the per-IP login throttle. Any future endpoint touching this surface must make the same explicit decision — document, don't drift.
- **Rejected:** (a) generic 401 with the hint surfaced only after a successful Google sign-in attempt — the user is stuck on the login page with no path forward, much worse UX; (b) a device-bound cookie that shows the hint only on browsers that previously succeeded with Google — medium cost, breaks on a new device. (b) is the designated mitigation to revisit if the app ever holds higher-value data or credential-stuffing shows up in logs.

## ADR-20 — Historical NAV math is universally UTC; `UserSettings.timezone` only affects schedulers + display

- **Status:** Accepted (2026-05-27, user-timezone feature).
- **Context:** Adding a per-user timezone setting was prompted by a
  concrete pain — a HK user's deposit at HKT 2026-01-01 00:00 falls on
  UTC 2025-12-31 16:00 and gets classified as 2025 P&L, not 2026 P&L.
  Two distinct designs were considered: (a) thread `userTz` into
  `nav-sweep`, `getNavOnDate`, YTD anchors, equity-curve buckets, etc.
  so the calendar boundary is per-user; (b) keep all backend math at
  UTC and recommend users default form inputs to a wall-clock far
  enough from local midnight to avoid the boundary case. Option (a) is
  architecturally consistent but at a real UX cost — cache keys must
  fragment per-TZ, year-end "your Dec 31" can use stale market closes
  (a HK Dec 31 23:59 = UTC 15:59 misses the Dec 31 NY close at UTC
  21:00), and three concerns (flow classification, opening-NAV pricing
  cutoff, recurring scheduler) end up in tension that no single
  instant can resolve.
- **Decision:** All historical NAV math (`nav-sweep`, `getNavOnDate`,
  YTD opening anchor, equity-curve daily bucketing, date-FX flow
  classification) uses a **single universal `UTC 00:00` cutoff**.
  `UserSettings.timezone` affects only (a) the recurring-cashflow /
  recurring-FX-conversion schedulers — so "monthly at 09:00 local"
  honours wall-clock across DST; (b) the `currentYear` value returned
  by `GET /portfolio/nav` so the web UI labels YTD cards in lock-step
  with the boundary the math uses; (c) frontend display / form-input
  rendering (handled in the web bundle). The form picker defaults to a
  local time comfortably after UTC midnight (09:00 local for most TZs,
  and a tooltip on year-end inputs) so the boundary case rarely fires.
- **Invariant:** Should this cutoff ever become user-configurable (a
  future "use NY close as my day cutoff" setting), **chart cutoff +
  YTD year boundary + 'today' boundary all move together** — a single
  parameter, no per-aggregation knob. Diverging them creates an
  irreconcilable UX (the chart's "Dec 31" point would disagree with
  the YTD opening anchor). The seam is isolated to `nav-sweep` and
  `getNavOnDate`; a future refactor is local.
- **Consequences:** No per-user cache fragmentation on
  `GET /portfolio/nav/history`. The dashboard NAV card stays live via
  Redis while the chart is a settled-historical view. A HK user
  inputting "Jan 1 00:00 HKT" still mis-classifies as 2025; the
  documented mitigation is the form default + tooltip ("year/day
  boundaries follow UTC; use the default time or later").
- **Rejected:** Two-axis design (separate flow-classification cutoff
  and price-valuation cutoff) — internally consistent but more code
  for marginal gain that only matters at year-end for asymmetric
  users. Plumbing a `dailyCutoffMinutes` parameter through
  `nav-sweep` / `getNavOnDate` "for future use" — speculative
  abstraction with no consumer or test bite; the future refactor is
  small enough to do at the point of need.

## ADR-21 — Date-FX rule clarification: "flow's own date" = UTC calendar date

- **Status:** Accepted (2026-05-27) — clarifies ADR-04's "own date" under ADR-20's universal-UTC invariant.
- **Decision:** "Flow's own date" for FX valuation = the **UTC calendar date** of the flow's `occurredAt` — `fxRateHistoryAt(USD, asOf=<UTC day of flow>)`. The local-midnight boundary mismatch and its mitigation are exactly ADR-20's (same example, same form-default + tooltip).
- **Rejected:** "own date" = user-TZ calendar day — would require per-user FX lookups, diverge flow classification from the FX-rate day, and an IANA-tz calendar day doesn't map cleanly onto ECB's UTC-trading-day FX rates anyway.

## ADR-22 — Benchmark % comparison is currency-agnostic; benchmark prices may lag live by one trading day [retired]

- The class header comment in `portfolio/benchmark-price.service.ts` (currency invariance + live window-end + crypto-by-symbol); unconditional whitelist backfill in the backfillers' `discoverKeys`. Worth keeping in mind: server-side FX conversion was rejected because it would ADD an FX hop + an `FX_RATES_UNAVAILABLE` failure mode to an intrinsically dimensionless metric; holdings-only backfill was rejected because a first opt-in would hit a "building history" gap exactly when the user wants the comparison.

## ADR-23 — CryptoAsset identity is the symbol (highest market-cap rank wins)

- **Status:** Accepted (2026-05-29). Supersedes the `(network, contractAddress)` uniqueness intent of the ADR-12-era schema.
- **Why:** the old `(network, contractAddress)` unique never fired — the CoinGecko refresh writes both columns NULL, and Postgres treats `(NULL, NULL)` rows as distinct — so nothing enforced one-row-per-asset and the benchmark feature seeded a second parallel "Bitcoin" row with its own price-history series.
- **Decision:** we price "the agreed market price for a token," not a chain deployment (tokens migrate contracts), so `CryptoAsset.symbol` is `@unique`: exactly one row per symbol — the highest-market-cap-rank coin. Benchmarks resolve to the canonical row's id at runtime (no seeded ids). Upsert mechanics (batch dedupe, `ON CONFLICT (symbol) ... WHERE` rank guard, why `<=` not `<`, impostor-mapping containment) are fully documented in `coingecko.provider.ts` `upsertMarketEntries`.
- **Accepted:** a user cannot track a low-rank coin whose symbol collides with a higher-rank one — they get the canonical row (fine for a ranked-picker journal). **Rank-flip edge:** if coin B genuinely overtakes coin A on a shared symbol, the canonical row silently switches what a position tracks; vanishingly rare — mitigation is "user closes and reopens the position" (the upsert's keep-one-mapping DELETE reconciles the provider mapping on the same sync).
- **Rejected:** `(network, symbol)` / `(network, publicKey)` — L1 natives keep a NULL second column (same NULL-distinct hole) and conflate "which chain" with "what price". `UNIQUE NULLS NOT DISTINCT` / partial unique index — fixes the NULLs but keeps network in the identity, same conflation. Migrating the asset map to CoinMarketCap (its per-(platform,symbol) model maps cleanly) — the 15k-credit/month free cap is a launch blocker and its free tier forbids commercial use; CoinGecko's one-coin-one-aggregated-price model fits one-price-per-token better anyway.

## ADR-24 — Provider ids live only in `CryptoProviderMapping.providerAssetId`, never in our PKs [retired]

- The `CryptoAsset` / `CryptoProviderMapping` model comments in `prisma/schema.prisma` (`StockAsset.id` mirrors the rule). The rejected alternative — deterministic `md5(coinGeckoId)` PKs "because they're stable" — was refused because provenance, not stability, is the issue: a provider swap must be a mapping-table change, never a PK/data migration.

## ADR-25 — Benchmark resolution overhaul: live open window-end, compute-time split adjustment, shared raw-close cache

- **Status:** Accepted (2026-05-30). Supersedes ADR-22 decision point 2 (window-end staleness) and its "hitting the live Redis cache" rejection.
- **Kernel — cache immutability:** stored/cached historical closes are RAW immutable facts; split (and, since ADR-47, dividend) adjustment is applied ONLY at compute time. Rejected: baking the adjustment into the stored/cached close — a later-ingested split would force rewriting history, and any reader that cached the pre-split value would silently be wrong.
- **Kernel — which side to adjust:** the ENTRY close is adjusted onto the window-end basis, never the window-end (equivalent math, but adjusting the window-end couples the "current" reference price to a historical event set).
- Everything else is documented at the code sites: live open window-end + fallback rules (`portfolio/benchmark-price.service.ts`), half-open split interval (`common/splits.ts`), cache key/TTL/gap-sentinel + the 30d stale-pin caveat, `histpx:*` flush recovery, and the rejected per-lookup `BackfillState` read (`historical-data/historical-price-cache.service.ts`), always-refresh-the-benchmark-whitelist (`stock-refresh.service.ts` / `crypto-refresh.service.ts`).

## ADR-26 — Closed-position lifetime aggregates + server-side closed-positions tab

- **Status:** Accepted (2026-06-01). Mechanics are self-documented: `pnl-calculator.ts` (split-adjusted lifetime VWAPs, holding-gated split scaling, multi-episode blend caveat + tests), web `closedPositionReturns.ts` (Return % / Return (R) derivation), `scripts/backfill-position-aggregates.ts` (idempotent backfill, soft-delete freeze skip), `API_CONTRACTS.md` → `GET /positions/closed`.
- **Kernel (non-discoverable):**
  - First cut filtered/sorted the FULL closed set client-side; moved server-side because a heavy user can have **>100k closed positions**. Days / Return % left NON-sortable rather than adding generated columns + indexes (revisit only if profiling demands); a wins/losses **count** deliberately NOT added (low value vs a count query over a huge set; empty-vs-no-match = "any filter active?").
  - The multi-episode blend (close-then-reopen on one row) **cannot** be fixed by resetting aggregates per episode: `realisedPnl` is the lifetime total, so a one-episode cost basis would divide lifetime P&L — the blend is the price of a single Return % per row.
  - **Rejected:** recompute entry/exit/return per request (reintroduces a calc layer to the deliberately-lean closed query); price-only Return % `(avgExit−avgEntry)/avgEntry` (excludes dividends/fees, needs short handling, can disagree in sign with the P&L column); classic per-trade R-multiple `P&L ÷ (entry−stop)×qty` (inconsistent with the app's NAV-based 1R); a user-facing `direction` field (could drift from the actual trades — sign of `openedQuantity` suffices); server-side tag-name search (deferred → TODO.md).
  - Split-scaling of the aggregate quantities was a 2026-06-01 revision after the owner flagged the earlier "show raw prices" choice as misleading (split-affected positions are not rare); the backfill must be re-run after such a semantics change.

## ADR-27 — Asset display name resolved from asset-master tables (`StockAsset` / `CryptoAsset`), not denormalized on `Position`

- **Status:** Accepted (2026-06-02). Implementation lives in code comments (`market-data/stock-asset.service.ts` header, `stock-asset-backfill.service.ts`, `schema.prisma` `StockAsset`, `portfolio.service.ts` `resolveAssetNames` + the STOCK-gated closed-search fallback) and MARKET_DATA.md / API_CONTRACTS.md.
- **Kernel:** the asset display name lives in the masters (`StockAsset` / `CryptoAsset`) and is resolved at read time, never stored on `Position`. A first cut denormalized a `Position.assetName` column and was **built then reverted** — the owner rejected it as giving up single-source-of-truth (the name belongs in an asset table the position points to, like crypto already does). Do not re-introduce denormalization here.
- **Also rejected:** absorbing exchange/currency fully onto `StockAsset` so `Position` reads them from it (large money-pipeline refactor + the crypto-has-no-StockAsset asymmetry) — only a descriptive reference copy was kept, `Position.currency` stays authoritative; a per-read provider lookup (rate-limited, hot-path latency); Finnhub `/stock/profile2` for names (scarce Finnhub budget — Yahoo is keyless).
- **Accepted edge:** a delisted symbol reassigned to a new company shows the latest company's name (one row per `canonicalSymbol`) — same edge class as ADR-23; fine for a display name.
- Note: the original caveats "rename re-fetch not implemented", "`exchangeId`/`currency` have no reader", "reconcile is startup-only" are superseded — the daily `refreshAll` sweep re-checks names, ADR-56 reads the stored venue, and reconcile now runs in the daily cron.

## ADR-28 — Recurring entries are materialized by an hourly scheduler with a watermark-based catch-up; future-only rollout

- **Status:** Accepted (2026-06); amended 2026-07-20 (walk extraction + O(age) fix). Mechanics + invariants (startDate-anchored watermark walk and why, downtime catch-up, per-template tx isolation, `isGenerating` single-runner, all bounds) are fully documented in code comments: the shared walk/stop rules now live in `src/common/utils/recurrence.ts` (single source of truth for both services); the scan/persist scaffolding stays in `recurring-cashflows.service.ts` / `recurring-fx-conversions.service.ts`.
- **Amendment (2026-07-20) — the O(template-age) walk cost is fixed.** DAILY/WEEKLY fast-forward is O(1) in steady state via `tryResumeFromWatermark` (`recurrence.ts`): an arithmetic jump to just before the watermark, a bounded fine-walk, and a resume taken ONLY when a grid point equals the watermark exactly — i.e. the preferred resume-from-watermark, with the jump serving as a cheap on-grid *proof*, so no on-grid seed change and no legacy-row normalization were needed. Watermarks the jump grid cannot reproduce (create-time "now" seeds, which are off every grid; DST-skipped-hour-morphed grids, whose true iterated grid permanently diverges from the jump-computed one; post-emission `startDate` edits) fail the exact-match latch and take the original exact walk — zero behavior divergence anywhere; the walk stays O(age) only for never-emitted seeded rows (once, until first emission) and the rare morphed-grid template. MONTHLY/YEARLY keep the walk (sticky day-of-month clamping makes a jump land on a different grid; ≤ ~120 iterations/decade is already cheap). Full rationale + edge catalog in the `recurrence.ts` docblocks and `recurrence.spec.ts` equivalence tests.
- **Rejected:** an indexed `nextOccurrenceAt` column (more code paths to keep in sync + a migration; unnecessary once `MAX_TEMPLATES_PER_PORTFOLIO=100` caps the scan — it was also the tempting-but-wrong fix for the walk cost; the 2026-07-20 amendment's verified resume-from-watermark fixed that without it); a frontend-triggered `regenerate` on page load (only fires when a user visits, not per-user-fair — the endpoint still exists, don't re-promote it); a boot-time seed pass (ordering/idempotency hazards vs a freshly created future-dated template); a horizon-based catch-up window (can't distinguish "missed during downtime" from "legacy never-run").
- **Rollout note:** the future-only guarantee was two pieces — create-path watermark seeding (still in code) + a run-once data migration (`20260602020000_seed_recurring_watermarks`) that set `lastGeneratedDate=NOW()` for null+past-dated templates. The ADR-53 squash dropped that migration; it lives only in git history.

## ADR-29 — Backfill keys forward-fill daily; settled (DONE/EXHAUSTED) keys are re-claimed when their newest stored day falls behind

- **Status:** Accepted (2026-06-03); amended 2026-06-12 (per-tick queue drain). Mechanics, both guard rationales, and the drain amendment live in `backfill.service.ts` (`claimBatch` comment + `MAX_BATCHES_PER_TICK` constants) with dedicated specs; summary in `HISTORICAL_DATA_DESIGN.md` §4 + `MARKET_DATA.md`.
- **Deliberate omission:** a settled key with `latestFilled = null` (the provider has no data for the symbol at all) is intentionally NOT re-claimed — it stays dead rather than burning a daily provider call forever. The claim query's `latestFilled: { lt: yesterdayUtc }` excluding null is by design, not an oversight.
- **Rejected:** a separate daily "mark-stale" cron resetting settled keys to `PENDING` (a second write path + an extra cron to keep in sync — the claim-query branch is one place and reuses the existing tick); a `nextRefillAt` column (migration + bookkeeping unnecessary when `latestFilled` + `updatedAt` already encode it); widening the live price-refresh to also write `*_history` (couples the Redis-only live path to the durable store and would write partial-day closes — violates the daily-aligned-UTC-close contract, ADR-20).

## ADR-30 — Closed-position date-range filter uses journal-tz instant bounds (half-open), not UTC calendar-day bounds

- **Status:** Accepted (2026-06-03). Narrows convention-12's "inclusive UTC-day bounds" note for the list-endpoint date filters.
- Mechanics (journal-tz-anchored UTC instants, half-open `[dateFrom, dateTo)`, server compares instants directly) are documented in `API_CONTRACTS.md` → "Date range" + `src/common/date-range-filter.ts` / web `closedDateRange.ts`.
- **Kernel — the frontend owns the tz conversion.** One system-wide rule: the client never sends a browser-tz or bare-calendar value — it sends journal-tz-correct UTC instants, exactly like every other date it builds via `combineLocalDateWithTime`; the backend therefore needs no per-request user-tz read for these queries.
- **Rejected:** (a) backend converts a day-string wire format via `getUserTimezone` — adds a per-request tz read and a non-instant wire format diverging from every other client-sent date; (b) keep UTC-day bounds — an everyday off-by-one for any non-UTC journal user (a row displayed as Jan 2 vanishes under a "Jan 2" filter), not just an edge case.
- **ADR-20 unchanged:** historical NAV math stays universally UTC. This is a deliberate carve-out for a user-facing list filter (convention-12 point (c) display/form-input territory), not NAV math.

## ADR-31 — Browser timezone is captured ONLY as a new account's sign-up default; it never overwrites a returning user

- **Status:** Accepted (2026-06-03). The single sanctioned exception to "never rely on the browser timezone" (ADR-20 / convention 12).
- **Invariant (do not widen):** the browser tz seeds `UserSettings.timezone` at account creation ONLY (`POST /auth/signup` + the new-account branch of `POST /auth/google`); it must NEVER overwrite an existing user's stored journal tz — not on login, not on a returning Google sign-in, not via a tz "re-sync". A traveller signing in from another zone keeps the tz they deliberately set; widening this carve-out silently corrupts that setting.
- **Rejected:** (a) re-sync tz from the browser on every login — clobbers a deliberate setting when travelling; (b) infer tz server-side from IP — unreliable + a privacy concern (the browser's `Intl` zone is the only reliable device wall-clock signal); (c) keep defaulting everyone to UTC — the status quo this replaced.
- Mechanics (canonicalise via `normalizeIanaTimezone`; invalid/absent → omit so the schema `@default("UTC")` wins, never a fabricated tz) are commented at both write sites: `users.service.ts` `create()` + `google-auth.service.ts` `resolveSignIn`.

## ADR-32 — Historical-NAV cache keys include the portfolio's base currency [retired]

- The invariant — a NAV value is an amount IN a specific base currency, so one base's cached/stored values must never be served under another; a base switch lazily recomputes — is now structural: `nav_snapshot` rows are keyed per `(portfolioId, baseCurrency)` (ADR-38). See the `getBaseCurrency` docstring in `portfolio/nav-history.service.ts`. The Redis `navday`/`navhist` machinery this entry originally described was deleted by ADR-38.

## ADR-33 — Federated-auth (Google) security invariants [retired]

- The invariants live as code comments at their enforcement sites, spec-guarded: `auth/google-auth.service.ts` (`email_verified` auto-link + link guards + unlink orphan-guard), `auth/password-reset.service.ts` `changePassword` (Google step-up; deliberate no-`passwordChangedAt`-bump on initial password set), `auth/auth.service.ts` `signOutOtherSessions` (symmetric step-up).

## ADR-34 — Onboarding security model: anti-enumeration email-first flow, trusted-device, OTP, per-account lockout

- **Status:** Accepted (retroactively documented 2026-06-07). Full mechanics — cookie format/TTLs, OTP hashing/lockout counters, token audience checks, captcha no-op-when-unset — are already documented in code (`auth.service.ts`, `trusted-device/trusted-device.service.ts`, `strategies/jwt.strategy.ts`, `captcha/captcha.service.ts`) and its tests. This entry keeps only what code comments can't: rejected alternatives, a deleted footgun, and an accepted residual risk.
- **Core invariant for any future change on this surface:** constant-time anti-enumeration — user lookup, trusted-device validation, and OTP dispatch must always run regardless of whether the submitted email is registered; OTP is sent for ANY email (not gated on user existence).
- **Rejected alternatives (no code trace — recorded here only):** (a) a naive `/auth/email-exists` endpoint — the enumeration oracle this whole design replaces; (b) minting the trusted-device cookie on OTP success instead of password success — would let an attacker who controls only the victim's inbox (not the password) walk away with a trusted session; (c) logout revoking device trust — made the affordance feel broken without improving security, since password-reset / change-password / sign-out-other-sessions already revoke all trusted devices on credential compromise.
- **Deleted footgun:** an orphaned `AuthService.login(user)` helper was deleted specifically so no future contributor could grab it and bypass both the device-trust gate and the cookie-mint step.
- **Accepted residual (Google sign-in):** `/auth/google` always mints a 90-day trusted-device cookie with no device-trust gate or lockout, because the Google ID-token verification IS the proof of email control. Trade-off: a stolen-but-still-valid Google ID token used once mints a 90-day trusted device on the attacker's browser, bounded only by Google's ~1h ID-token TTL — accepted because a Google-session compromise is already catastrophic on its own.

## ADR-35 — `includeFXInPerformance` removed: FX is always included by NAV-identity construction

- **Status:** Accepted (2026-06-07). Deleted the dead `UserSettings.includeFXInPerformance` toggle (column, DTOs, Settings → Performance panel, i18n) — it was never read by any calculator. No trace survives in code or migrations (squash, ADR-53), so this entry is the only record the feature existed and was rejected.
- **Why a toggle can't work:** dashboard P&L is NAV-identity (ADR-03/04/07), so FX effect is captured **continuously as revaluation** (latest-FX NAV vs date-FX contributions), i.e. FX is **always included by construction**. A market-rate `FXConversion` is **value-neutral** on NAV (only its `transactionCost` moves NAV — a real, correctly-counted loss), so "include FX conversions as trades" is mathematically a no-op.
- **If FX attribution is ever wanted:** ship an **additive breakdown** ("of +$X: +$Y investments / +$Z currency"), NEVER a headline-mutating toggle (a forgotten toggle silently changes the reported return). A true FX-excluded ("local-currency return") metric requires a **per-currency cost-basis ledger** on `Balance` (acquisition-rate tracking, realised-FX at outflow/conversion) and breaks the clean NAV-identity (introduces a cumulative-translation-adjustment reconciling item) — deliberately deferred; pin its methodology in a new ADR before building.

## ADR-36 — Off-hours live-price reconciliation: heal a stale Redis price to the settled close

- **Status:** Accepted (2026-06-07). Mechanics (the `historical.close.ingested` event, the two guards, existing-key-only, idempotency, null-never-0, OHL dropped, `updatedAt` anchored to the close day, all-markets cron coverage) live in `MARKET_DATA.md` § "Off-hours live-price reconciliation" + the doc comment in `market-data/live-price-reconcile.listener.ts`. This entry keeps only the rejected alternatives.
- **Rejected:** (a) a **read-side** staleness guard in `benchmark-price.service` (prefer the settled close for `atWindowEnd` when the market is closed) — fixes only the benchmark, not the position's own `currentPrice`/NAV, and reintroduces the benchmark currency-awareness ADR-22 deliberately removed; (b) a pure **time-since-`updatedAt`** threshold — false-positives every weekend (Friday's *correct* settled close is ~2 days old by Sunday); the real discriminator is "did a market close occur after `updatedAt`", which needs the market schedule anyway — hence the write-side heal gated on market hours; (c) **doing nothing** (accept as a dev-only artifact) — a silent integrity gap with no self-heal for the residual production cases (deploy at close, provider lag, Redis flush).

## ADR-37 — Time-weighted return (TWRR) added alongside money-weighted; daily-linked, lenient-NAV-gap / strict-flow, reset-on-zero-crossing

- **Status:** Accepted (2026-06-08). Mechanics live in code: formula/gap-policy/reset/floor in `calculators/twrr-calculator.ts` (header; spec pins the reset semantics), windows + one-sweep in `portfolio.service.ts#computeTwrReturns`, per-field `null`/"0"/"-100" semantics in `dto/portfolio-nav.dto.ts`.
- **Zero-crossing = reset anchor — owner's explicit, informed choice (shown the trade-off twice):** the chain restarts at recovery, knowingly hiding the pre-recovery wipeout. Rejected: (a) strict geometric linking — pegs TWR at −100% forever after any wipe; (b) **`null` through a zero-crossing — the implementer's recommendation** — owner preferred reset.
- **Rejected: a separate on-demand / compute-only-when-selected endpoint** — TWRR's marginal cost is just the in-memory day-loop over the already-loaded inception sweep, and always-on fields keep the client trivial.
- **Gap asymmetry rationale:** lenient on NAV price/FX gaps (chain across the hole) but strict-`null` on flow-FX — a fabricated flow base value is a bigger lie than a chained-over price gap.
- **Deliberate deferral (accepted latent ADR-06 issue, tracked only here):** the P&L **value** fields `ytdPnl`/`totalPnl` still fabricate `"0"` on a gap, and the shared `deannualise`'s undefined-solver/same-day cases still resolve to `"0"` — fixing them would ripple into the out-of-scope annualised `xirr`/`projectedAnnualReturn`.

## ADR-38 — Persistent date-scoped NAV snapshot store replaces the Redis version-keyed nav cache (supersedes ADR-13b)

- **Status:** Accepted (2026-06-10). Supersedes **ADR-13b** — the `navhist:`/`navday:` Redis version-keyed nav cache was removed because its all-or-nothing version-bump invalidation forced a full inception-span recompute on every NAV-affecting mutation and every backfill tick. Reverses design §6.5's "zero write-path edits". ADR-32's invariant survives stronger: snapshot rows are keyed per `(portfolioId, baseCurrency)`.
- **Decision:** historical-NAV reads memoize per-day rows in the `nav_snapshot` hypertable + a `computedThrough` frontier; invalidation is **date-scoped eviction from the earliest affected day** (in-transaction via the write hooks; via `NavFactEvictionListener` for backfill facts), never a version bump. Full mechanics + in-code residuals: `portfolio/nav-history.service.ts` (`getDailyPoints`) and `portfolio/write-hooks/nav-snapshot-evict.ts` (concurrency = per-portfolio Postgres advisory lock).
- **Rejected:** (a) layering the store UNDER the Redis cache — the version key no longer bumps, so it would serve stale full-window blobs; (b) incremental splice inside the Redis blob (§6.5's rejection stands); (c) read-compare in the backfill upserts to suppress no-op evictions — complexity not yet justified; (d) holding the advisory lock across the whole read — needless serialization at the ~100-concurrent target.
- **Accepted residuals not visible in code:** backfill upserts are blind `ON CONFLICT` rewrites with a 14-day resume overlap, so a routine daily append re-emits `earliestDay ≈ latestFilled − 14d` and holders get a ~14-day tail evicted ~1×/day per settled key — indistinguishable from a genuine correction without (c); lazy cheap recompute, still strictly better than the old global bump. Footprint: rows are lazily populated but never pruned, and a base-currency switch leaves the OLD base's row-set in place forever (lazy per-base recompute, no cross-base reuse) — fold both into a future retention/prune policy if ever needed.
- **Cost model (dev-DB smoke):** cold inception build 3.7 s → warm read 8 ms; byte-identical series across cold / warm / post-eviction reads.

## ADR-39 — Performance-chart methodology (daily-linked TWRR client-side) + benchmark-history read endpoint replaces the live-Finnhub legacy route

- **Status:** Accepted (2026-06-11); amended 2026-06-28 (live benchmark terminal).
- Mechanics are fully documented at the implementation level: portfolio-line TWRR math + live-NAV terminal in `r_trading_journal_web/src/components/dashboard/performance/performanceSeries.ts`; the endpoint, live intraday terminal + guards, and module placement in `benchmark-history.service.ts` + `MARKET_DATA.md` → "Benchmark history read endpoint"; contract in `API_CONTRACTS.md`.
- **Rejected for the portfolio line:** (a) raw NAV re-base (`nav/navStart − 1`) — flow-naive: a mid-window DEPOSIT reads as performance (the design mock's flow-free data hid this); (b) a per-day **XIRR** series — a root-solve per point with unstable early-window values, and money-weighted is not comparable to flow-free price-return benchmark lines (XIRR stays a KPI-card scalar only); (c) a **server-computed TWRR-index series** on `/portfolio/nav/history` — redundant: the client chaining `1 + Δpnl/prevNav` is exact from existing fields (NAV-identity `pnl`); revisit only if a second consumer needs it.
- **Rejected for the endpoint:** retrofitting the legacy live-Finnhub `benchmark/:symbol` route (wrong source/types/error semantics — cheaper to replace than fix); serving benchmark display names/kinds from the asset masters (listing names like "SPDR S&P 500 ETF Trust" are not the wanted display names; the grouping is presentation taxonomy → hardcoded translatable frontend catalog, see `benchmarkCatalog.ts`).
- **Amendment (2026-06-28)** deliberately REVERSED the original "benchmark lines end at their last settled close": the owner wanted the intraday comparison ("how am I doing vs SPY right now", esp. mixed crypto+stock portfolios), and carrying a *real* reconciled close flat through a weekend is carry-forward of a fact, not fabrication (convention 14) — which retired the original objection. Current guards/mechanics live in `benchmark-history.service.ts`.

## ADR-40 — Notification center v1: raw-string content, mark-all-read-on-open, page-load-only freshness

- **Status:** Accepted (2026-06-12); amended 2026-07-04 (admin announcements, the second producer). Contract + mechanics live in `API_CONTRACTS.md` → Notifications and comments in `notifications.{service,controller}.ts` / `useNotifications.ts` / `notificationUrl.ts`.
- **Rejected:** localStorage last-seen read state (the design demo's model — wouldn't survive a second device); i18n key+params content (indirection not worth it while producers are few — revisit trigger in `TODO.md`'s producer item); polling / SSE / WebSocket freshness (no producer justified the scope).
- **Dot-wedge invariant:** the unread dot derives from the latest-50 window only, but mark-all-read clears **all** unread rows server-side — so an older-than-window unread row can never wedge the dot on. Change either side only together.
- **Amendment residuals (accepted; owned by the deferred async-job design):** the announcement "all" fan-out is synchronous and **non-atomic across 1000-recipient chunks** — a mid-fan-out DB error leaves earlier chunks delivered, and an admin retry re-sends to those recipients (duplicate notifications, not data corruption). No announcement audit trail (owner scale; the admin-actions audit log is a `TODO.md` P3).

## ADR-41 — Data import: server-side ImportSession convergence, sync preview / async exactly-once commit through the write hooks

- **Status:** Accepted (2026-06-13); W2 amendment 2026-06-14. Full design + mechanics: `IMPORT_DESIGN.md`; current wire contract: `API_CONTRACTS.md` → Import.
- **Kernel — rejected alternatives recorded nowhere else:** (a) **stateless preview/commit** (client re-submits rows on confirm) — preview≠commit becomes possible, no natural idempotency, incompatible with async commit, and the AI route can't be stateless; (b) **synchronous commit** — proxy/HTTP timeout exposure on large imports (and the completion notification was wanted anyway). Both routes therefore stage server-side `ImportSession` state; commit is exactly-once via the conditional `AWAITING_CONFIRMATION → COMMITTING` `updateMany` claim.
- **Supersessions:** the original sync preview was replaced by the W2 async-validation lifecycle (single-WIP partial unique index — ADR-16 caveat class, registered in `partial-index-guard.sql`); the original "AI emits canonical rows, never a re-parsed CSV" stance was reversed by **ADR-43 A1** — the model emits a canonical CSV re-run through the shared validator, and the re-validation (not the output format) is the prompt-injection containment.

## ADR-42 — Finnhub rate limiter: two-lane priority limiter (non-blocking `live` + waiting `background`) over the one global window

- **Status:** Accepted (2026-06-14). Code + full lane mechanics: `src/market-data/finnhub-rate-limiter.service.ts` (header comment documents the shared 58/60s window, per-lane counting, the demand-gated `BG_RESERVE = floor(MAX/2)` owner's-half choice, deadline-timeout-is-retryable, and the rough-FIFO caveat); lane summary in `MARKET_DATA.md`. Extended by ADR-45 (`search` lane) and ADR-49 (`bulk` lane).
- **Rejected alternatives (the reasons live only here):**
  - a separate limiter per job — Finnhub's quota is ONE global window, so separate windows would over- or under-subscribe it;
  - capping `background` at a fixed share — it should burst to the full window whenever `live` is idle;
  - a fixed off-hours schedule for the reserve — market hours differ per exchange and Finnhub serves more than US prices, so the reserve is gated on ACTUAL live demand (a waiting background acquirer), never on an assumed-idle clock.

## ADR-43 — First LLM/AI infrastructure: provider-neutral `llm/` module over OpenRouter (OpenAI-compatible seam)

- **Status:** Accepted (2026-06-17), amended through A1 (2026-06-21). The feature is fully built; mechanics live in `IMPORT_DESIGN.md` §10 and the module headers (`src/llm/providers/openrouter.provider.ts`, `src/llm/llm.config.ts`, `src/import/ai/file-to-text.ts` — the last also records the accepted zip-bomb residuals).
- **Kernel (rejected alternatives, invisible in code):**
  - Transport is the official **`openai` npm SDK** with `baseURL` → OpenRouter. `@openrouter/sdk` REJECTED: its `chat.send` shape would recouple the app to the vendor; the OpenAI chat-message shape is the deliberate provider seam (swap = re-implement one provider file). No DI multi-provider registry — over-engineering for one provider.
  - Model set is a code allow-list (`llm.config.ts`), never a hardcoded *free*-model list — free ids drift (proven live: `deepseek/deepseek-chat-v3-0324:free` stopped being free). The M1 live-free-catalog + `isFreeModel` machinery was built then removed at the M2 paid switch; `/llm/chat` rejects (400) any non-allow-listed model as a cost guard.
  - xlsx parsing uses **exceljs**; the `xlsx`/SheetJS npm package REJECTED — stale on npm with CVE-2023-30533 / CVE-2024-22363.
  - The zip-bomb hardening REJECTED ExcelJS's streaming `WorkbookReader`: `styles:'ignore'` returns date cells as serial numbers — silently CHANGING the converted text the model reads — and `styles:'cache'` re-adds the memory sink; also rejected a zip dep (yauzl) in favor of the small hand-rolled CD scan (during-parse caps + timeout are the backstop if the scan ever mis-parses). Re-evaluate before "fixing" the lying-metadata residual with a streaming reader.
  - A1's canonical-CSV-plus-`ERROR:`-sentinel output was chosen over `response_format: json_schema` (flash-model strict-JSON over OpenRouter is unreliable; also recorded in `IMPORT_DESIGN.md` §10).

## ADR-44 — User roles (RBAC-lite) + per-user monthly AI USD cost cap

- **Status:** Accepted (2026-06-18); trial addendum 2026-06-22; admin panel built 2026-07-04. Implementation rationale lives in code comments: `entitlements.catalog.ts` (values-in-DB/keys-in-code hybrid, compose rules), `ai-usage.service.ts` (soft ceiling, atomic `ON CONFLICT` increment), `role-defs.ts` / `trial-expiry.service.ts` (trial no-`expiresAt` design), `admin-user-detail.dto.ts` (non-transparency: cap/spend hidden at the USER boundary, exposed at the ADMIN boundary); API surface in `API_CONTRACTS.md` → Admin.
- **Rejected:** (a) extending the `subscriptionTier` enum (column dropped outright) — every new comped cohort would need an enum + code change; (b) a code-only entitlement map — owner explicitly wanted runtime-editable values; (c) a full DB permission system where the KEY SET itself is data — overkill at owner scale, a new key is a one-line catalog add; (d) a `trialEndsAt` schema column — `createdAt + 14d` needs no migration; add one only if variable-length trials ever exist.
- **Soft-cap sizing (owner-aware):** one AI-import extraction (300k output tokens, paid flash model) is a meaningful fraction of the `$0.20` floor — the default cap permits only a couple of large extractions and can overshoot once (cost known only after the provider responds).
- **Accepted residuals not in code:** `GET /admin/users` search is an unindexed leading-wildcard ILIKE + unindexed `createdAt` sort (table scan at the ~100k target; fine for one admin actor, revisit pg_trgm à la ADR-49 if admin widens); `AiUsageLedger` has no `periodMonth`-leading index, so the month report scans ~users×months (the likelier revisit — it grows monthly); role re-seed is create-if-missing, so a changed seed default never propagates to an already-seeded DB.
- **Trial residuals (accepted):** the owner gets the trial too (admin `$100` dominates); a `trial`+`vip` user's usage is also zeroed at trial end; a cron outage spanning BOTH a trial end and a month boundary zeros the wrong month; only new signups get the trial (no retroactive backfill); not hardened against delete-and-re-signup.

## ADR-45 — Symbol search resilience: a reserved Finnhub `search` lane + local-DB fallback + cold-start cache hydration

- **Status:** Accepted (2026-06-27). Extends ADR-42; refines ADR-27. Mechanics + most rejected alternatives live in `MARKET_DATA.md` (limiter lanes, search fallback/hydration) and the comments in `market-data/market-data.service.ts` + `finnhub-rate-limiter.service.ts`. ADR-49/50 later made the DB fallback complete for US/HK (search stays Finnhub-FIRST — a DB-first flip was tried and reverted, see ADR-49).
- **Kernel (recorded only here):** (a) the UI deliberately keeps the generic "retry in a moment" copy instead of surfacing "rate limited" — owner's copy choice, don't "fix" it; (b) making the `search` lane the EXPLICIT interactive discriminant also fixed a latent bug where the import resolver's `live`-lane default was silently consuming the search reserve.

## ADR-46 — Compare-by-tag on the performance chart: a tag-basket time-weighted return, recomputed per request

- **Status:** Accepted (2026-06-29); amended to total return in the same release as ADR-47. Mechanics, invariants, and accepted residuals live with the code: `basket-sweep.ts` header (gross-exposure denominator + why not a flagged `sweepNavSeries`; income→pnl never nav; the final-exit-dividend residual), `nav-history.service.ts` `getBasketNavHistory` (per-request recompute — `nav_snapshot` is per-(portfolio,base); no survivorship; tag-ownership 404), web `performanceSeries.ts` `dropEmptyBasketDays` (why the ADR-37 zero-crossing reset is wrong for a basket exit), contract in `API_CONTRACTS.md`.
- **Rejected (recorded only here):** (a) synthesizing a plausible daily series (the design study's mock-era plan) — violates never-fabricate (ADR-06) and unnecessary: the daily per-position history + sweep engine already existed; (b) a value-weighted constituent-return formulation — mathematically equivalent, but needs a new frontend code path + tooltip, while the shared `{date,nav,pnl}` shape reuses the battle-tested portfolio chaining verbatim.
- **Reconciliation anchor:** the basket's "today" nav equals the independent Exposure-by-tag card value (verified locally) — two code paths agreeing is the valuation-correctness check.

## ADR-47 — Total-return benchmarks: auto-ingested dividends reinvested at read time, stored in a separate `dividend_history` table

- **Status:** Accepted (2026-06-29). Mechanics + most rationale live in code/docs: `common/total-return.ts` (reinvest at ex-date prior close, half-open anchor, split-free factor, ADR-06 skip), `historical-data/benchmark-history.service.ts` (pre-window buffer, live-terminal TR scaling), `schema.prisma` `DividendHistory` comment (isolation invariant: never read by the NAV sweep → can't enter NAV/pnl or double-count a journaled DIVIDEND; raw close immutable per ADR-25), `HISTORICAL_DATA_DESIGN.md` §9.3 (positions stay journaled-dividend only), per-position amendment residual (i) in `portfolio/benchmark-price.service.ts`.
- **Rejected — a nullable `amount` column on the splits table:** it would force the splits table's `ratio` nullable, rippling `Decimal | null` through all five SPLIT readers on the HOT NAV-sweep / position-recompute path and relaxing a NOT NULL on a hot, well-tested table. A separate `dividend_history` table touches ZERO existing read code.
- **Accepted residual (per-position amendment):** the position's total return sums a LIFETIME-basis income yield (`journaledIncome ÷ lifetimeCostBasis`) with a CURRENT-LOT price return — a mild mixed-basis approximation for heavily-scaled positions; the fully-correct metric is a per-position money-weighted return (deferred).
- **Accepted caveat:** `journaledIncome` includes `OTHERS` (matching `realisedPnl`'s books), which has no benchmark analog — for a position with large `OTHERS` adjustments the Δ is income-vs-dividend, not strictly dividend-vs-dividend (consistent with the position's own P&L; honestly labelled).

## ADR-48 — Rename `corporate_actions` → `stock_split_history`; drop the dead `type`/enum/`id` generality [retired]

- The `StockSplitHistory` + `DividendHistory` model comments in `prisma/schema.prisma` and `HISTORICAL_DATA_DESIGN.md` §3.2 (one entity per shape; pure ALTER/RENAME migration).

## ADR-49 — Daily off-hours bulk enumeration of the US stock universe → a complete US fallback for Finnhub-first search

- **Status:** Accepted (2026-07-01). Extends ADR-42 (limiter) + ADR-45 (search stays Finnhub-first); refines ADR-27. All mechanics — the `bulk` lane semantics, the 22:00 UTC cron timing rationale, insert-only enumeration, the `pg_trgm` index, and the **DB-first search flip that was built then REVERTED** (a US-only DB shadows non-US listings on name/prefix collisions, e.g. "tencent" → `TCEHY` masking `0700.HK`; no reliable full-global batch source exists) — live in `MARKET_DATA.md` (limiter / enumeration / search-fallback bullets) + comments in `stock-asset-backfill.service.ts` and `finnhub-rate-limiter.service.ts`.
- **Rejected:** per-symbol enrichment throttled over many windows (thousands of calls, weeks to populate — the bulk endpoint returns everything in ONE call); weekly cadence + a `>5-day` per-row staleness gate (daily is cheap and removes both the gate AND the "every Friday everything falls back to Finnhub" cliff an age gate would cause); DB-first search (see above — revisit ONLY if a complete global symbol source is ever adopted).
- **Accepted residuals:** (a) a bulk slot consumed just before an import waiter arrives lingers ≤60s, transiently lowering background's floor by ≤1 (the sliding window can't retro-evict) — revisit only if `bulk` ever becomes multi-call; (b) delisted symbols are never removed (insert-only) — harmless, they just stop pricing.

## ADR-50 — Daily off-hours enumeration of the HKEX universe from HKEX's own `ListOfSecurities.xlsx` + CNY as a supported currency

- **Status:** Accepted (2026-07-02; built end-to-end — backend + CNY frontend catalog/i18n). Mechanics + rationale live in `MARKET_DATA.md` (HK enumeration + Yahoo HK 4-digit padding bullets) and the headers of `market-data/hkex/*.ts` + `common/zip-central-directory.ts`.
- **Kernel — adding a supported currency is a TWO-part change.** Beyond the `SUPPORTED_CURRENCIES` cascade (see the comment in `src/portfolio/constants.ts`), a data migration MUST backfill a zero-amount `Balance` row for every EXISTING portfolio: the balance write-hooks do a bare `update({ amount: { increment } })` on `(portfolioId, currency)` and rows are eagerly seeded only at portfolio CREATION. CNY's backfill migration was deliberately dropped in the ADR-53 squash (no-op on an empty DB), so this checklist step is recorded only here.
- Rejected (reasons in the file headers / `MARKET_DATA.md` / `TODO.md`): exceljs and any third-party xlsx/zip dependency; a global shared-string throw; sharing the whole ZIP walk with the import bomb-guard; dropping the RMB dual counters; DB-first search (still reverted per ADR-49).
- Extends ADR-49 (US enumeration), ADR-45 (Finnhub-first unchanged), ADR-27 (`StockAsset.name`).

## ADR-51 — CUSTOM asset type: manually-priced positions with a single manual price + piecewise txn-anchored historical interpolation

- **Status:** Accepted (2026-07-03, incl. the trade write-through amendment). Mechanics + their rationale live in code comments: `calculators/custom-price.ts` (piecewise model, same-day manual-wins tie), `write-hooks/custom-price-sync.ts` (trade write-through guards), `write-hooks/nav-snapshot-evict.ts` (`customAnchorReachBackDate`), `PositionsService.updateManualPrice` (eviction bound), `nav-history.service.ts` (`sweepPriceKey` = position id), `portfolio.service.ts` (latest-day current-price rule), `import/parsing/row-validator.ts` (import rejects CUSTOM); sweep integration in `HISTORICAL_DATA_DESIGN.md`.
- **Kernel (non-discoverable):**
  - **Dated-price-points table REJECTED** (referenced by `update-manual-price.dto.ts`): without a full view/edit/delete price-history management UI, one typo'd backdated point would silently corrupt history with no way to fix it. Accepted trade-off: a manual re-price rewrites the segment since the previous anchor. The deferred price-history UI (TODO.md) would reopen this decision with the missing safety rail.
  - **No asset master for CUSTOM** — a per-user free-text master was rejected: a new table for zero sharing value.
  - **Accepted residual:** interpolation is knowingly inaccurate for volatile assets; the alternative — gapping the whole NAV history — is strictly worse for the portfolio-level series.
  - `MANUAL_PRICE_NOT_ALLOWED` is 400, not the convention's 404-obscurity: the caller can already see the position, so 404 buys nothing.

## ADR-52 — Admin console as a separate same-repo SPA on its own origin, behind a Caddy secret-cookie knock-gate

- **Status:** Accepted (2026-07-04). All mechanics + serving + residuals are documented at the implementation: `DEPLOY.md` §6b, `Caddyfile`, `vite.admin.config.ts`, `scripts/verify-bundle-isolation.mjs`, `admin/src/i18n.ts`, `admin/src/styles.css`.
- Goal was packaging, not access control (AdminGuard was already correct): the user bundle must ship ZERO admin bytes — admin endpoint strings + `admin.*` i18n in every user's JS were free reconnaissance.
- **Rejected: lazy-chunking inside the user SPA** — the "admin never enters the main chunk" invariant is invisible and regresses silently under ordinary refactoring, and the chunk URL is still referenced from the main bundle.
- **Rejected: fully separate repo/backend/auth** — duplicates the data layer and creates a second, less-hardened credential system for a one-admin app. Chosen instead: a second Vite app in the same repo sharing `src/` via `@`, isolation enforced by the bidirectional CI canary guard, and the SAME JWT auth stack (ADR-33/34 hardening for free).
- **Accepted consequence:** the signup flow is technically reachable on the admin origin — it just creates a normal no-role user who hits the dead-end screen; the knock-gate hides the origin from everyone else anyway.

## ADR-53 — Migration squash: 55 incremental migrations replaced by one hand-assembled baseline

- **Status:** Accepted (2026-07-05, closed-alpha launch prep). Executed once; full assembly detail (generated DDL + hand-carried extensions / 4 hypertables / 7 partial indexes / BTC-ETH seed net-effect / deliberately-dropped data migrations) lives in the baseline's header comment: `prisma/migrations/20260705000000_squashed_baseline/migration.sql`.
- **Safe window is now closed:** the squash was possible only while the owner was the sole user (a fresh DB can be built from a clean baseline). Any future history rewrite forces live-DB reconciliation, and a `migrate diff` equivalence proof is BLIND to CHECK constraints — the registry in `prisma/partial-index-guard.sql` is the only automated net (ADR-54).
- **Rejected:** naive `rm -rf migrations && prisma migrate dev` regen (silently loses everything Prisma can't express — extensions, hypertables, partial indexes, seeds; ADR-16); carrying the historical seed/data migrations verbatim (no-ops on an empty DB; fixed-id benchmark rows predate ADR-23); `prisma/seed.ts` for the benchmark rows (two seed mechanisms — boot code + prisma seed — for two rows wasn't worth it; revisit if reference seeds multiply).
- Fresh-replay equivalence procedure: `scripts/verify-migration-checksums.sh` header. The "never edit an applied migration" rule now applies to the baseline file itself.

## ADR-54 — Lowercase `User.email` invariant: normalize at every layer + a DB CHECK constraint

- **Status:** Accepted (2026-07-05). `User.email` IS lowercase, enforced at three layers (DTO `@Transform` ingress, service normalize-on-write/lookup, DB `CHECK (email = LOWER(email))`). Mechanics + rationale live in migration `20260705120000_lowercase_user_email` comments and the CHECK-constraint guard block in `prisma/partial-index-guard.sql` (Prisma's differ ignores CHECK constraints — no drift-drop, but a migration squash would omit them silently; the guard is the only automated net).
- **Rejected:** `citext` / a functional unique index on `LOWER(email)` — allows mixed-case storage and pushes normalization onto every reader; the app-level contract is simpler when the column IS lowercase. Convert-at-login lazy backfill — leaves the broken-login window open until each account is touched. Manual go-live SQL step — violates "automate invariants, don't rely on memory".
- **Accepted residual (Unicode case-fold divergence):** the app folds with JS `.toLowerCase()`, the constraint with Postgres `LOWER()` — two different case-folding implementations. `@IsEmail()` permits UTF-8 local parts, so a rare character whose folds differ (Turkish dotted-I family) could pass the app layer yet fail the constraint → a loud 500 on signup. Accepted: real-world email local parts are ASCII, and the failure is loud-and-early, never silent corruption (ADR-06 spirit).

## ADR-55 — Market hours keyed by the listing's exchange (symbol suffix), not its quote currency; wrap-aware live trading-day [retired]

- The `market-data/market-hours.ts` file header + `liveTradingDayUtc` doc; the divergence/no-DB-lookup rationale in `common/symbol.ts` `exchangeCodeFromSymbol`; summary in `MARKET_DATA.md` § "Market-hours gating (live refresh)".

## ADR-56 — Dotted US class shares (`BRK.B`) supported end-to-end via venue-authoritative resolution

- **Status:** Accepted (2026-07-06). Mechanics + why live in code: `market-data/symbol-venue.ts` (layered venue resolution: stored venue authoritative → single-letter non-seeded dot-suffix ⇒ US class share; `F`/`L`/`T`/`V` collisions; preferred shares deliberately unsupported), `stock-asset-backfill.service.ts` (enumeration venue reconciliation), `stock-backfiller.ts` + `providers/yahoo.provider.ts` (Yahoo dash form at the provider boundary, stored facts keep the dotted canonical key), and `MARKET_DATA.md`.
- **Rejected:** treating ANY unrecognized dot-suffix as US — a future venue's suffix would silently mis-file as a US listing ("wrong data beats missing data" is false here); hence the rule is scoped to what the string can prove (single letter, non-seeded).
- **Accepted residuals (invisible in code):**
  - A `V`-collision class share (`MKC.V`) whose no-history backfill row went EXHAUSTED before the venue reconciliation is never re-claimed by the ADR-29 daily cadence (`latestFilled` null fails the `< yesterday` predicate) — it self-heals only on re-prime (position create / cache self-heal).
  - A US class share and a real TSX-Venture listing sharing the same `X.V` string cannot both exist (`canonicalSymbol` is globally UNIQUE); the reconciliation biases such a row to US, matching the venue-authoritative rule.

## ADR-57 — Throttler counters in Redis with an in-memory fallback (never fail closed, never fail open)

- **Status:** Accepted (2026-07-07 — closed the TODO.md P2 item). The model, the fail-closed/fail-open rejections with reasons, the degraded-baseline guarantee, the shared-connection lifecycle, and the flip/multi-instance residuals are all in the doc comment of `src/redis/resilient-throttler-storage.ts` (+ its spec, incl. per-call recovery); policies unchanged.
- **Eviction invariant:** `throttle:` counters assume the shared Redis DB keeps the default `noeviction` policy (the compose stack sets no `maxmemory` policy). If that DB ever moves to an `allkeys-*` eviction policy, counters could be silently evicted under memory pressure — move them to their own DB/policy first.
- **Security residual (accepted):** the per-call store decision is never latched, so an attacker who can INDUCE repeated Redis availability flips (e.g. pushing Redis into its timeout envelope) gets a fresh counter window per flip, not just one. Accepted because the alternative on the login surface is fail-closed lockout, and each store still enforces its own limit at all times.
- **Also rejected:** hand-rolled Lua storage (we'd own the atomicity/block-window correctness `@nest-lab/throttler-storage-redis` already encodes); a dedicated second Redis connection for the throttler (nothing gained at our scale — the shared connection's `maxRetriesPerRequest: 3` already fails fast into the fallback during an outage).

## ADR-58 — `trustProxy` is opt-in via `TRUST_PROXY`, default off (X-Forwarded-For is attacker-controlled without a proxy)

- **Status:** Accepted (2026-07-07 — surfaced by the ADR-57 code review).
- `trustProxy` is env-driven and defaults OFF. Threat model + accepted `TRUST_PROXY` forms: `src/common/trust-proxy.ts` (+ `main.ts` comment). The coupled deploy step — set `TRUST_PROXY=true` only when Caddy fronts the API AND the api container's published port is not reachable from outside the droplet, in the SAME step — is DEPLOY.md §6.
- **Amended 2026-08-22 (CI/CD pipeline):** the api service's `ports:` publish is no longer *removed* to satisfy that coupling; it is rebound to loopback via `API_BIND_ADDR` (default `127.0.0.1`), so `curl localhost:3001` still works on the droplet and the integration-smoke CI is unaffected. This traded a reviewable code change (a deleted `ports:` block, visible in `git diff`) for two independent values in a git-ignored `.env` that nothing type-checks — so the coupling is now enforced at the only automated deploy path: `scripts/deploy.sh` refuses to deploy when `TRUST_PROXY` is truthy while `API_BIND_ADDR` is set to a non-loopback address. A hand-run `docker compose up -d` still bypasses that guard; accepted, because `deploy.sh` is the only path CI uses and the only one DEPLOY.md §5 documents. Secondary version floor: the "Caddy sanitizes X-Forwarded-For" premise holds for Caddy >= 2.7 (older versions appended, and Fastify takes the leftmost entry) — noted at the `Caddyfile` block.
- **Rejected:** keeping `trustProxy: true` until the Caddy switch (leaves the forgery bypass open for zero benefit); `NODE_ENV`-based inference (the trust decision tracks the network topology, not the build mode); trusting a fixed compose-network CIDR (compose assigns subnets dynamically — an env var the operator sets when the topology actually changes is honest about who knows the truth).
- **Accepted residual:** with Docker's userland proxy enabled, every external client's `req.ip` is the bridge gateway IP, collapsing per-IP limits into one shared bucket in EITHER trust mode (under iptables DNAT it is the real client IP) — pre-existing, worth verifying on the production daemon.

## ADR-59 — bcrypt cost 12 for passwords (single `BCRYPT_COST` constant) + rehash-on-login; OTP codes stay at cost 10

- **Status:** Accepted (2026-07-11). Mechanics + accepted residuals live in code comments: `src/auth/bcrypt.constants.ts` (single `BCRYPT_COST = 12`, lazy rollout), `auth.service.ts` (rehash-on-login, hash-guarded write, timing pad + stale-hash timing residual), `email-otp/email-otp.service.ts` (OTP stays cost 10); spec-asserted in `auth.service.spec.ts` / `email-otp.service.spec.ts`.
- **Kernel (not in code):**
  - **No env var, on purpose** — the cost is a security invariant reviewed in code, not an operator tunable; an env-var cost was rejected because it invites silent weakening and dev/prod drift.
  - **Rejected:** batch re-hash migration (impossible — hashing needs the plaintext, which only the user has); forcing a password reset on legacy cost-10 users (hostile UX for zero gain at this threat level); bumping the OTP cost to 12 (quadruples attacker-driven CPU on unauthenticated endpoints for zero real gain).
  - **Accepted DoW growth:** the unauthenticated per-IP bcrypt CPU envelopes grew ~4× — `/auth/login` (10/min/IP) worst-cases ~2.5s attacker-driven CPU per IP-minute (~5s on the one-time legacy-rehash login, two ops), `/auth/signup` (5/min/IP) ~1.25s — accepted at the ~100-concurrent scale target; OTP endpoints unchanged.
  - **Race framing:** the hash-guarded login write exists because a blind update would let an attacker holding the stolen OLD password revert a victim's concurrent password reset (re-hash of the old plaintext clobbers the new hash while the reset's `passwordChangedAt` bump survives).

## ADR-60 — Automated Postgres backups: host-cron `pg_dump -Fc` → GPG AES-256 → S3-compatible bucket, script-managed GFS retention, dead-man alerting

- **Status:** Accepted (2026-07-12 — closes the TODO.md P2 item). Mechanics live in the `scripts/pg-backup.sh` header + `DEPLOY.md` §7 (setup, cron line, restore procedure incl. the TimescaleDB pre/post-restore bracketing).
- **Kernel decisions:**
  - **Logical `pg_dump -Fc` as the primary artifact** (not a volume/filesystem snapshot): it is the SAME artifact the §4b go-live restore and `HISTORICAL_DATA_SEED.md` are written against, so the restore path stays one procedure; Droplet snapshots remain the independent second layer, not the primary.
  - **Script-managed count-based GFS retention (7 daily / 4 weekly / 12 monthly)** over bucket lifecycle rules: lifecycle expiry cannot express tiering, and count-based pruning (keep newest N) is robust to cron gaps — an age-based rule could expire the only recent backups while the cron was silently dead. Weekly/monthly **promotion** is threshold-based for the same reason (promote when the tier's newest artifact is older than the period, not "is today Sunday/the 1st") — a run missed on the calendar boundary self-heals on the next run instead of leaving a permanent hole in the ladder.
  - **Client-side GPG symmetric AES-256 before upload** (dumps hold real journal data + bcrypt hashes): a leaked bucket credential exposes ciphertext only. The passphrase lives in `.env` + the owner's password manager.
  - **Dead-man's-switch alerting** (optional healthchecks.io ping: `/start`, success, `/fail` via an EXIT trap): a backup system's classic failure is silent death; the alert fires on a MISSING ping, so it catches every death mode, not just ones the script can see. ("Automate invariants, don't rely on memory.")
  - **`aws` CLI over the S3 wire protocol** (endpoint from `.env`): the CLI is used purely as a client for the S3 **protocol**, which is a de-facto standard — Amazon is not involved unless the endpoint points there. Destination is **Cloudflare R2** (free tier ~10 GB, no egress fees; chosen over DigitalOcean Spaces' $5/mo minimum for a workload measured in megabytes) and nothing is R2-specific — swapping to Spaces / Amazon S3 / Backblaze B2 is the endpoint + key pair, plus `BACKUP_S3_REGION` where the provider signs with it (Amazon does; R2 and Spaces ignore it). Accepted trade-off: R2 puts backups in the same Cloudflare account as DNS, CAPTCHA and email routing, so an account-level loss reaches further than a split would.
  - **`.env` parsed key-by-key, never `source`d**: compose-style values may contain spaces (`MAIL_FROM_NAME=R Trading Journal`) and must never be executed as shell.
- **Rejected:** pgBackRest / wal-g (PITR machinery oversized at the ~100-user target; accepted RPO is the daily cadence); a compose sidecar cron container (dies with `docker compose down` — exactly when backups must keep running; host cron is independent of stack state); plain-SQL `pg_dump | gzip` (the previously documented manual command — `-Fc` is compressed already and restore-tool-friendly); unencrypted upload relying on a private bucket (single credential between an exfiltrated bucket and plaintext user data).
- **Accepted residuals:** up to 24 h data loss (daily cadence, no WAL archiving); GPG passphrase loss makes every backup unreadable (mitigated by the documented password-manager copy, deliberately NOT stored provider-side); no automated full-restore verification — the in-script check proves decrypt + `PGDMP` magic only; the real restore drill is a documented quarterly manual step (`DEPLOY.md` §7).

## ADR-61 — Missing live price: metrics fail loud (503, FX parity), open-positions list serves structural nulls — never a fabricated-0 NAV

- **Status:** Accepted (2026-07-18 — closes the TODO.md P2 item; the `getBatchPriceDetails` contract comment's "callers never silently receive 0 prices" is now true on the NAV path). Mechanics live in code: `market-data.service.ts` (`onMissing: 'throw' | 'omit'` + the poll window), `portfolio.service.ts` (`PRICE_POLL_TIMEOUT_MS = 3000`, `loadPortfolioState.missingPriceTickers`, the metrics 503), `calculators/pnl-calculator.ts` (`derivePnl` null contract), wire shapes in `API_CONTRACTS.md`, provider notes in `MARKET_DATA.md`.
- **Kernel decision — split policy by surface:** `GET /portfolio/nav` refuses to aggregate (503 `PRICE_DATA_UNAVAILABLE` with the de-duped tickers) the moment ANY open position lacks a current price, exactly like the FX gap on the same computation; `GET /positions/open` never 503s — it serves null mark-to-market fields on the affected row and null NAV-derived fields (`percentOfNav`/`riskInR`/`positionSizeInR`) on EVERY row, because it is the remedy surface (close the dead ticker / set the CUSTOM manual price) and must stay usable. Both run the same 3s Redis poll first, so the read-side self-heal primes close a cold cache in-request — the common transient case now shows a short wait then CORRECT data, not a fabricated-0 flash.
- **Rejected:**
  - **503 on both endpoints** — self-locks the remedy path (a permanently-unpriceable ticker would brick the very page where the user fixes it).
  - **Partial NAV + a `missingPriceTickers` flag on the metrics DTO** — keeps a wrong headline number on screen (a banner-annotated lie), and cascades: ADR-37 requires the return RATES to null on a gap, so every downstream metric would need per-field gap plumbing for a state that is transient in practice.
  - **Accepting the 0 as an ADR residual** — contradicts the owner's repeated never-display-incorrect-data rule; the silent understatement of the headline NAV is exactly convention 14's target.
  - **Per-row partial `percentOfNav`/R values against the partial NAV** — those are wrong numbers, not approximations; null-on-every-row is the honest form.
- **Accepted residuals:**
  - **A permanently-unpriceable held ticker (delisted stock, CUSTOM with no observation) blanks the dashboard KPIs** (3s poll, then 503 + banner naming the ticker) until the user closes it or sets a manual price — deliberate: loud and actionable beats silently wrong. Revisit with an "exclude from NAV" escape hatch only if it bites in practice.
  - **Every request during a genuine gap pays the full 3s poll** (there is no way to distinguish "will self-heal in a moment" from "will never heal"); bounded by `PRICE_POLL_TIMEOUT_MS`.
  - **Snapshot winners/losers counters count only priced rows** while the P&L sums gap out to `--` — a null-P&L row lands in the same "neither" bucket a flat position already occupies; mild visual inconsistency accepted over fabricating a bucket.
  - The historical NAV sweep (ADR-37/38) keeps its own lenient chain-across-gaps policy — this ADR governs only the LIVE read path.

## ADR-62 — Live crypto pricing routes through a priority-ordered provider registry, never a named provider

- **Status:** Accepted (2026-07-19 — closes the TODO.md P3 item; completes the ADR-23/24 "no single provider is load-bearing" decouple for the live path — the historical backfill was already generic). Mechanics live in code: `market-data/crypto-live-price.router.ts` (fetch walk + the shared gate rule), `market-data.module.ts` (`LIVE_CRYPTO_PRICE_PROVIDERS` — THE place to add/reorder providers), provider notes in `MARKET_DATA.md` (Crypto).
- **Why:** `crypto-refresh.service.ts` (5-min tick + read-path prime) and the two `CRYPTO_ASSET_NOT_PRICEABLE` gates (position create, import symbol resolver) each hard-coded `provider: 'coingecko'` — three call sites to edit for any provider swap, and gates that could drift from what the fetch path could actually price.
- **Kernel decision:** one router owns both rules. `fetchPrices` walks the DI-bound registry in priority order (per-provider batch; an asset falls through to its next mapped provider when a provider throws or omits its quote; a provider outage is a `failedProviders` return value the callers turn into their own failure semantics — never a fabricated price, never a swallowed signal). `isLivePriceable` defines priceable as "SOME registered live provider has a mapping" — the exact precondition `fetchPrices` routes by, so gate and fetch cannot drift. Registry today: `[CoinGeckoProvider]` — runtime behavior unchanged; a new provider is one `LiveCryptoPriceProvider` adapter + one registry entry.
- **Rejected:** deriving live symbols from `CryptoAsset.symbol` the way the backfill does (live batch pricing is id-keyed; symbol-derived lookups re-open the ADR-23 shared-symbol impostor ambiguity the mappings exist to close); counting ANY `CryptoProviderMapping` row as priceable (a backfill-only mapping — e.g. `cryptocompare` — would open the create gate for an asset the live path cannot price).
- **Accepted residuals:** the prime cooldown keys on "a provider threw", not "assets left unpriced" (a fallback-healed blip still pauses self-heal one cooldown — documented in code).
- **Amendment (2026-07-19) — Binance keyless live fallback registered second, addressed by symbol-derived USDT pairs.** The single-provider residual above is closed: real redundancy required derivation because no `binance` mapping rows exist in practice (the ranked sync writes only `coingecko` rows) — a mapping-only adapter would be permanently dormant. The interface gains an optional `deriveProviderAssetId` (mapping override wins; mirrors the backfiller's §3.4 mapping-else-derived pattern; CoinGecko still has none — its symbol lookup re-opens the ADR-23 impostor ambiguity, so the original rejection stands *for it*). The gate stays **mapping-only and deliberately stricter than the fetch**: a derived pair is unverifiable without a live call (Binance may not list the coin), so derivation heals prices but never admits a position — drift is one-directional and safe. Per-pair requests, NOT Binance's `?symbols=[...]` batch (rejected: one unlisted pair 400s the whole batch, and derived pairs aren't guaranteed listed); only HTTP 400 is "not listed" — 429/418/5xx surface as provider-down. **Residuals:** the shared-symbol edge (a derived pair could be a different coin than our canonical asset — same residual crypto history accepts); during a CoinGecko outage, unlisted derived pairs cost one 4xx each per tick (bounded: pool of 5, weight budget); `unmapped`/"lacks a mapping" warns go quiet for addressed-but-unlisted assets (the loud surface for a persistently unpriceable HELD asset is the ADR-61 dashboard 503 — noted in code).

## ADR-63 — Production deploy is a manual `promote.yml` dispatch, because GitHub's approval gate needs Pro on a private repo

- **Status:** Accepted (2026-08-23). Mechanics + the operator flow live in `DEPLOY.md` §8 ("Production is promoted by hand"); the reasoning is repeated at the top of `.github/workflows/promote.yml`.
- **Why:** build-once/deploy-twice depends on a stop between staging and production. GitHub's stop is an Environment protection rule (*Required reviewers*), and on a **private** repository protection rules require GitHub **Pro** — verified, not assumed: the REST API answers `422 … ensure the billing plan supports the required reviewers protection rule`. This covers the **whole** protection-rule family, not just reviewers — a `deployment_branch_policy`-only request (no reviewers) is rejected with the same 422, so "restrict this environment to `main`" is equally unavailable and `promote.yml` self-enforces both halves instead — an ancestry check on the SHA (payload) and a hard failure when dispatched from a ref other than `main` (source). Both live in the dispatched file, so they stop mistakes, not an actor who can push a branch; that residual is irreducible without a protection rule. On the Free plan a `deploy-production` job inside `deploy.yml` therefore does not wait for anything; it runs unattended right after staging. Silent absence of a gate is worse than no gate, because the pipeline still *reads* as gated.
- **Kernel decision:** production lives in its own `workflow_dispatch`-only workflow taking the SHA as an input. The deliberate act of running it IS the gate. It stays a promote, never a rebuild: the images for that SHA already exist, and the run refuses a SHA that is not full 40-char hex, not an ancestor of `main`, or whose images are absent from GHCR (the set is read out of `docker-compose.yml`, not listed in the workflow, so an added image service cannot slip past) — all before the droplet is touched. `deploy.yml`'s staging job prints the SHA to promote in its run summary, so the value is copied rather than retyped.
- **Rejected:** GitHub Pro (~US$4/mo — declined at this stage against two droplets already costing money; the storage cap, not the gate, is the thing likeliest to force this later: Free gives 500 MB of GHCR packages against ~60–120 MB of new layers per push. **No prune job exists yet** — TODO.md P2 carries it, and until it lands the cap is unmitigated. That matters here specifically: pruning or exhausting the cap deletes the images for an already-validated SHA, and the promote then refuses it). Making the repo public to unlock the rules (publishes all history, including any credential ever committed). Leaving `deploy-production` in `deploy.yml` ungated (the pipeline would look gated and not be).
- **Accepted residual — config/image skew widened.** `deploy.sh` takes `docker-compose.yml`, the `Caddyfile` and itself from `main`'s head while the containers run the promoted SHA's images. Same-run production hid this; hand promotion makes divergence normal. Surfaced as a warning on both sides rather than fixed — pinning config to the SHA would make `deploy.sh` check out an older copy of itself mid-run, the hazard its brace-group wrapper exists to survive. `DEPLOY.md` §8.
- **Accepted residual:** the stop is a habit, not an enforced rule. Nothing verifies the operator read the staging smoke result, and the ancestry + registry checks prove a SHA was *built and merged*, not that *staging ever ran it*. On a move to Pro the cleaner arrangement is to fold production back into `deploy.yml` as a gated job and delete `promote.yml`.
- **Duplication note:** `promote.yml` keeps its own copies of `PROD_WEB_ORIGIN` / `PROD_API_ORIGIN` so the file reads on its own, and asserts in a guard step that each still appears verbatim in `deploy.yml`'s canonical `env:` block — an automated guard rather than a "remember to update both" comment. `REGISTRY_NAMESPACE` is deliberately NOT copied across: the image SET is derived from `docker-compose.yml`'s `ghcr.io` lines, so `promote.yml` never reads it, and asserting a value nothing consumes would block a release over an irrelevant fact. `promote.yml` parses the raw YAML where `deploy.sh` parses `docker compose config` (compose cannot resolve on a runner — several variables carry `:?` guards and there is no `.env`), so the text parse cross-checks matched-vs-parsed line counts to stay fail-closed.

## ADR-64 — Postgres tuning is pinned in compose, and hypertable chunks are 1 year, not the 7-day default

- **Status:** Accepted (2026-08-27 — resolves a production outage). Mechanics live at the code: the pinned settings + their reasoning in `docker-compose.yml`'s `postgres` service, the interval change in migration `20260827000000_hypertable_chunk_interval_1_year`, the one-off consolidation of already-created chunks in `scripts/rechunk-hypertables.sh`, and the standing guard in `prisma/chunk-interval-guard.sql` (`npm run verify:chunk-intervals`; integration-CI step "Chunk-interval guard"). Operator flow: `DEPLOY.md` §7b.
- **Why:** a few hours after the first production deploy every dashboard figure read `0` and the performance chart failed. Cause: `create_hypertable()` in the squashed baseline never passed `chunk_time_interval`, so all four hypertables took TimescaleDB's **7-day default**; with benchmark history reaching back to 1999 that is **3767 chunks** (1391 stock / 1391 fx / 841 crypto / 144 nav). TimescaleDB locks chunks at **plan time** — the chunk plus one lock per index (3 each here) — and the count is independent of rows actually read, so one unprunable scan needed `1391 * 3 = 4173` locks. The whole server's lock table is `max_locks_per_transaction * max_connections`; production had `128 * 25 = 3200`. A single query therefore exceeded the entire server's lock table and failed with `out of shared memory` (SQLSTATE 53200), deterministically, on every request.
- **Why it did not reproduce locally:** identical data and identical chunk counts — the divergence was pure configuration. The image ships `001_timescaledb_tune.sh` in `/docker-entrypoint-initdb.d/`, which runs **once at first init** and sizes settings from the RAM the container can see. The dev machine got `max_connections=100` / `shared_buffers=1959MB` (12800 lock slots, just above the 4173 requirement); the 512M-capped production container got `25` / `128MB` (3200 slots, below it). Nothing in the repo recorded either value, so the two environments were never comparable and the difference was invisible until it was an outage.
- **Kernel decision:** two independent changes, because they fix different halves. (1) **Pin** `max_locks_per_transaction=1024`, `max_connections=25`, `shared_buffers=128MB` as `-c` flags on the compose `command:`. Command-line flags outrank both `postgresql.conf` and `postgresql.auto.conf`, so this holds on the *existing* production volume whose baked-in conf was tuned differently — verified, not assumed. (2) **Widen** `chunk_time_interval` to 1 year (TimescaleDB normalises this to 360 days), giving ~28 chunks per table and cutting lock and relcache pressure ~50x. The pin is the safety net; the interval is the fix. Chunk count also drove *memory*: per-backend relcache scales with chunks touched, which is why a trivial `MIN(date)` backend held 93 MB and was OOM-killed inside the container's 512M cap.
- **Rejected:** *adding a lower time bound to the nearest-prior seed query* (`nav-history.service.ts`) so chunks prune — its contract is "the latest row **strictly before** X, however far back", and a delisted, illiquid or partially-backfilled ticker can have its last close arbitrarily far in the past; a fixed bound returns no seed and punches gaps in exactly the positions that most need carry-forward (conv-14-safe, but wrong). A widening probe would restore correctness at the cost of extra round trips and test surface on a documented-cold path — unnecessary once the chunk count is sane. *Raising the postgres container memory limit* — the limits already total 1728M of the droplet's 1967M, so raising one over-commits the host and converts a contained cgroup OOM into a host OOM where the kernel picks the victim. *An index on `(key, date)`* — it would improve speed but not locks, since chunk locking is a plan-time cost independent of rows read. *Doing the chunk consolidation in the migration* — migrations run at api-container start, where a slow, memory-hungry data rewrite turns any failure into a service that will not boot.
- **Guarded, not remembered.** `chunk_time_interval` is invisible to `schema.prisma` — the same drift class as ADR-16's partial indexes — so the decision is enforced by a guard rather than a convention. It holds **two** checks with deliberately different reach: an interval FLOOR (90 days) that separates an interval somebody chose from one inherited by omission, and which catches both a future `create_hypertable()` that omits the interval and an ADR-53-style squash that drops the `set_chunk_time_interval` calls; and a chunk-COUNT ceiling (500/hypertable) that catches the state the floor cannot see — interval correct, old chunks still present. Only the floor can fire in integration CI (that database is freshly migrated and empty); the count check is an operational health check with a documented manual trigger in `DEPLOY.md` §7b, **not** an automated production check. The distinction is recorded because a guard that appears to cover production and does not is worse than one that says so.
- **Accepted residual — the migration does not fix existing chunks.** `set_chunk_time_interval` governs only chunks created from that point on, so the migration guarantees fresh installs are correct and stops existing installs growing worse, but consolidating already-created chunks is a manual `scripts/rechunk-hypertables.sh` run. That script round-trips each table through a TEMP table (TimescaleDB has no re-chunk-in-place; boundaries are chosen at INSERT time), which is why it takes a backup and stops the api container first.
- **Accepted residual — the pin does not reach local dev.** The dev Postgres is a standalone `docker run`, not part of this compose project, so it keeps whatever `timescaledb-tune` gave it. The prod/local config gap is therefore *documented and deliberate* rather than closed; what changed is that production's values are now declared instead of accidental.
- **Accepted residual — the pin makes `ALTER SYSTEM` a no-op for these three settings.** The precedence that lets the compose flags fix the existing volume also silently overrides the operator: `ALTER SYSTEM SET max_locks_per_transaction = …` + restart — the exact command used live to stop this outage — now changes nothing. Recorded in `DEPLOY.md` §7b as an incident-response note, because the failure mode is lost time under pressure, not a wrong value.
- **Corollary — `scripts/pg-backup.sh` shared the exposure.** `pg_dump` locks every dumpable relation in ONE transaction, so the nightly backup needed roughly one lock per chunk plus the ordinary tables — about **3900** against production's **3200** — i.e. the backup path was at or past the ceiling before the fix, independently of the dashboard. (Note the different unit from the 4173 figure above: `pg_dump` takes `ACCESS SHARE` per relation and does not lock indexes separately, so it does NOT pay the heap + two-indexes cost that a scan and `TRUNCATE` do. `scripts/rechunk-hypertables.sh` still sizes its preflight at `chunks * 3`, deliberately conservative — erring high only ever makes it refuse a run that might have squeaked through, which is the safe direction.) `scripts/rechunk-hypertables.sh` has the same requirement and therefore refuses to start unless the lock table can cover the current chunk count, rather than failing partway through after stopping the api.
- **Accepted residual — `max_connections=25` is now an explicit ceiling.** It matches what production already ran (12 in use at steady state on 1 vCPU) and it is a deliberate input to the lock-table size, but it was previously an accident of auto-tuning and is now a decision that a growing connection pool would have to revisit.

## ADR-65 — Every request is timed in the log; `Server-Timing` is dev-only because it is an auth timing oracle

- **Status:** Accepted (2026-08-27). Mechanics at the code: `src/common/request-timing.ts` (+ its spec), wired in `src/main.ts`; operator knobs in `.env.example` / `docker-compose.yml`.
- **Why:** production dashboard refreshes were "usually ~1s, sometimes 5s" and the codebase had **no request-duration signal at all** — no interceptor, no access log. Every candidate cause (a 3s price-poll timeout, a lazily-filled 15-minute FX cache, sequential Redis reads, a 3-connection Prisma pool on a 1-vCPU droplet) was inferred from reading code, and several could produce the same symptom. Measuring first is cheaper than fixing four things and not knowing which one mattered.
- **Kernel decision — Fastify hooks, not a Nest interceptor.** An interceptor wraps only the handler, so it cannot see time spent in guards (JWT verify), validation pipes, or serialization — exactly where a latency surprise hides. `onRequest` / `onResponse` / `onRequestAbort` bracket the whole lifecycle. Registering before Nest defines routes is load-bearing: Fastify runs a hook only against routes registered *after* it.
- **Kernel decision — `Server-Timing` is emitted only in local dev/test, and the gate fails CLOSED.** The header is genuinely useful (it separates "the API is slow" from "the connection is slow" in a browser waterfall), but it publishes a **network-noise-free, 0.1 ms-resolution read of server handling time to any caller**. `AuthService.validateUser` deliberately burns a `TIMING_PAD_HASH` bcrypt compare on the user-not-found and account-locked branches so those cannot be distinguished by response time (ADR-34's constant-time anti-enumeration invariant). That defence assumes the attacker only has noisy end-to-end wall time; the header would hand them a clean measurement of precisely the padded region — and the lazy cost-10→cost-12 bcrypt rollout means a legacy-hash user's compare does not even match the pad exactly. The API port is internet-reachable, and `Access-Control-Expose-Headers` governs only whether a *browser* surfaces the header, not whether it is sent. The gate ALLOW-LISTS `development`/`test` rather than testing `!== 'production'`: an unset `NODE_ENV` (a bare `node dist/main.js`, a one-off `docker run` without the compose env block, a future systemd/k8s unit) or a `Production` casing typo must resolve to OFF, because the failure mode of the other direction is a silently armed oracle. Boot logs a loud warning whenever the header IS armed — an armed oracle must never be a silent state. **Staging does not get the header either**: staging and production run the same compose file with `NODE_ENV: production` hardcoded (also hardcoded in the Dockerfile, so `.env` cannot flip it). Local dev and the test suite are the only places it appears.
- **Known divergence — this gate fails closed; its neighbours in `main.ts` still fail open.** Swagger (`if (!isProduction)`), the `COOKIE_SECRET` and `TURNSTILE_SECRET` production fail-fasts, and the `CORS_ORIGINS` warning all key on the same `NODE_ENV` with the OPPOSITE default polarity. On the exact scenario this gate was hardened for — a bare `node dist/main.js` with no `NODE_ENV` — the `Server-Timing` leak is now closed while Swagger is exposed, the app boots on the published dev cookie placeholder, and CAPTCHA accepts every token. Those are pre-existing exposures, not new ones, but the inconsistency IS new and is recorded here rather than left for someone to infer an equivalence that does not hold. **They were deliberately not flipped in this commit**: `npm run start:dev` does not set `NODE_ENV`, so local dev runs unset, and inverting the polarity would make the secret fail-fasts fire and the app refuse to boot for ordinary local development. Closing that properly needs a positive environment signal (an explicit `APP_ENV`, or a boot-time assertion that `NODE_ENV` is one of a known set) rather than a polarity flip — tracked in `TODO.md`.
- **Rejected:** *a denylist of auth routes for the header* — a new sensitive endpoint would silently join the timed set, and the failure is invisible until exploited; the environment gate cannot be forgotten. *Dropping the header entirely* — it is the cheap half of the browser-side correlation and is safe wherever the surface is not public. *Sampling the log* — a sampled log cannot answer "why was THAT refresh slow", which is the entire question.
- **Kernel decision — the instrument owns its own `hrtime` timer.** Fastify's `reply.elapsedTime` returns a literal `0` when its timer was never started, which is indistinguishable from a genuinely instant request (convention 14 / ADR-06), and it does not exist on the abort path, which has no reply. One `onRequest` stamp serves every exit path; an unmeasurable request logs `unmeasured`, never `0.0ms`.
- **Kernel decision — client aborts are logged separately.** Verified against Fastify 5.6.2: when a client disconnects mid-request, `onSend` fires but **`onResponse` never does**, so an `onResponse`-only instrument writes no line at all. That is precisely the tail it exists to catch — a refresh so slow the user gave up and pressed F5 again — and omitting it would make p99 look better than it is. `onRequestAbort` covers that branch, at WARN. In `slow` mode the threshold applies to aborts too, so a client that opens and drops connections quickly (port scanner, browser preconnect, a flapping probe) does not become unfilterable WARN volume whose only escape is `off`; in `all` mode every abort is logged.
- **Kernel decision — the log line carries the ROUTE PATTERN, never `req.url`.** Raw URLs carry query strings (some flows put tokens/emails there) and would give one distinct label per row id. `/positions/:id` has neither problem. Unmatched requests are labelled `<unrouted>` rather than falling back to the raw URL, which would reintroduce both.
- **Retention is part of the decision, not an afterthought.** Adding a guaranteed line per request to a stack that previously logged almost nothing turns log growth into a disk-exhaustion path on the single Droplet — the same volume Postgres writes to — because Docker's `json-file` driver is unbounded by default. The `api` service therefore pins `max-size: 50m` / `max-file: 5` (~250MB, ~1.25M lines at ~200 bytes/line — weeks at today's traffic, but only ~7 hours at a sustained 50 req/s; the figure is derived in the compose comment rather than asserted) in the same change that creates the volume, and `NO_COLOR=1` keeps ANSI escapes out of archived lines (Nest colourises on the absence of that variable, with no TTY check).
- **Accepted residual — the sink is Nest's `ConsoleLogger`, which is not built for per-request volume.** It does per-line locale formatting and a `process.stdout.write` that is synchronous to a pipe on Linux; under enough load that stalls the event loop. Note the misattribution this creates: the write happens in `onResponse` *after* the duration is read, so a request never pays for its own line — it pays for everyone else's, and the cost surfaces as inflated durations on UNRELATED requests, indistinguishable from the real slowness being hunted. Not addressed here because the alternative (enabling Fastify's pino logger) changes logging behaviour application-wide, and the target is ~100 concurrent (CLAUDE.md rule 11). The escape hatch is `REQUEST_TIMING=slow|off`, an env change plus a container restart rather than a redeploy. **Revisit trigger** (deliberately one that can actually be observed, since "the timing data shows it" cannot be — the distortion is invisible in the very numbers it corrupts): sustained request rate above ~20/s, or the log ring turning over faster than a day. Either means move to `slow` and reconsider the sink. When reading that line rate, discount the container HEALTHCHECK: it polls `/` every 15s (~5,760 lines/day), which on a low-traffic deployment is the single most frequent line in the ring and is content-free. There is deliberately no route-level exclusion — a hardcoded skip-list is a worse smell than a known, documented constant.
- **Accepted residual — the `main.ts` wiring is not covered by a test.** The spec exercises the hooks against a real Fastify instance, but nothing asserts that registration happens before Nest defines its routes. Moving `registerRequestTiming` below `app.listen()` (or inside an encapsulating `register()`) would leave every test green while production silently logged nothing. A full Nest bootstrap test needs Postgres and Redis and was judged out of proportion; the ordering requirement is documented at the call site instead.
- **Accepted residual — truly pre-routing failures are not timed.** Malformed HTTP, oversized headers (431), and socket-level `clientError` are handled below Fastify's hook layer. Preflight `OPTIONS`, the multipart size limit, and throttler 429s *are* covered. (There is no such thing as a "CORS rejection" to cover: `@fastify/cors` does not reject a non-preflight cross-origin request — it omits the header and the handler still runs.)
- **Accepted residual — no request/correlation id.** Neither the response nor the abort line carries a request id or user identifier, so with concurrent identical requests the data answers "which route pattern is slow" rather than the sharper "why was THAT refresh slow". Adding one touches every log line and the client, so it is tracked in `TODO.md` rather than smuggled into a measurement commit.
- **This instrument has no defined end state.** It is intended to stay: an access log with durations is worth keeping. If it is ever removed, the `Server-Timing` gate and the log-rotation cap must be reconsidered together, since both exist only because of it.

## ADR-66 — FX: pre-warm the cache, coalesce cold-cache fetches, and serve last-known-good (bounded, and labelled) instead of blanking the dashboard

- **Status:** Accepted (2026-08-27). Mechanics at the code: `market-data/fx-refresh.service.ts` (pre-warm), `MarketDataService.getFXRates` / `refreshFXRates` / `lastKnownGoodFXRates`, the `fxRatesAsOf` / `fxRatesStale` fields on `GET /portfolio/nav`, and the web `AnnouncementBanner(s)` DS primitive. Operator view: `MARKET_DATA.md` → FX Rates.
- **Why:** `fx_rates:<base>` had a 15-minute TTL and was filled **only on a cache miss, by a user request**. So every 15 minutes one unlucky dashboard refresh paid a synchronous round-trip to ExchangeRate-API — up to a 10s timeout — inside its own request. That is a periodic multi-second latency cliff landing on a real user, and it hides in averages because it hits one request in many. It was one of the two leading suspects for the reported "usually ~1s, sometimes 5s" dashboard refresh.
- **Kernel decision — a background tick owns cache freshness, not the read path.** `FxRefreshService` refreshes every 5 minutes against the 15-minute TTL. The margin is the point: at 5 minutes **two consecutive tick failures still leave a valid key**, whereas refreshing near the TTL would let any single failed tick hand the next dashboard load a cold cache — reintroducing the exact cliff being removed. It refreshes only the base currencies actually in use (`distinct Portfolio.currency`), not all of `SUPPORTED_CURRENCIES`, so the provider call count tracks real usage.
- **Kernel decision — the pre-warm must bypass the cache read.** Calling `getFXRates` on a tick would find the still-valid key, return early, and let it expire anyway. `refreshFXRates` always fetches and rewrites, which is what resets the TTL. This is the whole mechanism; it is easy to "simplify" it back into a no-op.
- **Kernel decision — single-flight the cold-cache fetch.** One dashboard refresh fans out to `/portfolio/nav` and `/positions/open` concurrently and both need FX, so a cold cache cost two identical provider round-trips on two critical paths. Concurrent callers now join one in-flight promise. Two non-obvious constraints, both regression-tested: the entry is cleared on failure as well as success (otherwise a rejected promise is pinned and every later caller re-awaits the same failure instead of retrying), and **a joining caller must still pass through the stale-fallback branch** — returning the shared promise directly would hand a caller that opted into `allowStale` the raw rejection purely because it arrived second.
- **Kernel decision — serve last-known-good rates on a sustained outage, bounded and labelled.** On a provider failure with an expired cache, fall back to the `FxRate` table (already maintained by `syncFxRatesToDb`) when it passes the gates below. This is **not** a fabricated value — it is a real observed rate with a real timestamp, which is the distinction convention 14 / ADR-06 actually draws. Three gates keep it honest, all measured on the **newest** `updatedAt` (see the two bullets below for why newest, not oldest, and why `updatedAt` rather than cache absence): a **minimum** outage duration, a **24h cap** — chosen against the provider's own roughly-daily republish cadence, past which we would be guessing, and an honest gap beats a plausible-looking wrong NAV — and **newest-batch-only** row selection. A stored `0` (the in-band "provider omitted this currency" sentinel) is dropped rather than served, because `requireFxRate` must reject it anyway and a currency valued at exactly 0 in NAV is the fabricated zero convention 14 forbids.
- **Kernel decision — the ">15 minutes of outage" condition is measured on its own clock, not inferred from the cache.** The obvious implementation ("we only get here after the 15-minute TTL expired, so it must have been >15 minutes") is **wrong**, and was caught in review: `RedisService.get` returns `null` for a BROKEN or unreachable Redis exactly as it does for an expired key, so with Redis degraded a one-second provider blip would look identical to a sustained outage and would show the user an outage banner. The gate is instead the newest `FxRate.updatedAt` — written on every successful fetch, so it is a durable, restart-proof record of last provider contact, independent of cache state. Below `FX_SUSTAINED_OUTAGE_MS` (derived from the TTL) the failure is treated as transient and the request stays loud.
- **Kernel decision — `allowStale` is an explicit LANE, not a default.** Read paths (`/portfolio/nav`, `/positions/open`) opt in: a last-known-good rate beats blanking every base-currency figure, and the response says so. Write paths deliberately do **not**: `convertAmount` (the recurring-FX generator) would bake a stale rate into a permanent record and must keep deferring, and the `/market/fx-rates` proxy feeds conversion forms. Making this a parameter rather than an inferred proxy is the same reasoning as ADR-45's search lane — a future caller must not silently inherit degraded semantics.
- **Kernel decision — `asOf` is the PROVIDER's publication time, never our fetch time.** These are different quantities: the open-access endpoint republishes roughly daily, so a rate fetched one second ago routinely carries a quote ~24h old (verified live during review — a fresh fetch returned a quote published 23h earlier). The first implementation stamped `new Date()` and the DTO called it "when these rates were observed", which would have put a wrong time in front of the user on a banner whose entire job is to state when the rate is from — the exact never-display-incorrect-data failure, dressed as a timestamp. The provider's `time_last_update_unix` is now read and persisted in `FxRate.providerAsOf`, a column deliberately separate from `updatedAt` because the two answer different questions: `providerAsOf` = how old is this number (shown to the user), `updatedAt` = when did we last reach the provider (decides outage severity). Absent → `null`, never invented.
- **Kernel decision — the client is told, in raw facts.** `GET /portfolio/nav` carries `fxRatesAsOf` (the provider publication time; `null` when none were needed or the vintage is unknown — never a fabricated timestamp) and `fxRatesStale` (which path served them). Both are raw server facts, not display strings (convention 15); the dashboard decides to render a banner, and falls back to time-less wording when `asOf` is null rather than inventing a time. **Serving stale data silently was rejected** — the whole reason this is acceptable is that the user can see it.
- **Accepted residual — the poll rate is set by cache freshness, not by the data's change rate.** 5-minute ticks are ~288 provider calls/day/base against an endpoint that republishes roughly daily, and a second API replica would double that. It is deliberate: the TTL is also the outage detector, so the tick has to stay inside it. There is no API key and therefore no quota visibility; the failure backoff bounds the call rate while the provider is down.
- **Accepted residual — the pre-warm makes `syncFxRatesToDb` continuous.** ~161 row upserts per base every 5 minutes, where previously they happened only on a user-triggered cold miss. Trivial for Postgres, but it is new steady-state WAL churn introduced as a side effect.
- **Rejected:** *raising the TTL instead of pre-warming* — it moves the cliff rather than removing it, and lengthens worst-case staleness on the path where the backend itself was down. *Warming all `SUPPORTED_CURRENCIES`* — eight pointless provider calls per tick when one currency is held. *Unbounded serve-stale* — a rate old enough stops being the same number, and nothing would ever surface the gap. *Inferring `allowStale` from the caller* — exactly the silent-inheritance failure the lane exists to prevent.
- **Accepted residual — `FxRate` is written fire-and-forget.** `syncFxRatesToDb` is called without awaiting (it always was), so a DB write failure leaves the fallback table staler than the cache. It self-heals on the next successful fetch, and the 24h bound means an unrecoverably stale table degrades to the honest gap rather than to a wrong number.
- **Kernel decision — a degraded provider must not make the app SLOWER than the cliff it replaced.** Single-flighting only collapses *concurrent* callers; during a sustained outage each sequential refresh would start a fresh doomed fetch and pay the full 10s timeout, so the degraded path would be far worse than the 1-in-N cliff this change removes. A per-base failure backoff (`FX_FETCH_BACKOFF_MS`, mirroring the crypto self-heal's cooldown) sends requests straight to the fallback instead. The pre-warm tick deliberately bypasses it and clears it on success — the tick IS the recovery probe, so if it backed off too, nothing would ever retry.
- **Kernel decision — only the newest write batch is served.** `syncFxRatesToDb` upserts and never deletes, so a currency the provider stops returning keeps a frozen `updatedAt` forever. Judging freshness by the oldest row (the first implementation) would let one such orphan permanently disable the fallback for that base — failing exactly when it was meant to help. Rows more than `FX_BATCH_WINDOW_MS` behind the newest are excluded and logged.
- **Accepted residual — the pre-warm does not cover the recurring-FX write path.** `convertAmount` fetches with the conversion's TARGET currency as the base, which is user-chosen and need not be any `Portfolio.currency`, so those keys are never warmed and an hourly occurrence can still pay a cold fetch inside its `$transaction`. The backoff makes the outage case fail fast (→ the tick defers rather than fabricating), but the cold-cache case is untouched. The pre-warm's promise — "a user request is never the thing that discovers the cache expired" — is therefore about the READ paths specifically.
- **Accepted residual — `/positions/open` spends fallback rates without its own provenance.** The banner is driven by the metrics query, so in the one combination where metrics 503s (e.g. `PRICE_DATA_UNAVAILABLE`) while the positions list serves fallback FX, the user sees the price banner and no stale-FX banner, and that page's base-currency columns are silently stale. Narrow, and the alternative was duplicating the provenance fields onto a second endpoint for a rare state.
- **Accepted residual — one announcement stack, in the layout.** The stale-FX notice renders in `AuthenticatedLayout`'s banner list rather than inside the dashboard page, so every route that spends the degraded rates (notably the positions list) says so. Two independent stacks were tried first and rejected: on the dashboard both were non-empty at once, rendering as two identical groups with no shared ordering.
