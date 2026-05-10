# Portfolio + Balance Redesign — Spec

**Status:** implemented (2026-05-10) — Steps A–E shipped end-to-end. Tracker: `.agents/temp/portfolio-balance-redesign.md`
**Author:** discussion between user and Claude (2026-05-03)
**Supersedes:** `.agents/temp/positions-server-aggregation-refactor.md` (Steps 1–4 of that effort land as foundation; the rest is replaced by Steps A–E here)

## Problem statement

The original positions endpoint refactor moved aggregation from frontend to backend. That move is correct, but during implementation three deeper structural issues surfaced that the original plan did not address:

1. **No persistent cash balance.** NAV today is derived per-request by walking every transaction and cashflow. At 100 concurrent users with non-trivial trade history this becomes wasteful read amplification, and at the calculator level it conflates two concerns: **current state** (cash on hand right now) and **history** (what trades produced that cash).

2. **Multi-position-per-ticker bug.** The Prisma schema allows a user to have multiple `Position` rows on the same ticker (e.g. a long-term and a swing strategy on AAPL). The aggregation layer (ported verbatim from the frontend) keys everything by ticker, silently merging or dropping such positions. A schema-supported feature is broken at the calculator level.

3. **No multi-portfolio support.** The data model assumes one portfolio per user. Adding multi-portfolio later — even just at the data layer — would require touching every FK, every service, every test. Cheap to do now, painful to do later.

The redesign addresses all three plus a denormalization optimization for closed-position reads.

## Goals

- **Correctness:** multiple positions per ticker work end-to-end; NAV stays accurate across all mutations; cash balances reconcile against transaction history at all times.
- **Performance at target scale (100 concurrent / 100k total users):** closed-position reads do not walk transaction history; NAV reads do not walk transaction history; open-position reads only touch the small set of currently-open positions.
- **Future-proofing:** schema supports multi-portfolio from day one even though the UI exposes only the default.
- **No data migration burden:** acceptable to wipe positions + transactions on this rollout (still preserve cashflows and user settings).

## Non-goals

- Multi-portfolio UI surface. Schema only.
- Cross-currency settlement on a single transaction (e.g., "buy USD-denominated AAPL with HKD cash" in one txn). Stays single-currency per trade; FX handled by separate `FXConversion`.
- Historical price storage / time-series DB. Tracked separately as a P3 (see `CLAUDE.md`).
- Soft caps or business-rule enforcement (e.g. limiting open position count). UX layer concern.

## Data model

### New tables

```
Portfolio
├── id: UUID PK
├── userId: FK → User
├── name: String                   ─── default "default" on user signup
├── currency: String               ─── base currency, was UserSettings.currency
├── rPercentage: Decimal           ─── R% setting, was UserSettings.rPercentage
├── createdAt: DateTime
└── updatedAt: DateTime

Balance
├── id: UUID PK
├── portfolioId: FK → Portfolio
├── currency: String               ─── e.g. "USD", "HKD"
├── amount: Decimal                ─── signed; can be negative (margin)
├── createdAt: DateTime
├── updatedAt: DateTime
└── UNIQUE(portfolioId, currency)
```

**Balance row creation policy (eager, scoped):**
On portfolio creation, eagerly insert one `Balance` row per supported currency from the project's currency list, all with `amount = 0`. Any future mutation that affects a balance simply updates the existing row — no `getOrCreate` needed in hot paths.

The "supported currencies" list lives somewhere centralized (TBD: probably a static array in `src/portfolio/constants.ts` or pulled from the existing currency picker in the frontend; pick one source of truth in Step A).

### Modified tables

