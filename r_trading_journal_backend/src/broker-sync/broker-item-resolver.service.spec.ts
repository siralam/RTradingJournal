import {
  AssetType,
  BrokerPendingRecordKind,
  BrokerTargetMode,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StockIdentityResolver } from '../market-data/stock-identity.resolver';
import { CryptoLivePriceRouter } from '../market-data/crypto-live-price.router';
import { BrokerValidationError } from './broker-sync.constants';
import { BrokerItemResolverService } from './broker-item-resolver.service';
import { mapIbkrListingExchange } from './ibkr/ibkr-exchange-map';
import type {
  StagedCashflowDraft,
  StagedDividendDraft,
  StagedFxConversionDraft,
  StagedTradeDraft,
} from './broker-sync.types';

function makeResolver() {
  const positionFindFirst = jest.fn();
  const tagFindMany = jest.fn();
  const cryptoAssetFindFirst = jest.fn();
  const resolveStockIdentity = jest.fn();
  const isLivePriceable = jest.fn();
  const prisma = {
    position: { findFirst: positionFindFirst },
    tag: { findMany: tagFindMany },
    cryptoAsset: { findFirst: cryptoAssetFindFirst },
  } as unknown as PrismaService;
  const stockIdentity = {
    resolveStockIdentity,
  } as unknown as StockIdentityResolver;
  const cryptoLivePrices = {
    isLivePriceable,
  } as unknown as CryptoLivePriceRouter;

  return {
    service: new BrokerItemResolverService(
      prisma,
      stockIdentity,
      cryptoLivePrices,
    ),
    positionFindFirst,
    tagFindMany,
    cryptoAssetFindFirst,
    resolveStockIdentity,
    isLivePriceable,
  };
}

const FIXED_NOW = new Date('2026-12-22T06:15:00.000Z');

const baseTrade = (
  overrides: Partial<StagedTradeDraft> = {},
): StagedTradeDraft => ({
  recordKind: 'TRADE',
  date: '2026-12-20T14:30:00.000Z',
  symbol: 'AAPL',
  listingExchange: 'NASDAQ',
  isin: null,
  conid: null,
  description: 'APPLE INC',
  side: 'BUY',
  quantity: '10',
  price: '190.5',
  fees: '1',
  currency: 'USD',
  remarks: null,
  ...overrides,
});

describe('mapIbkrListingExchange', () => {
  it('maps major IBKR venues including TSEJ vs Toronto TSE', () => {
    expect(mapIbkrListingExchange('TSEJ')).toBe('T');
    expect(mapIbkrListingExchange('TSE')).toBe('TO');
    expect(mapIbkrListingExchange('SEHK')).toBe('HK');
    expect(mapIbkrListingExchange('LSE')).toBe('L');
    expect(mapIbkrListingExchange('NASDAQ')).toBe('US');
    expect(mapIbkrListingExchange('nyse')).toBe('US');
    expect(mapIbkrListingExchange('ARCA')).toBe('US');
    expect(mapIbkrListingExchange('UNKNOWN_VENUE')).toBeUndefined();
    expect(mapIbkrListingExchange(null)).toBeUndefined();
  });
});

