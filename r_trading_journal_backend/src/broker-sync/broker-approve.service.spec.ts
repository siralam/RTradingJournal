import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  AssetType,
  BrokerPendingItem,
  BrokerPendingItemStatus,
  BrokerPendingRecordKind,
  BrokerTargetMode,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StockAssetService } from '../market-data/stock-asset.service';
import { StockRefreshService } from '../market-data/stock-refresh.service';
import { CryptoRefreshService } from '../market-data/crypto-refresh.service';
import { BackfillService } from '../historical-data/backfill.service';
import {
  BrokerSyncError,
  BrokerValidationError,
} from './broker-sync.constants';
import { BrokerItemResolverService } from './broker-item-resolver.service';
import { BrokerApproveService } from './broker-approve.service';

const makePendingTrade = (
  id: string,
  externalId: string,
  date: string,
  overrides: Partial<BrokerPendingItem> = {},
): BrokerPendingItem => ({
  id,
  userId: 'u1',
  portfolioId: 'p1',
  connectionId: 'conn-1',
  syncRunId: 'run-1',
  externalId,
  recordKind: BrokerPendingRecordKind.TRADE,
  status: BrokerPendingItemStatus.PENDING,
  rawPayload: {},
  draftPayload: {
    recordKind: 'TRADE',
    date,
    symbol: 'AAPL',
    listingExchange: 'NASDAQ',
    isin: null,
    conid: null,
    description: null,
    side: 'BUY',
    quantity: '5',
    price: '100',
    fees: '1',
    currency: 'USD',
    remarks: null,
  },
  targetMode: BrokerTargetMode.CREATE_NEW,
  targetPositionId: null,
  newPositionGroupKey: 'new:AAPL:USD',
  validationErrors: [],
  committedEntityType: null,
  committedEntityId: null,
  resolvedAt: null,
  createdAt: new Date('2026-12-22T00:00:00.000Z'),
  updatedAt: new Date('2026-12-22T00:00:00.000Z'),
  ...overrides,
});

