import { NotFoundException } from '@nestjs/common';
import {
  AssetType,
  Cashflow,
  Prisma,
  Transaction,
  TransactionType,
  CashflowType,
} from '@prisma/client';
import { CashflowsService } from '../../src/cashflows/cashflows.service';
import { FxConversionsService } from '../../src/fx-conversions/fx-conversions.service';
import { PositionsService } from '../../src/positions/positions.service';
import { TransactionsService } from '../../src/transactions/transactions.service';
import { PortfolioService } from '../../src/portfolio/portfolio.service';
import { SUPPORTED_CURRENCIES } from '../../src/portfolio/constants';
import type { StockRefreshService } from '../../src/market-data/stock-refresh.service';
import type { CryptoRefreshService } from '../../src/market-data/crypto-refresh.service';
import type { CryptoLivePriceRouter } from '../../src/market-data/crypto-live-price.router';
import type { StockAssetService } from '../../src/market-data/stock-asset.service';
import type { BackfillService } from '../../src/historical-data/backfill.service';
import { createIntegrationPrisma, seedTestAccount } from './harness';

/**
 * Real-DB reconciliation + atomicity coverage for the write-hooks path — the
 * money-critical core every unit spec exercises only against a mocked
 * `$transaction` (`(fn) => fn(tx)`, no rollback semantics).
 *
 * What runs REAL here: PrismaService against a throwaway migrated database,
 * the services' `$transaction` composition, every write hook (balance
 * deltas, denormalized-column replay, txn archival, CUSTOM manual-price
 * sync, nav-snapshot eviction), and Postgres' actual rollback behaviour.
 *
 * What is stubbed: `PortfolioService` (only `getDefaultPortfolioId` — a
 * cached lookup helper, not part of the write contract) and the market-data
 * / backfill deps of `PositionsService` — the fixture uses CUSTOM positions,
 * whose create/delete paths never touch a provider (ADR-51), and the stubs
 * THROW on any access so a regression that starts touching them fails loudly.
 *
 * Reconciliation strategy: expected balances are computed twice —
 *   1. hand-derived literals (the strongest check: independent of ALL
 *      production arithmetic), and
 *   2. a spec-local per-row recomputation over the surviving (deletedAt:
 *      null) rows, written from the documented cash rules rather than by
 *      importing `cash-effect.ts` — catches hook-application bugs (missed
 *      reversal, double-apply, wrong sign) even if a literal above goes
 *      stale.
 * Position denormalized columns are asserted against hand-derived literals
 * (not a spec-side calculator replay: `recomputePositionDenormalized` IS a
 * replay, so re-running the same calculator would only prove persistence,
 * not correctness).
 */

/** Dependency that must never be touched — throws on ANY property access. */
function bannedDep<T extends object>(name: string): T {
  return new Proxy({} as T, {
    get(_target, prop) {
      throw new Error(
        `${name}.${String(prop)} must not be reached by the CUSTOM-position write path`,
      );
    },
  });
}

const dec = (v: string | number) => new Prisma.Decimal(v);

function expectDecimal(actual: Prisma.Decimal | null, expected: string): void {
  expect(actual).not.toBeNull();
  // Compare as Decimal, not string — trailing zeros/scale must not matter.
  expect((actual as Prisma.Decimal).eq(dec(expected))).toBe(true);
}