```
Position
├── (existing fields unchanged: id, ticker, assetType, exchange, currency, ...)
├── portfolioId: FK → Portfolio    ─── replaces userId (no more direct user FK)
├── currentQuantity: Decimal       ─── DENORMALIZED. Net signed quantity. 0 = closed.
├── averageEntryPrice: Decimal     ─── DENORMALIZED. From accumulator. 0 when closed.
├── realisedPnl: Decimal           ─── DENORMALIZED. Cumulative across all closed cycles.
└── lastTransactionDate: DateTime? ─── DENORMALIZED. Most recent txn date for this position.

Transaction
├── (existing fields unchanged)
├── portfolioId: FK → Portfolio    ─── duplicated for query convenience; FK chain via positionId enforces consistency

Cashflow
├── (existing fields unchanged)
├── portfolioId: FK → Portfolio    ─── replaces userId

FXConversion
├── (existing fields unchanged)
├── portfolioId: FK → Portfolio    ─── replaces userId

UserSettings
├── (no longer holds currency or rPercentage — those moved to Portfolio)
├── includeFXInPerformance: Boolean
├── subscriptionTier: String
├── preferredLanguage: String?
└── (consider whether subscriptionTier belongs on User or Portfolio long-term — keep on User-level for now, since billing is user-level)
```

### Indexes

Three partial indexes on `Position` to make the read paths cheap:

```sql
CREATE INDEX idx_position_open_by_entry
    ON position (portfolioId, entryDate DESC)
    WHERE currentQuantity != 0;

CREATE INDEX idx_position_closed_by_last_txn
    ON position (portfolioId, lastTransactionDate DESC)
    WHERE currentQuantity = 0;

CREATE INDEX idx_position_closed_by_realised_pnl
    ON position (portfolioId, realisedPnl DESC)
    WHERE currentQuantity = 0;
```

Add more partial indexes (e.g. by `entryDate` on closed) when the product surfaces sort options that need them. Don't pre-create indexes for unused sort directions.

## Write-path contract

All write hooks run **inside the same `prisma.$transaction(...)`** as the originating mutation. If any hook throws, the whole operation rolls back atomically.

### `Transaction.create / update / delete`

Affected entities: the `Position` denormalized columns + one or more `Balance` rows.

**Strategy: full replay over the affected position's transaction history.** On any mutation:

1. Load all transactions for the affected position (post-mutation state) ordered by `(date asc, createdAt asc)`.
2. Run the existing `pnl-calculator` accumulator over them.
3. Write back:
   - `currentQuantity = acc.quantity`
   - `averageEntryPrice = acc.totalCost / acc.quantity` (or 0 if closed)
   - `realisedPnl = acc.realisedPnl`
   - `lastTransactionDate = max(txn.date)` over the position's transactions, or NULL if empty
4. Adjust the appropriate `Balance` row(s) for the cash impact delta. Cash delta is computed by comparing the position's *contribution to balance* before vs. after the mutation. The simplest formulation: rather than tracking per-transaction deltas, recompute the position's full cash impact (Σ over its transactions of BUY-cost / SELL-proceeds / DIVIDEND / OTHERS) before and after, then update Balance by the difference.

