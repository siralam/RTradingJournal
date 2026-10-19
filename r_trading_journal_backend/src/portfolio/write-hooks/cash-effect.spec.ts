import { Prisma } from '@prisma/client';
import {
  cashflowEffect,
  fxConversionEffects,
  transactionCashEffect,
} from './cash-effect';

const D = (s: string | number) => new Prisma.Decimal(s);

describe('cash-effect — pure', () => {
  describe('transactionCashEffect', () => {
    it('BUY: -(quantity × price + fees)', () => {
      const txn = {
        type: 'BUY',
        quantity: D(10),
        price: D(150),
        fees: D(5),
        amount: D(0),
      };
      expect(transactionCashEffect(txn).toString()).toBe('-1505');
    });

    it('SELL: +(quantity × price - fees)', () => {
      const txn = {
        type: 'SELL',
        quantity: D(10),
        price: D(150),
        fees: D(5),
        amount: D(0),
      };
      expect(transactionCashEffect(txn).toString()).toBe('1495');
    });

    it('DIVIDEND: +amount (ignores quantity/price)', () => {
      const txn = {
        type: 'DIVIDEND',
        quantity: null,
        price: null,
        fees: D(0),
        amount: D(42),
      };
      expect(transactionCashEffect(txn).toString()).toBe('42');
    });

    it('OTHERS: +amount (signed; user-entered)', () => {
      const txn = {
        type: 'OTHERS',
        quantity: null,
        price: null,
        fees: D(0),
        amount: D('-7.50'),
      };
      expect(transactionCashEffect(txn).toString()).toBe('-7.5');
    });

    it('BUY/SELL with missing quantity returns 0 (defensive)', () => {
      const buy = {
        type: 'BUY',
        quantity: null,
        price: D(150),
        fees: D(5),
        amount: D(0),
      };
      expect(transactionCashEffect(buy).isZero()).toBe(true);
    });

    it('unknown type returns 0', () => {
      const txn = {
        type: 'UNKNOWN',
        quantity: D(1),
        price: D(1),
        fees: D(0),
        amount: D(0),
      };
      expect(transactionCashEffect(txn).isZero()).toBe(true);
    });
  });

  describe('cashflowEffect', () => {
    it('DEPOSIT and PROFIT add', () => {
      expect(
        cashflowEffect({ type: 'DEPOSIT', amount: D(100) }).toString(),
      ).toBe('100');
      expect(cashflowEffect({ type: 'PROFIT', amount: D(50) }).toString()).toBe(
        '50',
      );
    });

    it('WITHDRAWAL and COST subtract', () => {
      expect(
        cashflowEffect({ type: 'WITHDRAWAL', amount: D(100) }).toString(),
      ).toBe('-100');
      expect(cashflowEffect({ type: 'COST', amount: D(25) }).toString()).toBe(
        '-25',
      );
    });

    it('unknown type returns 0', () => {
      expect(cashflowEffect({ type: 'UNKNOWN', amount: D(100) }).isZero()).toBe(
        true,
      );
    });
  });

  describe('fxConversionEffects', () => {
    it('debits source, credits target, debits cost in cost-currency (3 distinct currencies)', () => {
      const fx = {
        fromCurrency: 'USD',
        fromAmount: D(1000),
        toCurrency: 'EUR',
        toAmount: D(900),
        transactionCostCurrency: 'HKD',
        transactionCost: D(10),
      };
      const effects = fxConversionEffects(fx);
      const usd = effects.find((e) => e.currency === 'USD')!;
      const eur = effects.find((e) => e.currency === 'EUR')!;
      const hkd = effects.find((e) => e.currency === 'HKD')!;
      expect(usd.delta.toString()).toBe('-1000');
      expect(eur.delta.toString()).toBe('900');
      expect(hkd.delta.toString()).toBe('-10');
    });

    it('collapses cost-currency = source-currency into one row', () => {
      const fx = {
        fromCurrency: 'USD',
        fromAmount: D(1000),
        toCurrency: 'EUR',
        toAmount: D(900),
        transactionCostCurrency: 'USD',
        transactionCost: D(5),
      };
      const effects = fxConversionEffects(fx);
      expect(effects).toHaveLength(2);
      const usd = effects.find((e) => e.currency === 'USD')!;
      const eur = effects.find((e) => e.currency === 'EUR')!;
      expect(usd.delta.toString()).toBe('-1005');
      expect(eur.delta.toString()).toBe('900');
    });

    it('collapses cost-currency = target-currency correctly', () => {
      const fx = {
        fromCurrency: 'USD',
        fromAmount: D(1000),
        toCurrency: 'EUR',
        toAmount: D(900),
        transactionCostCurrency: 'EUR',
        transactionCost: D(2),
      };
      const effects = fxConversionEffects(fx);
      const eur = effects.find((e) => e.currency === 'EUR')!;
      // Net EUR delta: +900 (received) − 2 (cost) = +898
      expect(eur.delta.toString()).toBe('898');
    });

    it('omits zero-cost from the output set', () => {
      const fx = {
        fromCurrency: 'USD',
        fromAmount: D(1000),
        toCurrency: 'EUR',
        toAmount: D(900),
        transactionCostCurrency: 'HKD',
        transactionCost: D(0),
      };
      const effects = fxConversionEffects(fx);
      expect(effects).toHaveLength(2);
      expect(effects.map((e) => e.currency).sort()).toEqual(['EUR', 'USD']);
    });
  });
});