function makeService() {
  const tx = {
    brokerPendingItem: { updateMany: jest.fn(), update: jest.fn() },
    position: {
      findFirst: jest.fn(),
      create: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
    transaction: { create: jest.fn(), findMany: jest.fn() },
    stockSplitHistory: { findMany: jest.fn().mockResolvedValue([]) },
    balance: { update: jest.fn() },
    cashflow: { create: jest.fn() },
    fXConversion: { create: jest.fn() },
    navSnapshot: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  const prismaTx = jest.fn((cb: (client: typeof tx) => unknown) => cb(tx));
  const prisma = {
    brokerPendingItem: { findMany: jest.fn() },
    $transaction: prismaTx,
  } as unknown as PrismaService;
  const resolveAndValidateDraft = jest.fn();
  const itemResolver = {
    resolveAndValidateDraft,
  } as unknown as BrokerItemResolverService;
  const registerFromPosition = jest.fn().mockResolvedValue(undefined);
  const stockAsset = {
    registerFromPosition,
  } as unknown as StockAssetService;
  const stockRefresh = {
    primeCacheIfMissing: jest.fn().mockResolvedValue(undefined),
  } as unknown as StockRefreshService;
  const primeCryptoCache = jest.fn().mockResolvedValue(undefined);
  const cryptoRefresh = {
    primeCacheForAsset: primeCryptoCache,
  } as unknown as CryptoRefreshService;
  const backfillPrimeKey = jest.fn().mockResolvedValue(undefined);
  const backfill = {
    primeKey: backfillPrimeKey,
  } as unknown as BackfillService;

  return {
    service: new BrokerApproveService(
      prisma,
      itemResolver,
      stockAsset,
      stockRefresh,
      cryptoRefresh,
      backfill,
    ),
    prisma,
    prismaTx,
    tx,
    resolveAndValidateDraft,
    registerFromPosition,
    primeCryptoCache,
    backfillPrimeKey,
  };
}

describe('BrokerApproveService', () => {
  it('returns 404 when any requested id is missing or owned by another user', async () => {
    const h = makeService();
    (h.prisma.brokerPendingItem.findMany as jest.Mock).mockResolvedValue([
      makePendingTrade('i1', 'e1', '2026-12-10T14:30:00.000Z'),
    ]);

    await expect(
      h.service.approvePendingItems('u1', ['i1', 'i-other']),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(h.prismaTx).not.toHaveBeenCalled();
  });

  it('rejects the entire batch before opening a transaction when one item has validation errors', async () => {
    const h = makeService();
    const a = makePendingTrade('i1', 'e1', '2026-12-10T14:30:00.000Z');
    const b = makePendingTrade('i2', 'e2', '2026-12-11T14:30:00.000Z');
    (h.prisma.brokerPendingItem.findMany as jest.Mock).mockResolvedValue([
      a,
      b,
    ]);
    h.resolveAndValidateDraft
      .mockResolvedValueOnce({
        draft: a.draftPayload,
        validationErrors: [],
        targetMode: BrokerTargetMode.CREATE_NEW,
        targetPositionId: null,
        newPositionGroupKey: 'new:AAPL:USD',
        resolvedStock: {
          canonicalSymbol: 'AAPL',
          exchangeId: 'ex-us',
          exchangeName: 'US Exchanges',
        },
      })
      .mockResolvedValueOnce({
        draft: b.draftPayload,
        validationErrors: [BrokerValidationError.INVALID_STOCK_SYMBOL],
        targetMode: BrokerTargetMode.CREATE_NEW,
        targetPositionId: null,
        newPositionGroupKey: null,
        resolvedStock: null,
      });

    let caught: unknown;
    try {
      await h.service.approvePendingItems('u1', ['i1', 'i2']);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toMatchObject({
      errorCode: BrokerSyncError.ITEM_VALIDATION_FAILED,
    });
    expect(h.prismaTx).not.toHaveBeenCalled();
  });

  it('throws 409 ITEM_NOT_PENDING when the atomic claim loses a race', async () => {
    const h = makeService();
    const a = makePendingTrade('i1', 'e1', '2026-12-10T14:30:00.000Z');
    (h.prisma.brokerPendingItem.findMany as jest.Mock).mockResolvedValue([a]);
    h.resolveAndValidateDraft.mockResolvedValue({
      draft: a.draftPayload,
      validationErrors: [],
      targetMode: BrokerTargetMode.CREATE_NEW,
      targetPositionId: null,
      newPositionGroupKey: 'new:AAPL:USD',
      resolvedStock: {
        canonicalSymbol: 'AAPL',
        exchangeId: 'ex-us',
        exchangeName: 'US Exchanges',
      },
    });
    h.tx.brokerPendingItem.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      h.service.approvePendingItems('u1', ['i1']),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.tx.position.create).not.toHaveBeenCalled();
  });

  it('throws 409 TARGET_POSITION_GONE if the target disappears inside the transaction', async () => {
    const h = makeService();
    const a = makePendingTrade('i1', 'e1', '2026-12-10T14:30:00.000Z', {
      targetMode: BrokerTargetMode.EXISTING_POSITION,
      targetPositionId: 'pos-gone',
      newPositionGroupKey: null,
    });
    (h.prisma.brokerPendingItem.findMany as jest.Mock).mockResolvedValue([a]);
    h.resolveAndValidateDraft.mockResolvedValue({
      draft: a.draftPayload,
      validationErrors: [],
      targetMode: BrokerTargetMode.EXISTING_POSITION,
      targetPositionId: 'pos-gone',
      newPositionGroupKey: null,
      resolvedStock: {
        canonicalSymbol: 'AAPL',
        exchangeId: 'ex-us',
        exchangeName: 'US Exchanges',
      },
    });
    h.tx.brokerPendingItem.updateMany.mockResolvedValue({ count: 1 });
    h.tx.position.findFirst.mockResolvedValue(null);

    let caught: unknown;
    try {
      await h.service.approvePendingItems('u1', ['i1']);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConflictException);
    expect((caught as ConflictException).getResponse()).toMatchObject({
      errorCode: BrokerSyncError.TARGET_POSITION_GONE,
    });
    expect(h.tx.transaction.create).not.toHaveBeenCalled();
  });

  it('groups shared newPositionGroupKey items into one position and swallows post-commit prime failures', async () => {
    const h = makeService();
    const a = makePendingTrade('i1', 'e1', '2026-12-12T14:30:00.000Z');
    const b = makePendingTrade('i2', 'e2', '2026-12-10T14:30:00.000Z');
    (h.prisma.brokerPendingItem.findMany as jest.Mock).mockResolvedValue([
      a,
      b,
    ]);
    h.resolveAndValidateDraft.mockImplementation(
      ({ draft }: { draft: unknown }) =>
        Promise.resolve({
          draft,
          validationErrors: [],
          targetMode: BrokerTargetMode.CREATE_NEW,
          targetPositionId: null,
          newPositionGroupKey: 'new:AAPL:USD',
          resolvedStock: {
            canonicalSymbol: 'AAPL',
            exchangeId: 'ex-us',
            exchangeName: 'US Exchanges',
          },
        }),
    );
    h.tx.brokerPendingItem.updateMany.mockResolvedValue({ count: 1 });
    h.tx.position.create.mockResolvedValue({
      id: 'pos-new',
      ticker: 'AAPL',
      canonicalSymbol: 'AAPL',
      exchangeId: 'ex-us',
      currency: 'USD',
    });
    h.tx.transaction.create
      .mockResolvedValueOnce({ id: 'txn-1' })
      .mockResolvedValueOnce({ id: 'txn-2' });
    h.tx.position.findUniqueOrThrow.mockResolvedValue({
      id: 'pos-new',
      ticker: 'AAPL',
      assetType: 'STOCK',
      canonicalSymbol: 'AAPL',
    });
    h.tx.transaction.findMany.mockResolvedValue([]);
    h.registerFromPosition.mockRejectedValue(new Error('network blip'));

    const res = await h.service.approvePendingItems('u1', ['i1', 'i2']);
    await new Promise((resolve) => setImmediate(resolve));

    expect(res).toEqual({ approvedCount: 2, createdPositionCount: 1 });
    expect(h.tx.position.create).toHaveBeenCalledTimes(1);
    const createArgs = h.tx.position.create.mock.calls[0] as [
      { data: { entryDate: Date } },
    ];
    expect(createArgs[0].data.entryDate).toEqual(
      new Date('2026-12-10T14:30:00.000Z'),
    );
    expect(h.tx.transaction.create).toHaveBeenCalledTimes(2);
    expect(h.tx.position.update).toHaveBeenCalledTimes(1);
    expect(h.tx.navSnapshot.deleteMany).toHaveBeenCalledTimes(1);
    expect(h.tx.navSnapshot.deleteMany).toHaveBeenCalledWith({
      where: {
        portfolioId: 'p1',
        date: { gte: new Date('2026-12-10T00:00:00.000Z') },
      },
    });
    expect(h.registerFromPosition).toHaveBeenCalledTimes(1);
  });

  it('rejects an empty id array cleanly when called directly', async () => {
    const h = makeService();
    await expect(
      h.service.approvePendingItems('u1', []),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('allows approving an item with stale stored errors once live re-validation passes', async () => {
    const h = makeService();
    const staleDividend = makePendingTrade(
      'div-1',
      'ibkr:cash:d1',
      '2026-12-10T12:00:00.000Z',
      {
        recordKind: BrokerPendingRecordKind.DIVIDEND,
        draftPayload: {
          recordKind: 'DIVIDEND',
          date: '2026-12-10T12:00:00.000Z',
          symbol: 'AAPL',
          description: 'Cash dividend',
          amount: '15.25',
          currency: 'USD',
          remarks: null,
        },
        targetMode: null,
        targetPositionId: null,
        newPositionGroupKey: null,
        validationErrors: [BrokerValidationError.TARGET_POSITION_REQUIRED],
      },
    );
    (h.prisma.brokerPendingItem.findMany as jest.Mock).mockResolvedValue([
      staleDividend,
    ]);
    h.resolveAndValidateDraft.mockResolvedValue({
      draft: staleDividend.draftPayload,
      validationErrors: [],
      targetMode: BrokerTargetMode.EXISTING_POSITION,
      targetPositionId: 'pos-aapl',
      newPositionGroupKey: null,
      resolvedStock: {
        canonicalSymbol: 'AAPL',
        exchangeId: 'ex-us',
        exchangeName: 'US Exchanges',
      },
    });
    h.tx.brokerPendingItem.updateMany.mockResolvedValue({ count: 1 });
    h.tx.position.findFirst.mockResolvedValue({
      id: 'pos-aapl',
      ticker: 'AAPL',
      currency: 'USD',
      assetType: AssetType.STOCK,
    });
    h.tx.transaction.create.mockResolvedValue({ id: 'txn-div' });
    h.tx.position.findUniqueOrThrow.mockResolvedValue({
      id: 'pos-aapl',
      ticker: 'AAPL',
      assetType: 'STOCK',
      canonicalSymbol: 'AAPL',
    });
    h.tx.transaction.findMany.mockResolvedValue([]);

    const res = await h.service.approvePendingItems('u1', ['div-1']);
    expect(res).toEqual({ approvedCount: 1, createdPositionCount: 0 });
    const claimArgs = h.tx.brokerPendingItem.updateMany.mock.calls[0] as [
      { where: { id: string; updatedAt: Date } },
    ];
    expect(claimArgs[0].where.id).toBe('div-1');
    expect(claimArgs[0].where.updatedAt).toEqual(staleDividend.updatedAt);
  });

  it('sorts non-UTC offset timestamps chronologically when creating a grouped position', async () => {
    const h = makeService();
    // 10:00+02:00 (08:00Z) is earlier than 09:00Z despite sorting after it lexicographically.
    const earlierOffset = makePendingTrade(
      'i-a',
      'e1',
      '2026-12-10T10:00:00+02:00',
    );
    const laterUtc = makePendingTrade('i-b', 'e2', '2026-12-10T09:00:00.000Z');
    (h.prisma.brokerPendingItem.findMany as jest.Mock).mockResolvedValue([
      laterUtc,
      earlierOffset,
    ]);
    h.resolveAndValidateDraft.mockImplementation(
      ({ draft }: { draft: unknown }) =>
        Promise.resolve({
          draft,
          validationErrors: [],
          targetMode: BrokerTargetMode.CREATE_NEW,
          targetPositionId: null,
          newPositionGroupKey: 'new:AAPL:USD',
          resolvedStock: {
            canonicalSymbol: 'AAPL',
            exchangeId: 'ex-us',
            exchangeName: 'US Exchanges',
          },
        }),
    );
    h.tx.brokerPendingItem.updateMany.mockResolvedValue({ count: 1 });
    h.tx.position.create.mockResolvedValue({
      id: 'pos-new',
      ticker: 'AAPL',
      canonicalSymbol: 'AAPL',
      exchangeId: 'ex-us',
      currency: 'USD',
    });
    h.tx.transaction.create
      .mockResolvedValueOnce({ id: 't1' })
      .mockResolvedValueOnce({ id: 't2' });
    h.tx.position.findUniqueOrThrow.mockResolvedValue({
      id: 'pos-new',
      ticker: 'AAPL',
      assetType: 'STOCK',
      canonicalSymbol: 'AAPL',
    });
    h.tx.transaction.findMany.mockResolvedValue([]);

    await h.service.approvePendingItems('u1', ['i-a', 'i-b']);
    const createArgs = h.tx.position.create.mock.calls[0] as [
      { data: { entryDate: Date } },
    ];
    expect(createArgs[0].data.entryDate).toEqual(
      new Date('2026-12-10T08:00:00.000Z'),
    );
  });

  it('creates a CRYPTO position and primes crypto cache and backfill on approval', async () => {
    const h = makeService();
    const cryptoTrade = makePendingTrade(
      'c-1',
      'futu:crypto-order:acc1:o1',
      '2026-12-10T10:00:00.000Z',
      {
        draftPayload: {
          recordKind: 'TRADE',
          assetType: 'CRYPTO',
          date: '2026-12-10T10:00:00.000Z',
          symbol: 'BTC',
          listingExchange: null,
          isin: null,
          conid: null,
          description: 'BTCUSD',
          side: 'BUY',
          quantity: '0.5',
          price: '90000',
          fees: '0',
          currency: 'USD',
          remarks: null,
        },
        newPositionGroupKey: 'new:CRYPTO:BTC:USD',
      },
    );
    (h.prisma.brokerPendingItem.findMany as jest.Mock).mockResolvedValue([
      cryptoTrade,
    ]);
    h.resolveAndValidateDraft.mockResolvedValue({
      draft: cryptoTrade.draftPayload,
      validationErrors: [],
      targetMode: BrokerTargetMode.CREATE_NEW,
      targetPositionId: null,
      newPositionGroupKey: 'new:CRYPTO:BTC:USD',
      resolvedStock: null,
      resolvedCrypto: { id: 'btc-asset-1', symbol: 'BTC' },
    });
    h.tx.brokerPendingItem.updateMany.mockResolvedValue({ count: 1 });
    h.tx.position.create.mockResolvedValue({
      id: 'pos-btc',
      ticker: 'BTC',
      cryptoAssetId: 'btc-asset-1',
      currency: 'USD',
      assetType: AssetType.CRYPTO,
    });
    h.tx.transaction.create.mockResolvedValue({ id: 'txn-btc' });
    h.tx.position.findUniqueOrThrow.mockResolvedValue({
      id: 'pos-btc',
      ticker: 'BTC',
      assetType: AssetType.CRYPTO,
      canonicalSymbol: null,
    });
    h.tx.transaction.findMany.mockResolvedValue([]);

    const res = await h.service.approvePendingItems('u1', ['c-1']);
    await new Promise((resolve) => setImmediate(resolve));

    expect(res).toEqual({ approvedCount: 1, createdPositionCount: 1 });
    const posArgs = h.tx.position.create.mock.calls[0] as [
      {
        data: { assetType: AssetType; cryptoAssetId: string; exchange: string };
      },
    ];
    expect(posArgs[0].data).toMatchObject({
      assetType: AssetType.CRYPTO,
      cryptoAssetId: 'btc-asset-1',
      exchange: '',
    });
    expect(h.primeCryptoCache).toHaveBeenCalledWith('BTC', 'btc-asset-1');
    expect(h.backfillPrimeKey).toHaveBeenCalledWith('CRYPTO', 'btc-asset-1', {
      syncTimeoutMs: expect.any(Number) as number,
    });
  });

  it('rejects manual approval when CURRENCY_UNCONFIRMED is present in stored validationErrors', async () => {
    const h = makeService();
    const item = makePendingTrade(
      'cl-unconfirmed',
      'futu:cashlog:1',
      '2026-12-15T12:00:00.000Z',
      {
        recordKind: BrokerPendingRecordKind.CASHFLOW,
        validationErrors: [BrokerValidationError.CURRENCY_UNCONFIRMED],
        draftPayload: {
          recordKind: 'CASHFLOW',
          date: '2026-12-15T12:00:00.000Z',
          type: 'DEPOSIT',
          amount: '100',
          currency: 'HKD',
          symbol: null,
          description: null,
          remarks: null,
        },
        targetMode: null,
        newPositionGroupKey: null,
      },
    );
    (h.prisma.brokerPendingItem.findMany as jest.Mock).mockResolvedValue([
      item,
    ]);
    h.resolveAndValidateDraft.mockResolvedValue({
      draft: item.draftPayload,
      validationErrors: [],
      targetMode: null,
      targetPositionId: null,
      newPositionGroupKey: null,
      resolvedStock: null,
      resolvedCrypto: null,
    });

    await expect(
      h.service.approvePendingItems('u1', ['cl-unconfirmed']),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.prismaTx).not.toHaveBeenCalled();
  });

  it('autoApproveSyncRunItems approves clean trades, skips CURRENCY_UNCONFIRMED, and auto-matches same-run dividends in pass 2', async () => {
    const h = makeService();
    const buyItem = makePendingTrade(
      'buy-1',
      'ibkr:1',
      '2026-12-10T14:30:00.000Z',
    );
    const unconfirmedCashflow = makePendingTrade(
      'cf-1',
      'futu:cashlog:1',
      '2026-12-11T12:00:00.000Z',
      {
        recordKind: BrokerPendingRecordKind.CASHFLOW,
        validationErrors: [BrokerValidationError.CURRENCY_UNCONFIRMED],
        draftPayload: {
          recordKind: 'CASHFLOW',
          date: '2026-12-11T12:00:00.000Z',
          type: 'DEPOSIT',
          amount: '500',
          currency: 'HKD',
          symbol: null,
          description: null,
          remarks: null,
        },
        targetMode: null,
        newPositionGroupKey: null,
      },
    );
    const deferredDividend = makePendingTrade(
      'div-1',
      'ibkr:div:1',
      '2026-12-15T12:00:00.000Z',
      {
        recordKind: BrokerPendingRecordKind.DIVIDEND,
        validationErrors: [BrokerValidationError.TARGET_POSITION_REQUIRED],
        draftPayload: {
          recordKind: 'DIVIDEND',
          date: '2026-12-15T12:00:00.000Z',
          symbol: 'AAPL',
          description: 'Cash Div',
          amount: '10',
          currency: 'USD',
          remarks: null,
        },
        targetMode: null,
        targetPositionId: null,
        newPositionGroupKey: null,
      },
    );

    (h.prisma.brokerPendingItem.findMany as jest.Mock).mockResolvedValue([
      buyItem,
      unconfirmedCashflow,
      deferredDividend,
    ]);
    h.resolveAndValidateDraft
      .mockResolvedValueOnce({
        draft: buyItem.draftPayload,
        validationErrors: [],
        targetMode: BrokerTargetMode.CREATE_NEW,
        targetPositionId: null,
        newPositionGroupKey: 'new:AAPL:USD',
        resolvedStock: {
          canonicalSymbol: 'AAPL',
          exchangeId: 'ex-us',
          exchangeName: 'NASDAQ',
        },
        resolvedCrypto: null,
      })
      .mockResolvedValueOnce({
        draft: deferredDividend.draftPayload,
        validationErrors: [],
        targetMode: BrokerTargetMode.EXISTING_POSITION,
        targetPositionId: 'pos-aapl',
        newPositionGroupKey: null,
        resolvedStock: null,
        resolvedCrypto: null,
      });

    h.tx.brokerPendingItem.updateMany.mockResolvedValue({ count: 1 });
    h.tx.position.create.mockResolvedValue({
      id: 'pos-aapl',
      ticker: 'AAPL',
      canonicalSymbol: 'AAPL',
      exchangeId: 'ex-us',
      currency: 'USD',
      assetType: AssetType.STOCK,
    });
    h.tx.position.findFirst.mockResolvedValue({
      id: 'pos-aapl',
      ticker: 'AAPL',
      currency: 'USD',
      assetType: AssetType.STOCK,
    });
    h.tx.position.findUniqueOrThrow.mockResolvedValue({
      id: 'pos-aapl',
      ticker: 'AAPL',
      assetType: AssetType.STOCK,
      canonicalSymbol: 'AAPL',
    });
    h.tx.transaction.create
      .mockResolvedValueOnce({ id: 'txn-buy' })
      .mockResolvedValueOnce({ id: 'txn-div' });
    h.tx.transaction.findMany.mockResolvedValue([]);

    const res = await h.service.autoApproveSyncRunItems('u1', 'run-1');
    await new Promise((resolve) => setImmediate(resolve));

    expect(res).toEqual({ approvedCount: 2, createdPositionCount: 1 });
    expect(h.tx.brokerPendingItem.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'div-1' },
        data: expect.objectContaining({
          committedEntityType: 'TRANSACTION',
          committedEntityId: 'txn-div',
          targetMode: BrokerTargetMode.EXISTING_POSITION,
          targetPositionId: 'pos-aapl',
          validationErrors: [],
        }) as unknown,
      }),
    );
  });
});