**Why replay, not delta:**
Delta updates require "backing out" the old transaction. The accumulator is path-dependent (a SELL's realisedPnl depends on avgEntry at that moment, which depends on all prior trades). Reversing requires reconstructing historical accumulator state. That is morally equivalent to a replay but with more state to maintain. Replay is correctness-by-construction; at ≤50 txns per position × microseconds per multiplication, the cost is invisible. Reconsider only if positions ever exceed ~10k transactions.

### `Cashflow.create / update / delete`

Adjust the `Balance` row for the cashflow's `(portfolioId, currency)`:
- `DEPOSIT`: balance += amount
- `WITHDRAWAL`: balance -= amount
- `PROFIT`: balance += amount
- `COST`: balance -= amount

For updates, treat as delete-of-old + insert-of-new for balance impact. For deletes, reverse the original sign.

### `FXConversion.create / update / delete`

Adjust two `Balance` rows: debit one currency, credit the other. The transaction cost (if any) is debited from the *source* currency before conversion. Same delete-old + insert-new pattern for updates.

### `Position.delete` (cascade)

`Position` deletion cascades to `Transaction` (existing schema). The hook needs to:
1. Reverse the position's full cash impact from `Balance` (Σ trade cash effects).
2. Then delete. (Actually: do balance adjustment first, then let Prisma cascade-delete the rows.)

Order matters. Documenting carefully in the implementation.

### Sanity-check job (defensive, optional)

A scheduled task (`@Interval` or `@Cron`, low frequency — once an hour or once a day) that:
- Picks N random portfolios.
- For each, recomputes from scratch what `currentQuantity / averageEntryPrice / realisedPnl / lastTransactionDate` should be for each of its positions, and what `Balance.amount` should be for each currency.
- Compares to stored values; logs warnings on drift.

Catches hook bugs before they corrupt user-visible data. Recommended to land in Step B but acceptable to defer to a follow-up if effort blows out.

## Read-path contract

### `GET /positions/open`

```sql
SELECT * FROM position
WHERE portfolioId = ? AND currentQuantity != 0;
```

For each position, fetch the live price from Redis (`MarketDataService.getBatchPrices`), then compute the live enriched view (avgEntry already cached, marketValue = qty × currentPrice, unrealisedPnl = marketValue − totalCost, totalPnl = unrealisedPnl + realisedPnl, percentOfNav = marketValueInBase / NAV × 100, sizeR / riskInR via `r-calculator`).

**No transaction load.** All trade-derived state (currentQuantity, averageEntryPrice, realisedPnl) is read straight from the `Position` row. This is the central perf win.

**Sorting:** returned in `entryDate DESC` order (uses `idx_position_open_by_entry`). Frontend sorts client-side from there — open list is bounded enough that this is fine.

**Pagination:** **none**. The endpoint returns all currently-open positions for the portfolio. Soft warn in the UI when the count exceeds 100; no hard cap (deferred design call).

### `GET /positions/closed`

```sql
SELECT * FROM position
WHERE portfolioId = ? AND currentQuantity = 0
ORDER BY <indexed-column> <dir>
LIMIT pageSize OFFSET ?;
```

Returns just the position metadata + `realisedPnl` + `lastTransactionDate`. **No transaction load. No Redis. No FX. No calc layer involvement.** Pure indexed Postgres query.

**Sortable columns (Step C scope):** `entryDate`, `lastTransactionDate`, `realisedPnl`. Each backed by a partial index. Adding more requires adding the corresponding index.

**Frontend display:** UI for closed positions will be redesigned to drop columns that don't apply (currentPrice, %NAV, sizeR, riskInR — none meaningful for closed positions). Tracked as a follow-up; not strictly part of this refactor's backend scope.

### `GET /portfolio/nav`

```
NAV (in portfolio.currency) =
    Σ Balance.amount × fxRate(Balance.currency → portfolio.currency)
  + Σ open-position marketValueInBase
```

`marketValueInBase` for each open position requires Redis price + FX. Closed positions contribute **zero** to this sum (their cash impact already lives in the Balance rows).

This is the central simplification of the redesign: NAV no longer walks transaction history. It's `Balance` rows + a small open-position computation.

### `totalPnl`, `marketExposure`, `cashBalance`, `TWRR`

- `cashBalance` = `Σ Balance.amount × fxRate(Balance.currency → portfolio.currency)`. Read straight from Balance.
- `marketExposure` = `Σ open-position marketValueInBase`.
- `totalPnl` = `Σ (open-position totalPnl × fxRate)` + `Σ closed-position realisedPnl × fxRate`. Closed positions contribute via `Position.realisedPnl` (cached column) — not a transaction walk.
- `TWRR` = `(NAV − totalInvested) / totalInvested × 100` where `totalInvested = Σ DEPOSIT cashflows − Σ WITHDRAWAL cashflows × fxRate`. Reads cashflows directly. Unchanged formula.

## API surface (after refactor)

URLs stay flat — implicit "default portfolio" derived from JWT user. Adding `?portfolioId=...` later is non-breaking.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/positions/open` | Full enriched list of currently-open positions |
| `GET` | `/positions/closed?sortBy=...&sortDir=...&page=...&pageSize=...` | Paginated, server-sorted closed positions |
| `GET` | `/portfolio/nav` | NAV + cash balance + market exposure + total P&L + TWRR |
| `POST/PUT/DELETE` on positions/transactions/cashflows/fx-conversions | (existing) | Augmented with write-hook side effects |

The current `GET /positions` (paginated all-positions) goes away.

## Decisions captured (with rationale)

| # | Question | Decision | Why |
|---|---|---|---|
| 1 | Multi-portfolio in URL? | No — flat URLs, JWT-derived default | UI doesn't expose multi-portfolio yet; non-breaking to add `?portfolioId` later |
| 2 | Balance row creation | Eager on portfolio creation, only for supported currencies | Sparse but predictable; no `getOrCreate` in hot paths |
| 3 | Balance signed? | Yes, can be negative | Records what user did, not what was allowed (margin scenarios) |
| 4 | Cross-currency single trade? | No — trade lands in position's currency | FX is a separate operation; keep model simple |
| 5 | Replay vs. delta in write hook | Replay | Correctness-by-construction; cost negligible at typical scale |
| 6 | Data migration | Wipe positions + transactions; preserve cashflows + user settings | Acceptable per user; minimizes migration complexity |
| 7 | `portfolioId` on `Transaction`? | Yes, duplicated | Saves a join on hot read paths; FK chain enforces consistency |
| 8 | R% scope | Per-portfolio | It's a portfolio-level risk parameter |
| 9 | NAV per portfolio | Yes — implicit default in URL | Follows from #1 + #8 |
| 10 | TWRR | Unchanged formula, reads cashflows directly | No regression |

## Risks and edge cases

- **Hook drift.** If a write path bypasses the hook (e.g. raw SQL, future bulk import feature), `Position` denormalized columns and `Balance` rows will silently desync. Mitigations: (a) only one entry point per entity (existing pattern), (b) optional sanity-check job, (c) integration tests that mutate then assert reconciliation.

- **Backfill on rollout.** Wiping positions + transactions means the user re-imports them. New write paths populate the cached columns correctly from scratch. No backfill code needed.

- **Cashflows preserved across rollout.** Existing cashflows must map to a `(portfolioId, currency)` Balance row. The migration creates the default portfolio + balance rows for each user, then for each existing cashflow, applies its effect to the matching `Balance.amount`. Any cashflow in a currency not in the supported list logs a warning and its row gets created on demand.

- **Reopened positions.** Same Position row across reopen cycles. Hook recomputes from full transaction history — works correctly by construction (already discussed in earlier design notes).

- **Position with zero transactions ever.** Allowed by schema (POST /positions without any txn). `currentQuantity = 0`, `realisedPnl = 0`, `lastTransactionDate = NULL`. Will appear in `/positions/closed` per the WHERE clause, which is wrong. **Decision pending in Step A:** either filter out `lastTransactionDate IS NULL` from the closed list, or block the "create position without transaction" flow on the frontend (it already always creates an initial txn in the AddPositionDialog flow — so this is largely defensive).

- **FXConversion cash impact.** FXConversion debits source currency (including conversion cost) and credits target currency. Make sure the hook's balance update math is symmetric on update/delete.

- **Sanity-check job sample size.** Too small → bugs not caught. Too large → expensive recomputation. Start with 1% sampling per hour or a fixed N=10 portfolios per hour; tune.

## Implementation phasing — see tracker

Five steps (A–E) executed in order, each with build/lint/test gates and a review checkpoint. See `.agents/temp/portfolio-balance-redesign.md` for the live tracker.

## Foundation already in place (from positions-server-aggregation-refactor Steps 1–4)

The earlier refactor laid groundwork that this redesign builds on. Specifically reusing:

- `src/portfolio/` module structure
- `src/portfolio/calculators/{decimal,pnl-calculator,r-calculator,position-builder,types}.ts` — pure calc layer (51 tests)
- `src/portfolio/adapters/prisma-to-calc.ts` — adapters
- `src/positions/dto/enriched-position.dto.ts` — DTO shape (some fields adjusted)
- `src/common/decimal.ts` — `serializeDecimal` helper
- `MarketDataModule` exporting `MarketDataService`
- `PortfolioController` skeleton

Discarded from that work:

- `PortfolioService.aggregate()` body — wholly rewritten (no transaction walk for closed; reads from Balance + Position cached columns)
- `PositionsService.findAll()` — replaced by two endpoints
- Two-pass NAV-build logic — gone (NAV no longer depends on building open positions first)
- `portfolio-metrics.spec.ts` `computeCashAndPnlAdjustment` cases — function obsolete
- `EnrichedPositionResponseDto` will lose `unrealisedPnl`/`marketValue`/`%NAV`/`sizeR`/`riskInR` for the *closed* shape; the open shape keeps them all
