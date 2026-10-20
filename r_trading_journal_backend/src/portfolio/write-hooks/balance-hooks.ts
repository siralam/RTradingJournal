import { Prisma } from '@prisma/client';
import {
  CashflowLike,
  FXConversionLike,
  TransactionLike,
  cashflowEffect,
  fxConversionEffects,
  transactionCashEffect,
} from './cash-effect';
import { Decimal } from '../../common/decimal';

/**
 * Balance write hooks. Each function takes a `tx` (Prisma TransactionClient)
 * so the caller can compose them into the same `prisma.$transaction` as the
 * originating mutation — write atomicity is the contract.
 *
 * Conventions:
 *   - All deltas operate on the existing Balance row for (portfolioId, currency).
 *     Eager-creation at signup guarantees the row exists for supported currencies;
 *     DTO validators (@IsIn(SUPPORTED_CURRENCIES)) keep unsupported codes out.
 *   - "apply" means "this row was just created/this delta is now live".
 *     "reverse" means "this row was just deleted/this delta is being undone".
 *     For updates, call reverse(old) then apply(new) inside the same TX.
 */

type Tx = Prisma.TransactionClient;

async function adjustBalance(
  tx: Tx,
  portfolioId: string,
  currency: string,
  delta: Decimal,
): Promise<void> {
  if (delta.isZero()) return;
  // An atomic increment in Postgres, never read-then-write in app code: two
  // writes at the same time would then lose one change. Because the database
  // adds the delta itself, no `FOR UPDATE` lock is needed.
  await tx.balance.update({
    where: { portfolioId_currency: { portfolioId, currency } },
    data: { amount: { increment: delta } },
  });
}

export async function applyCashflowToBalance(
  tx: Tx,
  cashflow: CashflowLike & { portfolioId: string; currency: string },
): Promise<void> {
  await adjustBalance(
    tx,
    cashflow.portfolioId,
    cashflow.currency,
    cashflowEffect(cashflow),
  );
}

export async function reverseCashflowFromBalance(
  tx: Tx,
  cashflow: CashflowLike & { portfolioId: string; currency: string },
): Promise<void> {
  await adjustBalance(
    tx,
    cashflow.portfolioId,
    cashflow.currency,
    cashflowEffect(cashflow).neg(),
  );
}

export async function applyTransactionToBalance(
  tx: Tx,
  txn: TransactionLike & { portfolioId: string; currency: string },
): Promise<void> {
  await adjustBalance(
    tx,
    txn.portfolioId,
    txn.currency,
    transactionCashEffect(txn),
  );
}

/**
 * Bulk variant of `applyTransactionToBalance` for a batch of transactions in
 * the same portfolio (the data-import commit path). The per-transaction cash
 * effect is additive, so we net it **per currency** and issue ONE Balance
 * update per currency instead of one per transaction — keeping the commit's
 * query count independent of row count. Reuses `transactionCashEffect` so the
 * cash rule stays single-sourced.
 */
export async function applyTransactionsToBalance(
  tx: Tx,
  portfolioId: string,
  txns: ReadonlyArray<TransactionLike & { currency: string }>,
): Promise<void> {
  const deltaByCurrency = new Map<string, Decimal>();
  for (const txn of txns) {
    const effect = transactionCashEffect(txn);
    if (effect.isZero()) continue;
    const prev = deltaByCurrency.get(txn.currency) ?? new Decimal(0);
    deltaByCurrency.set(txn.currency, prev.plus(effect));
  }
  for (const [currency, delta] of deltaByCurrency) {
    await adjustBalance(tx, portfolioId, currency, delta);
  }
}

export async function reverseTransactionFromBalance(
  tx: Tx,
  txn: TransactionLike & { portfolioId: string; currency: string },
): Promise<void> {
  await adjustBalance(
    tx,
    txn.portfolioId,
    txn.currency,
    transactionCashEffect(txn).neg(),
  );
}

export async function applyFXConversionToBalance(
  tx: Tx,
  fx: FXConversionLike & { portfolioId: string },
): Promise<void> {
  for (const { currency, delta } of fxConversionEffects(fx)) {
    await adjustBalance(tx, fx.portfolioId, currency, delta);
  }
}

export async function reverseFXConversionFromBalance(
  tx: Tx,
  fx: FXConversionLike & { portfolioId: string },
): Promise<void> {
  for (const { currency, delta } of fxConversionEffects(fx)) {
    await adjustBalance(tx, fx.portfolioId, currency, delta.neg());
  }
}
