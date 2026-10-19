import { Prisma } from '@prisma/client';
import { applyTransactionsToBalance } from './balance-hooks';
import type { TransactionLike } from './cash-effect';
import { Decimal } from '../../common/decimal';

const D = (v: string | number) => new Decimal(v);

function txn(
  over: Partial<TransactionLike & { currency: string }> = {},
): TransactionLike & { currency: string } {
  return {
    type: 'BUY',
    quantity: D(1),
    price: D(100),
    fees: D(0),
    amount: D(0),
    currency: 'USD',
    ...over,
  };
}

function makeTx() {
  const update = jest.fn().mockResolvedValue(undefined);
  const tx = { balance: { update } } as unknown as Prisma.TransactionClient;
  return { tx, update };
}

describe('applyTransactionsToBalance', () => {
  it('issues ONE netted update per currency, not one per transaction', async () => {
    const { tx, update } = makeTx();
    await applyTransactionsToBalance(tx, 'pf-1', [
      // USD: BUY 1@100 (−100) + BUY 2@50 (−100) = −200
      txn({ currency: 'USD', quantity: D(1), price: D(100) }),
      txn({ currency: 'USD', quantity: D(2), price: D(50) }),
      // JPY: SELL 3@10 (+30)
      txn({ currency: 'JPY', type: 'SELL', quantity: D(3), price: D(10) }),
    ]);

    expect(update).toHaveBeenCalledTimes(2); // one per currency
    const byCurrency = new Map(
      (
        update.mock.calls as [
          {
            where: { portfolioId_currency: { currency: string } };
            data: { amount: { increment: Decimal } };
          },
        ][]
      ).map((c) => [
        c[0].where.portfolioId_currency.currency,
        c[0].data.amount.increment.toString(),
      ]),
    );
    expect(byCurrency.get('USD')).toBe('-200');
    expect(byCurrency.get('JPY')).toBe('30');
  });

  it('skips a currency whose net effect is exactly zero', async () => {
    const { tx, update } = makeTx();
    await applyTransactionsToBalance(tx, 'pf-1', [
      // BUY 1@100 (−100) then SELL 1@100 (+100) = net 0 → no write
      txn({ type: 'BUY', quantity: D(1), price: D(100) }),
      txn({ type: 'SELL', quantity: D(1), price: D(100) }),
    ]);
    expect(update).not.toHaveBeenCalled();
  });

  it('does nothing for an empty batch', async () => {
    const { tx, update } = makeTx();
    await applyTransactionsToBalance(tx, 'pf-1', []);
    expect(update).not.toHaveBeenCalled();
  });
});