describe('BrokerItemResolverService', () => {
  it('passes mapped exchangeCodeHint and matches an open position', async () => {
    const h = makeResolver();
    h.resolveStockIdentity.mockResolvedValue({
      kind: 'match',
      canonicalSymbol: '1329.T',
      exchangeId: 'ex-t',
      exchangeName: 'Tokyo Stock Exchange',
    });
    h.positionFindFirst.mockResolvedValue({ id: 'pos-open-1' });

    const res = await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.TRADE,
      draft: baseTrade({
        symbol: '1329.T',
        listingExchange: 'TSEJ',
        currency: 'JPY',
      }),
      now: FIXED_NOW,
    });

    expect(h.resolveStockIdentity).toHaveBeenCalledWith('1329.T', 'JPY', {
      exchangeCodeHint: 'T',
    });
    expect(res.validationErrors).toEqual([]);
    expect(res.targetMode).toBe(BrokerTargetMode.EXISTING_POSITION);
    expect(res.targetPositionId).toBe('pos-open-1');
    expect(res.newPositionGroupKey).toBeNull();
  });

  it('defaults to CREATE_NEW with canonical group key when no open position matches', async () => {
    const h = makeResolver();
    h.resolveStockIdentity.mockResolvedValue({
      kind: 'match',
      canonicalSymbol: '700.HK',
      exchangeId: 'ex-hk',
      exchangeName: 'Hong Kong Stock Exchange',
    });
    h.positionFindFirst.mockResolvedValue(null);

    const res = await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.TRADE,
      draft: baseTrade({
        symbol: '0700.HK',
        listingExchange: 'SEHK',
        currency: 'HKD',
      }),
      now: FIXED_NOW,
    });

    expect(h.resolveStockIdentity).toHaveBeenCalledWith('700.HK', 'HKD', {
      exchangeCodeHint: 'HK',
    });
    expect(res.targetMode).toBe(BrokerTargetMode.CREATE_NEW);
    expect(res.targetPositionId).toBeNull();
    expect(res.newPositionGroupKey).toBe('new:700.HK:HKD');
  });

  it('records stock resolution, currency, decimal, date, and tag errors', async () => {
    const h = makeResolver();
    h.resolveStockIdentity.mockResolvedValue({
      kind: 'currency_mismatch',
      actualCurrency: 'USD',
    });
    h.tagFindMany.mockResolvedValue([]);

    const res = await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.TRADE,
      draft: baseTrade({
        date: '2026-12-25T10:00:00.000Z',
        currency: 'SGD',
        quantity: '1e2',
        tags: ['tag-other-user'],
      }),
      now: FIXED_NOW,
    });

    expect(res.validationErrors).toEqual(
      expect.arrayContaining([
        BrokerValidationError.FUTURE_DATE,
        BrokerValidationError.INVALID_TAG,
        BrokerValidationError.UNSUPPORTED_CURRENCY,
        BrokerValidationError.INVALID_AMOUNT,
        BrokerValidationError.STOCK_CURRENCY_MISMATCH,
      ]),
    );
  });

  it('allows same-day UTC date-only anchor (12:00:00Z) during morning sync', async () => {
    const h = makeResolver();
    const draft: StagedCashflowDraft = {
      recordKind: 'CASHFLOW',
      date: '2026-12-22T12:00:00.000Z',
      type: 'DEPOSIT',
      amount: '500',
      currency: 'USD',
      symbol: null,
      description: null,
      remarks: null,
    };

    const res = await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.CASHFLOW,
      draft,
      now: FIXED_NOW,
    });

    expect(res.validationErrors).toEqual([]);
  });

  it('requires a target position for DIVIDEND and falls back to closed live position', async () => {
    const h = makeResolver();
    h.resolveStockIdentity.mockResolvedValue({
      kind: 'match',
      canonicalSymbol: 'AAPL',
      exchangeId: 'ex-us',
      exchangeName: 'US Exchanges',
    });
    const draft: StagedDividendDraft = {
      recordKind: 'DIVIDEND',
      date: '2026-12-20T12:00:00.000Z',
      symbol: 'AAPL',
      description: 'Cash dividend',
      amount: '12.5',
      currency: 'USD',
      remarks: null,
    };

    h.positionFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const missing = await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.DIVIDEND,
      draft,
      now: FIXED_NOW,
    });
    expect(missing.validationErrors).toContain(
      BrokerValidationError.TARGET_POSITION_REQUIRED,
    );

    h.positionFindFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'pos-closed-1' });
    const closedMatch = await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.DIVIDEND,
      draft,
      now: FIXED_NOW,
    });
    expect(closedMatch.validationErrors).toEqual([]);
    expect(closedMatch.targetMode).toBe(BrokerTargetMode.EXISTING_POSITION);
    expect(closedMatch.targetPositionId).toBe('pos-closed-1');

    const forcedNew = await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.DIVIDEND,
      draft,
      targetMode: BrokerTargetMode.CREATE_NEW,
      explicitTarget: true,
      now: FIXED_NOW,
    });
    expect(forcedNew.validationErrors).toContain(
      BrokerValidationError.TARGET_POSITION_REQUIRED,
    );
  });

  it('flags TARGET_POSITION_GONE when explicit target is missing or wrong currency', async () => {
    const h = makeResolver();
    h.resolveStockIdentity.mockResolvedValue({
      kind: 'match',
      canonicalSymbol: 'AAPL',
      exchangeId: 'ex-us',
      exchangeName: 'US Exchanges',
    });
    h.positionFindFirst.mockResolvedValue(null);

    const res = await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.TRADE,
      draft: baseTrade(),
      targetMode: BrokerTargetMode.EXISTING_POSITION,
      targetPositionId: 'pos-deleted',
      explicitTarget: true,
      now: FIXED_NOW,
    });

    expect(res.validationErrors).toContain(
      BrokerValidationError.TARGET_POSITION_GONE,
    );
  });

  it('flags INVALID_FX_PAIR when fromCurrency equals toCurrency', async () => {
    const h = makeResolver();
    const draft: StagedFxConversionDraft = {
      recordKind: 'FX_CONVERSION',
      date: '2026-12-20T12:00:00.000Z',
      fromCurrency: 'USD',
      fromAmount: '100',
      toCurrency: 'USD',
      toAmount: '100',
      transactionCost: '0',
      transactionCostCurrency: 'USD',
      remarks: null,
    };

    const res = await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.FX_CONVERSION,
      draft,
      now: FIXED_NOW,
    });

    expect(res.validationErrors).toEqual([
      BrokerValidationError.INVALID_FX_PAIR,
    ]);
    expect(res.targetMode).toBeNull();
  });

  it('resolves live-priceable CRYPTO trades and rejects missing or unpriceable coins', async () => {
    const h = makeResolver();
    h.cryptoAssetFindFirst.mockResolvedValueOnce({
      id: 'btc-1',
      symbol: 'btc',
    });
    h.isLivePriceable.mockResolvedValueOnce(true);
    h.positionFindFirst.mockResolvedValueOnce(null);

    const created = await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.TRADE,
      draft: baseTrade({
        assetType: 'CRYPTO',
        symbol: 'btc',
        listingExchange: null,
        currency: 'USD',
        quantity: '0.25',
        price: '95000',
        fees: '0',
      }),
      now: FIXED_NOW,
    });
    expect(created.validationErrors).toEqual([]);
    expect(created.targetMode).toBe(BrokerTargetMode.CREATE_NEW);
    expect(created.newPositionGroupKey).toBe('new:CRYPTO:BTC:USD');
    expect(created.resolvedCrypto).toEqual({ id: 'btc-1', symbol: 'BTC' });
    expect(created.resolvedStock).toBeNull();

    h.cryptoAssetFindFirst.mockResolvedValueOnce({
      id: 'btc-1',
      symbol: 'BTC',
    });
    h.isLivePriceable.mockResolvedValueOnce(true);
    h.positionFindFirst.mockResolvedValueOnce({ id: 'pos-btc-1' });
    const matched = await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.TRADE,
      draft: baseTrade({
        assetType: 'CRYPTO',
        symbol: 'BTC',
        listingExchange: null,
        currency: 'USD',
      }),
      now: FIXED_NOW,
    });
    expect(matched.targetMode).toBe(BrokerTargetMode.EXISTING_POSITION);
    expect(matched.targetPositionId).toBe('pos-btc-1');
    expect(h.positionFindFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          assetType: AssetType.CRYPTO,
          cryptoAssetId: 'btc-1',
        }) as unknown,
      }),
    );

    h.cryptoAssetFindFirst.mockResolvedValueOnce({
      id: 'doge-unmapped',
      symbol: 'DOGE',
    });
    h.isLivePriceable.mockResolvedValueOnce(false);
    const unpriceable = await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.TRADE,
      draft: baseTrade({
        assetType: 'CRYPTO',
        symbol: 'DOGE',
        listingExchange: null,
        currency: 'USD',
      }),
      now: FIXED_NOW,
    });
    expect(unpriceable.validationErrors).toContain(
      BrokerValidationError.INVALID_CRYPTO_SYMBOL,
    );
  });

  it('falls back to mapFutuExchange for Futu-only exchange hints like SH', async () => {
    const h = makeResolver();
    h.resolveStockIdentity.mockResolvedValue({
      kind: 'match',
      canonicalSymbol: '600519.SS',
      exchangeId: 'ex-ss',
      exchangeName: 'Shanghai Stock Exchange',
    });
    h.positionFindFirst.mockResolvedValue(null);

    await h.service.resolveAndValidateDraft({
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.TRADE,
      draft: baseTrade({
        symbol: '600519.SS',
        listingExchange: 'SH',
        currency: 'CNY',
      }),
      now: FIXED_NOW,
    });
    expect(h.resolveStockIdentity).toHaveBeenCalledWith('600519.SS', 'CNY', {
      exchangeCodeHint: 'SS',
    });
  });
});
