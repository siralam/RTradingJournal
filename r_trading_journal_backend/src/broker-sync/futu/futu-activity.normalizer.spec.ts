import { BrokerValidationError } from '../broker-sync.constants';
import {
  normalizeFutuAccountActivity,
  normalizeFutuCashLogs,
  normalizeFutuCryptoFills,
} from './futu-activity.normalizer';
import type { FutuOrderFeeResponse } from './futu-openapi.types';

describe('futu-activity.normalizer', () => {
  const now = new Date('2026-12-23T00:00:00.000Z');

  it('groups OK stock fills, computes exact weighted average price, skips non-STOCK/short, and attaches same-currency fee', () => {
    const fees = new Map<string, FutuOrderFeeResponse>([
      ['O1', { order_id: 'O1', currency: 'HKD', total_fee: '18.5' }],
      ['O2', { order_id: 'O2', currency: 'USD', total_fee: '2.25' }],
    ]);

    const result = normalizeFutuAccountActivity({
      accountId: 'ACC123',
      now,
      reportTimezone: 'Asia/Hong_Kong',
      feesByOrderId: fees,
      orders: [
        {
          order_id: 'O1',
          side: 'BUY',
          code: 'HK.00700',
          exchange: 'HK',
          stock_name: 'TENCENT',
          security_type: 'STOCK',
          currency: 'HKD',
        },
        {
          order_id: 'O2',
          side: 'SELL',
          code: 'HK.09988',
          exchange: 'HK',
          stock_name: 'BABA',
          security_type: 'STOCK',
          currency: 'HKD',
        },
        {
          order_id: 'O3',
          side: 'BUY',
          code: 'US.AAPL250117C200000',
          security_type: 'OPTION',
          currency: 'USD',
        },
        {
          order_id: 'O4',
          side: 'SELL_SHORT',
          code: 'US.TSLA',
          security_type: 'STOCK',
          currency: 'USD',
        },
      ],
      fills: [
        {
          deal_id: 'D1',
          order_id: 'O1',
          trd_side: 'BUY',
          code: 'HK.00700',
          qty: '100',
          price: '400',
          create_time: '1766000000000000',
          status: 'OK',
        },
        // Duplicate deal_id should be ignored
        {
          deal_id: 'D1',
          order_id: 'O1',
          trd_side: 'BUY',
          code: 'HK.00700',
          qty: '100',
          price: '400',
          create_time: '1766000000000000',
          status: 'OK',
        },
        {
          deal_id: 'D2',
          order_id: 'O1',
          trd_side: 'BUY',
          code: 'HK.00700',
          qty: '300',
          price: '420',
          create_time: '1766000060000000',
          status: 'OK',
        },
        {
          deal_id: 'D3',
          order_id: 'O1',
          trd_side: 'BUY',
          code: 'HK.00700',
          qty: '50',
          price: '390',
          status: 'CANCELLED',
        },
        {
          deal_id: 'D4',
          order_id: 'O2',
          trd_side: 'SELL',
          code: 'HK.09988',
          qty: '100',
          price: '80',
          create_time: '1766000060000000',
          status: 'OK',
        },
        {
          deal_id: 'D5',
          order_id: 'O3',
          trd_side: 'BUY',
          code: 'US.AAPL250117C200000',
          qty: '1',
          price: '5',
          status: 'OK',
        },
        {
          deal_id: 'D6',
          order_id: 'O4',
          trd_side: 'SELL_SHORT',
          code: 'US.TSLA',
          qty: '10',
          price: '250',
          status: 'OK',
        },
      ],
    });

    expect(result.unsupported.breakdown).toEqual({
      FILL_CANCELLED: 1,
      OPTION: 1,
      SELL_SHORT: 1,
    });
    expect(result.items).toHaveLength(3);

    const o1 = result.items[0];
    expect(o1.externalId).toBe('futu:order:ACC123:O1');
    expect(o1.draft).toMatchObject({
      recordKind: 'TRADE',
      assetType: 'STOCK',
      symbol: '700.HK',
      listingExchange: 'HK',
      side: 'BUY',
      quantity: '400',
      price: '415',
      fees: '18.5',
      currency: 'HKD',
    });

    const o2 = result.items[1];
    expect(o2.externalId).toBe('futu:order:ACC123:O2');
    expect(o2.draft).toMatchObject({
      recordKind: 'TRADE',
      fees: '0',
      currency: 'HKD',
    });

    const feeCompanion = result.items[2];
    expect(feeCompanion.externalId).toBe('futu:fee:ACC123:O2');
    expect(feeCompanion.draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'COST',
      amount: '2.25',
      currency: 'USD',
      symbol: '9988.HK',
    });
  });

  it('normalizes Futu crypto fills with assetType CRYPTO and base/quote mapping', () => {
    const result = normalizeFutuCryptoFills({
      accountId: 'CR1',
      now,
      fills: [
        {
          order_id: 'CO1',
          fill_id: 'CF1',
          symbol_pair: { symbol: 'BTCUSD', base: 'BTC', quote: 'USD' },
          side: 'BUY',
          quantity: '0.25',
          price: '60000',
          amount: '15000',
          fill_time: '1766000000000000',
        },
        {
          order_id: 'CO1',
          fill_id: 'CF2',
          symbol_pair: { symbol: 'BTCUSD', base: 'BTC', quote: 'USD' },
          side: 'BUY',
          quantity: '0.75',
          price: '64000',
          amount: '48000',
          fill_time: '1766000060000000',
        },
      ],
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].externalId).toBe('futu:crypto-order:CR1:CO1');
    expect(result.items[0].draft).toMatchObject({
      recordKind: 'TRADE',
      assetType: 'CRYPTO',
      symbol: 'BTC',
      currency: 'USD',
      side: 'BUY',
      quantity: '1',
      price: '63000',
      fees: '0',
    });
  });

  it('classifies cash logs in EN/ZH, skips trade settlements, parses HKT timestamps, and flags CURRENCY_UNCONFIRMED', () => {
    const result = normalizeFutuCashLogs({
      accountId: 'ACC123',
      now,
      defaultCashLogCurrency: 'HKD',
      reportTimezone: 'Asia/Hong_Kong',
      cashLogs: [
        {
          transaction_name: 'Buy HK.00700',
          created_time: '12/01/2026 10:00:00',
          cash_change: '-40000',
          balance: '10000',
          symbol: 'HK.00700',
        },
        {
          transaction_name: 'Cash Dividend',
          created_time: '12/02/2026 09:30:00',
          cash_change: '120.50',
          balance: '10120.50',
          symbol: 'US.AAPL',
        },
        {
          transaction_name: '入金 Deposit',
          created_time: '12/03/2026 14:00:00',
          cash_change: '50000',
          balance: '60120.50',
        },
        {
          transaction_name: '出金 Withdrawal',
          created_time: '12/04/2026 15:00:00',
          cash_change: '-10000',
          balance: '50120.50',
        },
        {
          transaction_name: '平台使用費',
          created_time: '12/05/2026 16:00:00',
          cash_change: '-15',
          balance: '50105.50',
        },
      ],
    });

    expect(result.unsupported.breakdown).toEqual({ TRADE_SETTLEMENT: 1 });
    expect(result.items).toHaveLength(4);

    // 12/02/2026 09:30:00 HKT (UTC+8) === 2026-12-02T01:30:00.000Z
    expect(result.items[0].draft).toMatchObject({
      recordKind: 'DIVIDEND',
      symbol: 'AAPL',
      amount: '120.5',
      currency: 'USD',
      date: '2026-12-02T01:30:00.000Z',
    });
    expect(result.items[0].validationErrors).toContain(
      BrokerValidationError.CURRENCY_UNCONFIRMED,
    );

    expect(result.items[1].draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'DEPOSIT',
      amount: '50000',
      currency: 'HKD',
    });
    expect(result.items[2].draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'WITHDRAWAL',
      amount: '10000',
      currency: 'HKD',
    });
    expect(result.items[3].draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'COST',
      amount: '15',
      currency: 'HKD',
    });
    for (const item of result.items) {
      expect(item.externalId).toMatch(/^futu:cashlog:ACC123:[0-9a-f]{24}$/);
      expect(item.validationErrors).toContain(
        BrokerValidationError.CURRENCY_UNCONFIRMED,
      );
    }
  });
});