describe('write-hooks reconciliation against a real DB', () => {
  const prisma = createIntegrationPrisma();

  const portfolioStub: Pick<PortfolioService, 'getDefaultPortfolioId'> = {
    getDefaultPortfolioId: () => Promise.resolve(portfolioId),
  };
  const portfolio = portfolioStub as PortfolioService;

  const transactions = new TransactionsService(prisma, portfolio);
  const cashflows = new CashflowsService(prisma, portfolio);
  const fxConversions = new FxConversionsService(prisma, portfolio);
  const positions = new PositionsService(
    prisma,
    bannedDep<StockRefreshService>('StockRefreshService'),
    bannedDep<CryptoRefreshService>('CryptoRefreshService'),
    bannedDep<CryptoLivePriceRouter>('CryptoLivePriceRouter'),
    bannedDep<StockAssetService>('StockAssetService'),
    portfolio,
    bannedDep<BackfillService>('BackfillService'),
  );

  let userId: string;
  let portfolioId: string;
  let positionAId: string;
  let positionBId: string;
  let positionCId: string;
  let dividendTxnId: string;
  let deletedCashflowId: string;
  let deletedFxId: string;
  let updatedFxId: string;

  beforeAll(async () => {
    const account = await seedTestAccount(prisma);
    userId = account.userId;
    portfolioId = account.portfolioId;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('applies cashflow create/update/delete effects to Balance', async () => {
    await cashflows.create(userId, {
      type: CashflowType.DEPOSIT,
      date: '2026-01-02T00:00:00.000Z',
      currency: 'USD',
      amount: '10000',
      tags: [],
    });
    await cashflows.create(userId, {
      type: CashflowType.DEPOSIT,
      date: '2026-01-02T00:00:00.000Z',
      currency: 'JPY',
      amount: '500000',
      tags: [],
    });
    await cashflows.create(userId, {
      type: CashflowType.COST,
      date: '2026-01-03T00:00:00.000Z',
      currency: 'USD',
      amount: '50',
      tags: [],
    });
    await cashflows.create(userId, {
      type: CashflowType.PROFIT,
      date: '2026-01-03T00:00:00.000Z',
      currency: 'JPY',
      amount: '120',
      tags: [],
    });
    await cashflows.create(userId, {
      type: CashflowType.WITHDRAWAL,
      date: '2026-01-04T00:00:00.000Z',
      currency: 'USD',
      amount: '1000',
      tags: [],
    });

    // Update crossing type + currency + amount at once — the
    // reverse-then-apply path must fully undo the old (USD +200) and land
    // only the new (JPY −300).
    const mutating = await cashflows.create(userId, {
      type: CashflowType.DEPOSIT,
      date: '2026-01-05T00:00:00.000Z',
      currency: 'USD',
      amount: '200',
      tags: [],
    });
    await cashflows.update(mutating.id, userId, {
      type: CashflowType.WITHDRAWAL,
      currency: 'JPY',
      amount: '300',
    });

    // Soft-delete must reverse the effect entirely.
    const doomed = await cashflows.create(userId, {
      type: CashflowType.DEPOSIT,
      date: '2026-01-06T00:00:00.000Z',
      currency: 'USD',
      amount: '77',
      tags: [],
    });
    await cashflows.delete(doomed.id, userId);
    deletedCashflowId = doomed.id;

    const usd = await balanceOf('USD');
    expectDecimal(usd, '8950'); // 10000 − 50 − 1000
    const jpy = await balanceOf('JPY');
    expectDecimal(jpy, '499820'); // 500000 + 120 − 300
  });

  it('applies FX conversion effects across three currencies', async () => {
    // Cost in the SOURCE currency folds into the same Balance row.
    await fxConversions.create(userId, {
      date: '2026-01-07T00:00:00.000Z',
      fromCurrency: 'USD',
      fromAmount: '2000',
      toCurrency: 'JPY',
      toAmount: '290000',
      transactionCostCurrency: 'USD',
      transactionCost: '5',
      tags: [],
    });

    // Update swings every field, moving the cost to a THIRD currency (CHF).
    const fx2 = await fxConversions.create(userId, {
      date: '2026-01-08T00:00:00.000Z',
      fromCurrency: 'JPY',
      fromAmount: '100000',
      toCurrency: 'HKD',
      toAmount: '5100',
      transactionCostCurrency: 'HKD',
      transactionCost: '20',
      tags: [],
    });
    await fxConversions.update(fx2.id, userId, {
      fromAmount: '120000',
      toAmount: '6100',
      transactionCostCurrency: 'CHF',
      transactionCost: '15',
    });
    updatedFxId = fx2.id;

    // Delete must reverse both legs.
    const fx3 = await fxConversions.create(userId, {
      date: '2026-01-09T00:00:00.000Z',
      fromCurrency: 'USD',
      fromAmount: '500',
      toCurrency: 'HKD',
      toAmount: '3900',
      transactionCostCurrency: 'USD',
      transactionCost: '0',
      tags: [],
    });
    await fxConversions.delete(fx3.id, userId);
    deletedFxId = fx3.id;

    expectDecimal(await balanceOf('USD'), '6945'); // 8950 − 2000 − 5
    expectDecimal(await balanceOf('JPY'), '669820'); // 499820 + 290000 − 120000
    expectDecimal(await balanceOf('HKD'), '6100');
    expectDecimal(await balanceOf('CHF'), '-15');
  });

  it('replays transaction create/edit/archive into Balance + denormalized columns', async () => {
    const positionA = await positions.create(userId, {
      ticker: 'ITEST-A',
      assetType: AssetType.CUSTOM,
      currency: 'USD',
      entryDate: '2026-01-10T00:00:00.000Z',
      tags: [],
    });
    positionAId = positionA.id;

    const buy = (
      date: string,
      quantity: string,
      price: string,
      fees: string,
      type: TransactionType = TransactionType.BUY,
    ) =>
      transactions.create(userId, {
        positionId: positionAId,
        type,
        ticker: 'ITEST-A',
        assetType: AssetType.CUSTOM,
        date,
        quantity,
        price,
        fees,
        amount: '0', // unused by BUY/SELL cash + replay rules
        tags: [],
      });

    await buy('2026-01-10T00:00:00.000Z', '10', '100', '2');
    await buy('2026-01-11T00:00:00.000Z', '10', '110', '2');
    const sell = await buy(
      '2026-01-12T00:00:00.000Z',
      '5',
      '120',
      '1',
      TransactionType.SELL,
    );

    const dividend = await transactions.create(userId, {
      positionId: positionAId,
      type: TransactionType.DIVIDEND,
      ticker: 'ITEST-A',
      assetType: AssetType.CUSTOM,
      date: '2026-01-13T00:00:00.000Z',
      fees: '0',
      amount: '30',
      tags: [],
    });
    dividendTxnId = dividend.id;

    // Negative OTHERS: signed P&L adjustment, cash −10.
    await transactions.create(userId, {
      positionId: positionAId,
      type: TransactionType.OTHERS,
      ticker: 'ITEST-A',
      assetType: AssetType.CUSTOM,
      date: '2026-01-14T00:00:00.000Z',
      fees: '0',
      amount: '-10',
      tags: [],
    });

    // Cash so far: −1002 − 1102 + 599 + 30 − 10 = −1485.
    expectDecimal(await balanceOf('USD'), '5460'); // 6945 − 1485

    // Edit the SELL (price 120→125, fees 1→1.5): reverse-then-apply must
    // swap +599 for +623.5, and the replay must re-derive realisedPnl.
    await transactions.update(sell.id, userId, {
      price: '125',
      fees: '1.5',
    });
    expectDecimal(await balanceOf('USD'), '5484.5'); // 5460 − 599 + 623.5

    // Archive the DIVIDEND: its +30 cash and +30 realisedPnl must both go.
    await transactions.delete(dividendTxnId, userId);
    expectDecimal(await balanceOf('USD'), '5454.5');

    const row = await prisma.position.findUniqueOrThrow({
      where: { id: positionAId },
    });
    // Hand-derived replay of the surviving txns (BUY 10@100+2, BUY 10@110+2,
    // SELL 5@125 fees 1.5, OTHERS −10):
    //   totalCost after buys = 1002 + 1102 = 2104, qty 20
    //   SELL removes 5/20 of cost (526); proceeds 625 − 1.5 = 623.5
    //   realised = 623.5 − 526 + (−10) = 87.5; qty 15, totalCost 1578
    expectDecimal(row.currentQuantity, '15');
    expectDecimal(row.averageEntryPrice, '105.2'); // 1578 / 15
    expectDecimal(row.realisedPnl, '87.5');
    expect(row.lastTransactionDate?.toISOString()).toBe(
      '2026-01-14T00:00:00.000Z',
    );
    // Lifetime VWAPs are fees-EXCLUDED (ADR-26).
    expectDecimal(row.lifetimeAvgEntryPrice, '105'); // (1000 + 1100) / 20
    expectDecimal(row.lifetimeAvgExitPrice, '125');
    expectDecimal(row.openedQuantity, '20');
    // ADR-51 write-through: the edited SELL was the latest observation, so
    // the stored manual price re-derived to its new price.
    expectDecimal(row.manualPrice, '125');
  });

  it('archiving a position reverses its full cash impact and preserves denormalized history', async () => {
    const positionB = await positions.create(userId, {
      ticker: 'ITEST-B',
      assetType: AssetType.CUSTOM,
      currency: 'JPY',
      entryDate: '2026-01-15T00:00:00.000Z',
      tags: [],
    });
    positionBId = positionB.id;

    await transactions.create(userId, {
      positionId: positionBId,
      type: TransactionType.BUY,
      ticker: 'ITEST-B',
      assetType: AssetType.CUSTOM,
      date: '2026-01-15T00:00:00.000Z',
      quantity: '100',
      price: '1500',
      fees: '100',
      amount: '0',
      tags: [],
    });
    await transactions.create(userId, {
      positionId: positionBId,
      type: TransactionType.SELL,
      ticker: 'ITEST-B',
      assetType: AssetType.CUSTOM,
      date: '2026-01-16T00:00:00.000Z',
      quantity: '100',
      price: '1600',
      fees: '100',
      amount: '0',
      tags: [],
    });
    // −150100 + 159900 = +9800 on JPY.
    expectDecimal(await balanceOf('JPY'), '679620');

    await positions.delete(positionBId, userId);

    // Cascade-archive reversed both legs.
    expectDecimal(await balanceOf('JPY'), '669820');

    const archived = await prisma.position.findUniqueOrThrow({
      where: { id: positionBId },
    });
    expect(archived.deletedAt).not.toBeNull();
    // Deliberately NOT recomputed post-archive: realisedPnl history survives
    // on the archived row (see PositionsService.delete).
    expectDecimal(archived.realisedPnl, '9800');
    expectDecimal(archived.currentQuantity, '0');

    const archivedTxns = await prisma.transaction.findMany({
      where: { positionId: positionBId },
    });
    expect(archivedTxns).toHaveLength(2);
    for (const txn of archivedTxns) {
      expect(txn.deletedAt).not.toBeNull();
    }
  });

  it('rolls back the WHOLE service transaction when a hook fails mid-sequence', async () => {
    // Force a real mid-transaction failure: TransactionsService.create writes
    // the Transaction row FIRST, then applyTransactionToBalance updates the
    // Balance row — which we've removed, so the update throws P2025 AFTER the
    // insert succeeded. Atomicity means the insert must vanish too.
    const positionC = await positions.create(userId, {
      ticker: 'ITEST-C',
      assetType: AssetType.CUSTOM,
      currency: 'CAD',
      entryDate: '2026-01-17T00:00:00.000Z',
      tags: [],
    });
    positionCId = positionC.id;
    await prisma.balance.delete({
      where: { portfolioId_currency: { portfolioId, currency: 'CAD' } },
    });

    const before = await snapshotState();

    await expect(
      transactions.create(userId, {
        positionId: positionCId,
        type: TransactionType.BUY,
        ticker: 'ITEST-C',
        assetType: AssetType.CUSTOM,
        date: '2026-01-17T00:00:00.000Z',
        quantity: '1',
        price: '100',
        fees: '0',
        amount: '0',
        tags: [],
      }),
    ).rejects.toMatchObject({ code: 'P2025' });

    // Nothing observable may have changed — not the txn table, not the
    // position's denormalized columns, not any balance.
    expect(await snapshotState()).toEqual(before);
    const positionCRow = await prisma.position.findUniqueOrThrow({
      where: { id: positionCId },
    });
    expect(positionCRow.lastTransactionDate).toBeNull();
    expectDecimal(positionCRow.currentQuantity, '0');

    // Second scenario: prove a SUCCESSFULLY APPLIED Balance delta reverts.
    // fxConversionEffects applies the from-leg first, so USD is genuinely
    // decremented inside the transaction before the CAD leg throws P2025 —
    // the rollback must undo a committed-looking `{ increment }`, not just
    // an insert.
    await expect(
      fxConversions.create(userId, {
        date: '2026-01-18T00:00:00.000Z',
        fromCurrency: 'USD',
        fromAmount: '100',
        toCurrency: 'CAD',
        toAmount: '135',
        transactionCostCurrency: 'USD',
        transactionCost: '0',
        tags: [],
      }),
    ).rejects.toMatchObject({ code: 'P2025' });
    expect(await snapshotState()).toEqual(before);

    // Restore the row for the final reconciliation (harness-level repair,
    // not part of the scenario).
    await prisma.balance.create({
      data: { portfolioId, currency: 'CAD', amount: '0' },
    });
  });

  it('soft-deletes only — archived rows survive with deletedAt set', async () => {
    const cashflow = await prisma.cashflow.findUniqueOrThrow({
      where: { id: deletedCashflowId },
    });
    expect(cashflow.deletedAt).not.toBeNull();

    const fx = await prisma.fXConversion.findUniqueOrThrow({
      where: { id: deletedFxId },
    });
    expect(fx.deletedAt).not.toBeNull();

    const dividend = await prisma.transaction.findUniqueOrThrow({
      where: { id: dividendTxnId },
    });
    expect(dividend.deletedAt).not.toBeNull();

    // NotFound on double-delete: the archived row is invisible to the API.
    await expect(
      cashflows.delete(deletedCashflowId, userId),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('Σ Balance reconciles with an independent recomputation of all surviving rows', async () => {
    // The FX update mutated in place (no shadow row) and holds its new state.
    const updatedFx = await prisma.fXConversion.findUniqueOrThrow({
      where: { id: updatedFxId },
    });
    expect(updatedFx.deletedAt).toBeNull();
    expectDecimal(updatedFx.fromAmount, '120000');
    expectDecimal(updatedFx.transactionCost, '15');

    const expected = await recomputeExpectedBalances();

    // Hand-derived end-state literals — fully independent of any production
    // (or spec-helper) arithmetic. If these and the recomputation disagree,
    // the recomputation itself has drifted.
    const literals: Record<string, string> = {
      USD: '5454.5',
      JPY: '669820',
      HKD: '6100',
      CHF: '-15',
    };

    const balances = await prisma.balance.findMany({
      where: { portfolioId },
    });
    expect(balances).toHaveLength(SUPPORTED_CURRENCIES.length);
    for (const balance of balances) {
      const want = expected.get(balance.currency) ?? dec(0);
      expect(balance.amount.eq(want)).toBe(true);
      expectDecimal(balance.amount, literals[balance.currency] ?? '0');
    }
  });

  // ── Spec-local reconciliation helpers ─────────────────────────────────────
  // Deliberately NOT importing cash-effect.ts: these re-state the documented
  // cash rules so a bug in the production rules (or in how hooks apply /
  // reverse them) cannot cancel out of both sides of the comparison.

  async function balanceOf(currency: string): Promise<Prisma.Decimal> {
    const row = await prisma.balance.findUniqueOrThrow({
      where: { portfolioId_currency: { portfolioId, currency } },
    });
    return row.amount;
  }

  function transactionEffect(txn: Transaction): Prisma.Decimal {
    if (txn.type === 'BUY' || txn.type === 'SELL') {
      if (!txn.quantity || !txn.price) {
        throw new Error(`fixture ${txn.type} row without quantity/price`);
      }
      const gross = txn.quantity.times(txn.price);
      return txn.type === 'BUY'
        ? gross.plus(txn.fees).negated()
        : gross.minus(txn.fees);
    }
    return txn.amount; // DIVIDEND / OTHERS
  }

  function cashflowEffectOf(cf: Cashflow): Prisma.Decimal {
    return cf.type === 'DEPOSIT' || cf.type === 'PROFIT'
      ? cf.amount
      : cf.amount.negated();
  }

  async function recomputeExpectedBalances(): Promise<
    Map<string, Prisma.Decimal>
  > {
    const totals = new Map<string, Prisma.Decimal>();
    const add = (currency: string, delta: Prisma.Decimal) => {
      totals.set(currency, (totals.get(currency) ?? dec(0)).plus(delta));
    };

    const liveTxns = await prisma.transaction.findMany({
      where: { portfolioId, deletedAt: null },
    });
    const positionRows = await prisma.position.findMany({
      where: { portfolioId },
      select: { id: true, currency: true },
    });
    const currencyByPosition = new Map(
      positionRows.map((p) => [p.id, p.currency]),
    );
    for (const txn of liveTxns) {
      const currency = currencyByPosition.get(txn.positionId);
      if (!currency) {
        throw new Error(`no position row for transaction ${txn.id}`);
      }
      add(currency, transactionEffect(txn));
    }

    const liveCashflows = await prisma.cashflow.findMany({
      where: { portfolioId, deletedAt: null },
    });
    for (const cf of liveCashflows) {
      add(cf.currency, cashflowEffectOf(cf));
    }

    const liveFx = await prisma.fXConversion.findMany({
      where: { portfolioId, deletedAt: null },
    });
    for (const fx of liveFx) {
      add(fx.fromCurrency, fx.fromAmount.negated());
      add(fx.toCurrency, fx.toAmount);
      add(fx.transactionCostCurrency, fx.transactionCost.negated());
    }

    return totals;
  }

  /** Cheap all-tables fingerprint for the rollback assertion. */
  async function snapshotState(): Promise<{
    balances: Array<[string, string]>;
    txnCount: number;
    fxCount: number;
  }> {
    const balances = await prisma.balance.findMany({
      where: { portfolioId },
      orderBy: { currency: 'asc' },
    });
    return {
      balances: balances.map((b) => [b.currency, b.amount.toString()]),
      txnCount: await prisma.transaction.count({ where: { portfolioId } }),
      fxCount: await prisma.fXConversion.count({ where: { portfolioId } }),
    };
  }
});
