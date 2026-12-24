import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  BrokerConnection,
  BrokerConnectionStatus,
  BrokerPendingItemStatus,
  BrokerPendingRecordKind,
  BrokerProvider,
  BrokerSyncRunStatus,
  BrokerSyncTrigger,
  BrokerTargetMode,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  BrokerSyncError,
  BrokerValidationError,
  IbkrFlexError,
} from './broker-sync.constants';
import { BrokerConnectionService } from './broker-connection.service';
import { BrokerApproveService } from './broker-approve.service';
import { BrokerItemResolverService } from './broker-item-resolver.service';
import { IbkrFlexApiError, IbkrFlexClient } from './ibkr/ibkr-flex.client';
import { IbkrSyncAdapter } from './ibkr/ibkr-sync.adapter';
import { FutuSyncAdapter } from './futu/futu-sync.adapter';
import { FutuOpenApiClient } from './futu/futu-openapi.client';
import { BrokerSyncService } from './broker-sync.service';

const makeConnection = (
  overrides: Partial<BrokerConnection> = {},
): BrokerConnection => ({
  id: 'conn-1',
  userId: 'u1',
  portfolioId: 'p1',
  provider: BrokerProvider.IBKR,
  encryptedToken: 'enc',
  tokenLast4: '9999',
  flexQueryId: '12345',
  providerConfig: null,
  reportTimezone: 'America/New_York',
  autoSyncEnabled: true,
  autoApproveEnabled: false,
  lastSyncedAt: null,
  lastSyncCursorDate: new Date('2026-12-20T00:00:00.000Z'),
  lastSyncStatus: BrokerConnectionStatus.OK,
  lastSyncErrorCode: null,
  createdAt: new Date('2026-12-01T00:00:00.000Z'),
  updatedAt: new Date('2026-12-01T00:00:00.000Z'),
  ...overrides,
});

function makeService() {
  const runCreate = jest.fn();
  const runUpdate = jest.fn();
  const runFindMany = jest.fn();
  const runCount = jest.fn();
  const connUpdate = jest.fn();
  const connFindUnique = jest.fn().mockResolvedValue({
    encryptedToken: 'enc',
    flexQueryId: '12345',
    providerConfig: null,
    autoApproveEnabled: false,
    lastSyncStatus: BrokerConnectionStatus.OK,
  });
  const itemFindMany = jest.fn();
  const itemFindFirst = jest.fn();
  const itemFindFirstOrThrow = jest.fn();
  const itemCreateMany = jest.fn();
  const itemUpdateMany = jest.fn();
  const itemCount = jest.fn();
  const tx = {
    brokerSyncRun: { update: runUpdate },
    brokerConnection: { findUnique: connFindUnique, update: connUpdate },
  };
  const transaction = jest.fn((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (client: typeof tx) => unknown)(tx)
      : Promise.all(arg as Promise<unknown>[]),
  );

  const prisma = {
    brokerSyncRun: {
      create: runCreate,
      update: runUpdate,
      findMany: runFindMany,
      count: runCount,
    },
    brokerConnection: { findUnique: connFindUnique, update: connUpdate },
    brokerPendingItem: {
      findMany: itemFindMany,
      findFirst: itemFindFirst,
      findFirstOrThrow: itemFindFirstOrThrow,
      createMany: itemCreateMany,
      updateMany: itemUpdateMany,
      count: itemCount,
    },
    userSettings: {
      findUnique: jest.fn().mockResolvedValue({ preferredLanguage: 'en' }),
    },
    $transaction: transaction,
  } as unknown as PrismaService;

  const createForUser = jest.fn().mockResolvedValue(undefined);
  const notifications = {
    createForUser,
  } as unknown as NotificationsService;

  const connectionService = {
    getDecryptedConnectionForSync: jest.fn().mockResolvedValue({
      connection: makeConnection(),
      token: 'super-secret-ibkr-token',
    }),
  } as unknown as BrokerConnectionService;

  const ibkrClient = {
    fetchActivityXmlForRange: jest.fn(),
  } as unknown as IbkrFlexClient;
  const ibkrAdapter = new IbkrSyncAdapter(ibkrClient);
  const futuAdapter = new FutuSyncAdapter({} as FutuOpenApiClient);

  const resolveAndValidateDraft = jest.fn();
  const itemResolver = {
    resolveAndValidateDraft,
  } as unknown as BrokerItemResolverService;

  const autoApproveSyncRunItems = jest
    .fn()
    .mockResolvedValue({ approvedCount: 0, createdPositionCount: 0 });
  const approveService = {
    autoApproveSyncRunItems,
  } as unknown as BrokerApproveService;

  return {
    service: new BrokerSyncService(
      prisma,
      connectionService,
      itemResolver,
      approveService,
      notifications,
      ibkrAdapter,
      futuAdapter,
    ),
    runCreate,
    runUpdate,
    connUpdate,
    connFindUnique,
    itemFindMany,
    itemFindFirst,
    itemFindFirstOrThrow,
    itemCreateMany,
    itemUpdateMany,
    connectionService,
    ibkrClient,
    resolveAndValidateDraft,
    autoApproveSyncRunItems,
    createForUser,
  };
}

const SAMPLE_XML = (accountId: string) => `
<FlexQueryResponse>
  <FlexStatements>
    <FlexStatement accountId="${accountId}" fromDate="20261201" toDate="20261220">
      <Trades>
        <Trade accountId="${accountId}" assetCategory="STK" symbol="AAPL" currency="USD"
          buySell="BUY" quantity="2" tradePrice="190" ibCommission="-1" ibCommissionCurrency="USD"
          ibOrderID="1001" dateTime="20261215;093000" levelOfDetail="EXECUTION" />
        <Trade accountId="${accountId}" assetCategory="OPT" symbol="AAPL 261218C00200000"
          currency="USD" buySell="BUY" quantity="1" tradePrice="5" ibOrderID="1002"
          dateTime="20261215;093500" levelOfDetail="EXECUTION" />
      </Trades>
      <CashTransactions>
        <CashTransaction accountId="${accountId}" currency="USD" amount="100"
          type="Deposits/Withdrawals" dateTime="20261214" transactionID="TXN1"
          levelOfDetail="DETAIL" />
      </CashTransactions>
    </FlexStatement>
  </FlexStatements>
</FlexQueryResponse>`;

describe('BrokerSyncService', () => {
  it('maps P2002 on running sync creation to 409 SYNC_ALREADY_RUNNING', async () => {
    const h = makeService();
    h.runCreate.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    let caught: unknown;
    try {
      await h.service.triggerSync('u1', BrokerProvider.IBKR, {});
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConflictException);
    expect((caught as ConflictException).getResponse()).toMatchObject({
      errorCode: BrokerSyncError.SYNC_ALREADY_RUNNING,
    });
  });

  it('rejects partial, reversed, and >5y bulk date ranges', async () => {
    const h = makeService();

    await expect(
      h.service.triggerSync('u1', BrokerProvider.IBKR, {
        fromDate: '2026-01-01',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.triggerSync('u1', BrokerProvider.IBKR, {
        fromDate: '2026-02-01',
        toDate: '2026-01-01',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    let caught: unknown;
    try {
      await h.service.triggerSync('u1', BrokerProvider.IBKR, {
        fromDate: '2015-01-01',
        toDate: '2026-01-01',
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toMatchObject({
      errorCode: BrokerSyncError.DATE_RANGE_TOO_LONG,
    });
  });

  it('deduplicates, sanitizes rawPayload accountId, counts unsupported, and never regresses cursor', async () => {
    const h = makeService();
    const conn = makeConnection({
      lastSyncCursorDate: new Date('2026-12-20T00:00:00.000Z'),
    });
    (h.ibkrClient.fetchActivityXmlForRange as jest.Mock).mockResolvedValue([
      SAMPLE_XML('U0000000'),
    ]);
    h.itemFindMany.mockResolvedValue([{ externalId: 'ibkr:cash:TXN1' }]);
    h.resolveAndValidateDraft.mockImplementation(
      ({ draft }: { draft: unknown }) =>
        Promise.resolve({
          draft,
          validationErrors: [],
          targetMode: BrokerTargetMode.CREATE_NEW,
          targetPositionId: null,
          newPositionGroupKey: 'new:AAPL:USD',
          resolvedStock: null,
        }),
    );
    h.itemCreateMany.mockResolvedValue({ count: 1 });
    h.runUpdate.mockImplementation(({ data }) =>
      Promise.resolve({
        id: 'run-1',
        userId: 'u1',
        connectionId: conn.id,
        trigger: BrokerSyncTrigger.BULK_PERIOD,
        fromDate: new Date('2026-12-01T00:00:00.000Z'),
        toDate: new Date('2026-12-16T00:00:00.000Z'),
        createdAt: new Date('2026-12-22T00:00:00.000Z'),
        ...data,
      }),
    );
    h.connUpdate.mockResolvedValue(conn);

    const dto = await h.service.executeSyncRun(
      'u1',
      'run-1',
      conn,
      'secret',
      '2026-12-01',
      '2026-12-16',
      new Date('2026-12-22T00:00:00.000Z'),
    );

    expect(dto.status).toBe(BrokerSyncRunStatus.COMPLETED);
    expect(dto.stagedCount).toBe(1);
    expect(dto.duplicateCount).toBe(1);
    expect(dto.unsupportedCount).toBe(1);
    expect(dto.unsupportedBreakdown).toEqual({ 'ASSET_CATEGORY:OPT': 1 });

    const insertedRows = (
      h.itemCreateMany.mock.calls as [Prisma.BrokerPendingItemCreateManyArgs][]
    )[0][0].data as Prisma.BrokerPendingItemCreateManyInput[];
    expect(insertedRows).toHaveLength(1);
    expect(insertedRows[0].rawPayload).not.toHaveProperty('accountId');

    const connUpdateArgs = h.connUpdate.mock.calls[0] as [
      { data: { lastSyncCursorDate: Date } },
    ];
    expect(connUpdateArgs[0].data.lastSyncCursorDate).toEqual(
      new Date('2026-12-20T00:00:00.000Z'),
    );
  });

  it('disables autoSync and leaves run counts null on TOKEN_EXPIRED', async () => {
    const h = makeService();
    const conn = makeConnection();
    (h.ibkrClient.fetchActivityXmlForRange as jest.Mock).mockRejectedValue(
      new IbkrFlexApiError(IbkrFlexError.TOKEN_EXPIRED, 'Expired', '1012'),
    );
    h.runUpdate.mockImplementation(({ data }) =>
      Promise.resolve({
        id: 'run-1',
        userId: 'u1',
        connectionId: conn.id,
        trigger: BrokerSyncTrigger.MANUAL,
        fromDate: new Date('2026-12-17T00:00:00.000Z'),
        toDate: new Date('2026-12-22T00:00:00.000Z'),
        stagedCount: null,
        duplicateCount: null,
        unsupportedCount: null,
        unsupportedBreakdown: null,
        createdAt: new Date('2026-12-22T00:00:00.000Z'),
        ...data,
      }),
    );
    h.connUpdate.mockResolvedValue(conn);

    const dto = await h.service.executeSyncRun(
      'u1',
      'run-1',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
    );

    expect(dto.status).toBe(BrokerSyncRunStatus.FAILED);
    expect(dto.errorCode).toBe(IbkrFlexError.TOKEN_EXPIRED);
    expect(dto.stagedCount).toBeNull();
    expect(dto.duplicateCount).toBeNull();
    expect(dto.unsupportedCount).toBeNull();
    expect(h.connUpdate).toHaveBeenCalledWith({
      where: { id: conn.id },
      data: {
        lastSyncStatus: BrokerConnectionStatus.TOKEN_EXPIRED,
        lastSyncErrorCode: IbkrFlexError.TOKEN_EXPIRED,
        autoSyncEnabled: false,
      },
    });
  });

  it('clears remarks on empty/null and resets listingExchange + auto-resolution when trade symbol changes', async () => {
    const h = makeService();
    const existing = {
      id: 'item-1',
      userId: 'u1',
      portfolioId: 'p1',
      connectionId: 'conn-1',
      syncRunId: 'run-1',
      externalId: 'ibkr:order:1',
      recordKind: BrokerPendingRecordKind.TRADE,
      status: BrokerPendingItemStatus.PENDING,
      rawPayload: {},
      draftPayload: {
        recordKind: 'TRADE',
        date: '2026-12-15T14:30:00.000Z',
        symbol: '700.HK',
        listingExchange: 'SEHK',
        isin: null,
        conid: null,
        description: null,
        side: 'BUY',
        quantity: '10',
        price: '400',
        fees: '0',
        currency: 'HKD',
        remarks: 'old note',
      },
      targetMode: BrokerTargetMode.EXISTING_POSITION,
      targetPositionId: 'pos-hk',
      newPositionGroupKey: null,
      validationErrors: [],
      committedEntityType: null,
      committedEntityId: null,
      resolvedAt: null,
      createdAt: new Date('2026-12-22T00:00:00.000Z'),
      updatedAt: new Date('2026-12-22T00:00:00.000Z'),
    };
    h.itemFindFirst.mockResolvedValue(existing);
    h.resolveAndValidateDraft.mockResolvedValue({
      draft: {
        ...existing.draftPayload,
        symbol: 'AAPL',
        listingExchange: null,
        remarks: null,
      },
      validationErrors: [],
      targetMode: BrokerTargetMode.CREATE_NEW,
      targetPositionId: null,
      newPositionGroupKey: 'new:AAPL:HKD',
      resolvedStock: null,
    });
    h.itemUpdateMany.mockResolvedValue({ count: 1 });
    h.itemFindFirstOrThrow.mockResolvedValue({
      ...existing,
      targetMode: BrokerTargetMode.CREATE_NEW,
      targetPositionId: null,
    });

    await h.service.updatePendingItem('u1', 'item-1', {
      draft: { symbol: 'AAPL', remarks: '   ' },
    });

    const resolveArgs = h.resolveAndValidateDraft.mock.calls[0] as [
      {
        explicitTarget: boolean;
        targetMode: BrokerTargetMode | null;
        targetPositionId: string | null;
        draft: {
          symbol: string;
          listingExchange: string | null;
          remarks: string | null;
        };
      },
    ];
    expect(resolveArgs[0].explicitTarget).toBe(false);
    expect(resolveArgs[0].targetMode).toBeNull();
    expect(resolveArgs[0].targetPositionId).toBeNull();
    expect(resolveArgs[0].draft).toMatchObject({
      symbol: 'AAPL',
      listingExchange: null,
      remarks: null,
    });
  });

  it('throws 404 on dismiss when any item is not owned by the caller, and 409 on restore if not DISMISSED', async () => {
    const h = makeService();
    h.itemFindMany.mockResolvedValue([{ id: 'item-1' }]);

    await expect(
      h.service.dismissPendingItems('u1', ['item-1', 'item-other-user']),
    ).rejects.toBeInstanceOf(NotFoundException);

    h.itemFindFirst.mockResolvedValue({
      id: 'item-1',
      status: BrokerPendingItemStatus.APPROVED,
    });
    await expect(
      h.service.restorePendingItem('u1', 'item-1'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('does not advance cursor across a forward gap and skips connection update if credentials rotated mid-run', async () => {
    const h = makeService();
    const conn = makeConnection({
      lastSyncCursorDate: new Date('2026-01-10T00:00:00.000Z'),
    });
    (h.ibkrClient.fetchActivityXmlForRange as jest.Mock).mockResolvedValue([
      SAMPLE_XML('U0000000'),
    ]);
    h.itemFindMany.mockResolvedValue([]);
    h.resolveAndValidateDraft.mockImplementation(
      ({ draft }: { draft: unknown }) =>
        Promise.resolve({
          draft,
          validationErrors: [],
          targetMode: BrokerTargetMode.CREATE_NEW,
          targetPositionId: null,
          newPositionGroupKey: 'new:AAPL:USD',
          resolvedStock: null,
        }),
    );
    h.itemCreateMany.mockResolvedValue({ count: 2 });
    h.runUpdate.mockImplementation(({ data }) =>
      Promise.resolve({
        id: 'run-gap',
        userId: 'u1',
        connectionId: conn.id,
        trigger: BrokerSyncTrigger.BULK_PERIOD,
        fromDate: new Date('2026-12-01T00:00:00.000Z'),
        toDate: new Date('2026-12-16T00:00:00.000Z'),
        createdAt: new Date('2026-12-22T00:00:00.000Z'),
        ...data,
      }),
    );

    await h.service.executeSyncRun(
      'u1',
      'run-gap',
      conn,
      'secret',
      '2026-12-01',
      '2026-12-16',
      new Date('2026-12-22T00:00:00.000Z'),
    );
    const gapArgs = h.connUpdate.mock.calls[0] as [
      { data: { lastSyncCursorDate: Date } },
    ];
    expect(gapArgs[0].data.lastSyncCursorDate).toEqual(
      new Date('2026-01-10T00:00:00.000Z'),
    );

    h.connUpdate.mockClear();
    h.connFindUnique.mockResolvedValueOnce({
      encryptedToken: 'enc-rotated',
      flexQueryId: '12345',
    });
    (h.ibkrClient.fetchActivityXmlForRange as jest.Mock).mockRejectedValueOnce(
      new IbkrFlexApiError(IbkrFlexError.TOKEN_EXPIRED, 'Expired', '1012'),
    );
    await h.service.executeSyncRun(
      'u1',
      'run-stale',
      conn,
      'secret',
      '2026-12-01',
      '2026-12-16',
    );
    expect(h.connUpdate).not.toHaveBeenCalled();
  });

  it('classifies malformed XML as INVALID_XML and rejects target edits on CASHFLOW items', async () => {
    const h = makeService();
    const conn = makeConnection();
    (h.ibkrClient.fetchActivityXmlForRange as jest.Mock).mockResolvedValue([
      '<broken',
    ]);
    h.runUpdate.mockImplementation(({ data }) =>
      Promise.resolve({
        id: 'run-xml',
        userId: 'u1',
        connectionId: conn.id,
        trigger: BrokerSyncTrigger.MANUAL,
        fromDate: new Date('2026-12-17T00:00:00.000Z'),
        toDate: new Date('2026-12-22T00:00:00.000Z'),
        stagedCount: null,
        duplicateCount: null,
        unsupportedCount: null,
        unsupportedBreakdown: null,
        createdAt: new Date('2026-12-22T00:00:00.000Z'),
        ...data,
      }),
    );
    const dto = await h.service.executeSyncRun(
      'u1',
      'run-xml',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
    );
    expect(dto.errorCode).toBe(IbkrFlexError.INVALID_XML);

    h.itemFindFirst.mockResolvedValue({
      id: 'cf-1',
      userId: 'u1',
      portfolioId: 'p1',
      recordKind: BrokerPendingRecordKind.CASHFLOW,
      status: BrokerPendingItemStatus.PENDING,
      draftPayload: {
        recordKind: 'CASHFLOW',
        date: '2026-12-10T12:00:00.000Z',
        type: 'DEPOSIT',
        amount: '100',
        currency: 'USD',
        symbol: null,
        description: null,
        remarks: null,
      },
      targetMode: null,
      targetPositionId: null,
    });
    await expect(
      h.service.updatePendingItem('u1', 'cf-1', {
        targetMode: BrokerTargetMode.CREATE_NEW,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('clears listingExchange on currency-only edits and re-auto-matches when DIVIDEND targetPositionId is cleared', async () => {
    const h = makeService();
    h.itemFindFirst.mockResolvedValueOnce({
      id: 'tr-1',
      userId: 'u1',
      portfolioId: 'p1',
      connectionId: 'conn-1',
      syncRunId: 'run-1',
      externalId: 'ibkr:order:99',
      recordKind: BrokerPendingRecordKind.TRADE,
      status: BrokerPendingItemStatus.PENDING,
      rawPayload: {},
      draftPayload: {
        recordKind: 'TRADE',
        date: '2026-12-15T14:30:00.000Z',
        symbol: 'SHOP',
        listingExchange: 'NYSE',
        isin: null,
        conid: null,
        description: null,
        side: 'BUY',
        quantity: '1',
        price: '100',
        fees: '0',
        currency: 'USD',
        remarks: null,
      },
      targetMode: BrokerTargetMode.EXISTING_POSITION,
      targetPositionId: 'pos-us',
      newPositionGroupKey: null,
      validationErrors: [],
      committedEntityType: null,
      committedEntityId: null,
      resolvedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    h.resolveAndValidateDraft.mockResolvedValue({
      draft: {
        recordKind: 'TRADE',
        date: '2026-12-15T14:30:00.000Z',
        symbol: 'SHOP',
        listingExchange: null,
        isin: null,
        conid: null,
        description: null,
        side: 'BUY',
        quantity: '1',
        price: '100',
        fees: '0',
        currency: 'CAD',
        remarks: null,
      },
      validationErrors: [],
      targetMode: BrokerTargetMode.CREATE_NEW,
      targetPositionId: null,
      newPositionGroupKey: 'new:SHOP:CAD',
      resolvedStock: null,
    });
    h.itemUpdateMany.mockResolvedValue({ count: 1 });
    h.itemFindFirstOrThrow.mockResolvedValue({
      id: 'tr-1',
      userId: 'u1',
      portfolioId: 'p1',
      connectionId: 'conn-1',
      syncRunId: 'run-1',
      externalId: 'ibkr:order:99',
      recordKind: BrokerPendingRecordKind.TRADE,
      status: BrokerPendingItemStatus.PENDING,
      rawPayload: {},
      draftPayload: {},
      targetMode: BrokerTargetMode.CREATE_NEW,
      targetPositionId: null,
      newPositionGroupKey: 'new:SHOP:CAD',
      validationErrors: [],
      committedEntityType: null,
      committedEntityId: null,
      resolvedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await h.service.updatePendingItem('u1', 'tr-1', {
      draft: { currency: 'CAD' },
    });
    const currencyArgs = h.resolveAndValidateDraft.mock.calls[0] as [
      { draft: { listingExchange: string | null }; explicitTarget: boolean },
    ];
    expect(currencyArgs[0].draft.listingExchange).toBeNull();
    expect(currencyArgs[0].explicitTarget).toBe(false);

    h.resolveAndValidateDraft.mockClear();
    h.itemFindFirst.mockResolvedValueOnce({
      id: 'div-1',
      userId: 'u1',
      portfolioId: 'p1',
      connectionId: 'conn-1',
      syncRunId: 'run-1',
      externalId: 'ibkr:cash:d1',
      recordKind: BrokerPendingRecordKind.DIVIDEND,
      status: BrokerPendingItemStatus.PENDING,
      rawPayload: {},
      draftPayload: {
        recordKind: 'DIVIDEND',
        date: '2026-12-15T12:00:00.000Z',
        symbol: 'AAPL',
        description: null,
        amount: '5',
        currency: 'USD',
        remarks: null,
      },
      targetMode: BrokerTargetMode.EXISTING_POSITION,
      targetPositionId: 'pos-old',
      newPositionGroupKey: null,
      validationErrors: [],
      committedEntityType: null,
      committedEntityId: null,
      resolvedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await h.service.updatePendingItem('u1', 'div-1', {
      targetPositionId: null,
    });
    const divArgs = h.resolveAndValidateDraft.mock.calls[0] as [
      { explicitTarget: boolean; targetMode: BrokerTargetMode | null },
    ];
    expect(divArgs[0].explicitTarget).toBe(false);
    expect(divArgs[0].targetMode).toBeNull();
  });

  it('preserves CURRENCY_UNCONFIRMED until PATCH explicitly includes draft.currency', async () => {
    const h = makeService();
    const baseItem = {
      id: 'cl-1',
      userId: 'u1',
      portfolioId: 'p1',
      connectionId: 'conn-futu',
      syncRunId: 'run-1',
      externalId: 'futu:cashlog:acc:h1',
      recordKind: BrokerPendingRecordKind.CASHFLOW,
      status: BrokerPendingItemStatus.PENDING,
      connection: { provider: BrokerProvider.FUTU },
      rawPayload: {},
      draftPayload: {
        recordKind: 'CASHFLOW',
        date: '2026-12-15T12:00:00.000Z',
        type: 'DEPOSIT',
        amount: '1000',
        currency: 'HKD',
        symbol: null,
        description: 'Wire deposit',
        remarks: null,
      },
      targetMode: null,
      targetPositionId: null,
      newPositionGroupKey: null,
      validationErrors: [BrokerValidationError.CURRENCY_UNCONFIRMED],
      committedEntityType: null,
      committedEntityId: null,
      resolvedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    h.resolveAndValidateDraft.mockImplementation(
      ({ draft }: { draft: unknown }) =>
        Promise.resolve({
          draft,
          validationErrors: [],
          targetMode: null,
          targetPositionId: null,
          newPositionGroupKey: null,
          resolvedStock: null,
          resolvedCrypto: null,
        }),
    );
    h.itemUpdateMany.mockResolvedValue({ count: 1 });
    h.itemFindFirstOrThrow.mockResolvedValue(baseItem);

    // Edit amount only -> CURRENCY_UNCONFIRMED stays.
    h.itemFindFirst.mockResolvedValueOnce(baseItem);
    await h.service.updatePendingItem('u1', 'cl-1', {
      draft: { amount: '1200' },
    });
    const firstUpdate = h.itemUpdateMany.mock.calls[0] as [
      { data: { validationErrors: string[] } },
    ];
    expect(firstUpdate[0].data.validationErrors).toEqual([
      BrokerValidationError.CURRENCY_UNCONFIRMED,
    ]);

    // Explicitly include currency (even unchanged) -> CURRENCY_UNCONFIRMED clears.
    h.itemUpdateMany.mockClear();
    h.itemFindFirst.mockResolvedValueOnce(baseItem);
    await h.service.updatePendingItem('u1', 'cl-1', {
      draft: { currency: 'HKD' },
    });
    const secondUpdate = h.itemUpdateMany.mock.calls[0] as [
      { data: { validationErrors: string[] } },
    ];
    expect(secondUpdate[0].data.validationErrors).toEqual([]);
  });

  it('auto-approves clean items when autoApproveEnabled is true and sends auto-import notifications', async () => {
    const h = makeService();
    const conn = makeConnection({ autoApproveEnabled: true });
    h.connFindUnique.mockResolvedValue({
      encryptedToken: 'enc',
      flexQueryId: '12345',
      providerConfig: null,
      autoApproveEnabled: true,
      lastSyncStatus: BrokerConnectionStatus.OK,
    });
    (h.ibkrClient.fetchActivityXmlForRange as jest.Mock).mockResolvedValue([
      SAMPLE_XML('U123456'),
    ]);
    h.itemFindMany.mockResolvedValue([]);
    h.resolveAndValidateDraft.mockResolvedValue({
      draft: {
        recordKind: 'TRADE',
        date: '2026-12-15T14:30:00.000Z',
        symbol: 'AAPL',
        listingExchange: null,
        isin: null,
        conid: null,
        description: null,
        side: 'BUY',
        quantity: '2',
        price: '190',
        fees: '1',
        currency: 'USD',
        remarks: null,
      },
      validationErrors: [],
      targetMode: BrokerTargetMode.CREATE_NEW,
      targetPositionId: null,
      newPositionGroupKey: 'new:AAPL:USD',
      resolvedStock: null,
    });
    h.itemCreateMany.mockResolvedValue({ count: 2 });
    h.autoApproveSyncRunItems.mockResolvedValue({
      approvedCount: 1,
      createdPositionCount: 1,
    });
    h.runUpdate.mockImplementation(({ data }) =>
      Promise.resolve({
        id: 'run-1',
        userId: 'u1',
        connectionId: conn.id,
        trigger: BrokerSyncTrigger.MANUAL,
        fromDate: new Date('2026-12-01T00:00:00.000Z'),
        toDate: new Date('2026-12-16T00:00:00.000Z'),
        createdAt: new Date('2026-12-22T00:00:00.000Z'),
        ...data,
      }),
    );

    const dto = await h.service.executeSyncRun(
      'u1',
      'run-1',
      conn,
      'secret',
      '2026-12-01',
      '2026-12-16',
      new Date('2026-12-22T00:00:00.000Z'),
    );

    expect(h.autoApproveSyncRunItems).toHaveBeenCalledWith('u1', 'run-1');
    expect(dto.stagedCount).toBe(1);
    expect(dto.autoApprovedCount).toBe(1);
    expect(h.createForUser).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({
        title: 'Broker sync completed',
        body: 'Auto-imported 1 item from IBKR; 1 item needs review.',
      }),
    );
  });

  it('catches autoApproveSyncRunItems failures and leaves items pending', async () => {
    const h = makeService();
    const conn = makeConnection({ autoApproveEnabled: true });
    h.connFindUnique.mockResolvedValue({
      encryptedToken: 'enc',
      flexQueryId: '12345',
      providerConfig: null,
      autoApproveEnabled: true,
      lastSyncStatus: BrokerConnectionStatus.OK,
    });
    (h.ibkrClient.fetchActivityXmlForRange as jest.Mock).mockResolvedValue([
      SAMPLE_XML('U123456'),
    ]);
    h.itemFindMany.mockResolvedValue([]);
    h.resolveAndValidateDraft.mockResolvedValue({
      draft: {
        recordKind: 'TRADE',
        date: '2026-12-15T14:30:00.000Z',
        symbol: 'AAPL',
        listingExchange: null,
        isin: null,
        conid: null,
        description: null,
        side: 'BUY',
        quantity: '2',
        price: '190',
        fees: '1',
        currency: 'USD',
        remarks: null,
      },
      validationErrors: [],
      targetMode: BrokerTargetMode.CREATE_NEW,
      targetPositionId: null,
      newPositionGroupKey: 'new:AAPL:USD',
      resolvedStock: null,
    });
    h.itemCreateMany.mockResolvedValue({ count: 1 });
    h.autoApproveSyncRunItems.mockRejectedValue(new Error('DB hiccup'));
    h.runUpdate.mockImplementation(({ data }) =>
      Promise.resolve({
        id: 'run-1',
        userId: 'u1',
        connectionId: conn.id,
        trigger: BrokerSyncTrigger.MANUAL,
        fromDate: new Date('2026-12-01T00:00:00.000Z'),
        toDate: new Date('2026-12-16T00:00:00.000Z'),
        createdAt: new Date('2026-12-22T00:00:00.000Z'),
        ...data,
      }),
    );

    const dto = await h.service.executeSyncRun(
      'u1',
      'run-1',
      conn,
      'secret',
      '2026-12-01',
      '2026-12-16',
      new Date('2026-12-22T00:00:00.000Z'),
    );

    expect(dto.status).toBe(BrokerSyncRunStatus.COMPLETED);
    expect(dto.stagedCount).toBe(1);
    expect(dto.autoApprovedCount).toBe(0);
  });

  it('rejects omitted date range with INITIAL_SYNC_RANGE_REQUIRED when never synced', async () => {
    const h = makeService();
    (
      h.connectionService.getDecryptedConnectionForSync as jest.Mock
    ).mockResolvedValueOnce({
      connection: makeConnection({ lastSyncCursorDate: null }),
      token: 'super-secret-ibkr-token',
    });

    let caught: unknown;
    try {
      await h.service.triggerSync('u1', BrokerProvider.IBKR, {});
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toMatchObject({
      errorCode: BrokerSyncError.INITIAL_SYNC_RANGE_REQUIRED,
    });
    expect(h.runCreate).not.toHaveBeenCalled();
  });

  it('uses lastSyncCursorDate through latestDefaultSyncDay on incremental manual sync', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-23T14:31:00.000Z'));
    try {
      const h = makeService();
      (
        h.connectionService.getDecryptedConnectionForSync as jest.Mock
      ).mockResolvedValueOnce({
        connection: makeConnection({
          lastSyncCursorDate: new Date('2026-12-20T00:00:00.000Z'),
        }),
        token: 'super-secret-ibkr-token',
      });
      h.runCreate.mockImplementation(({ data }) =>
        Promise.resolve({
          id: 'run-inc',
          createdAt: new Date('2026-12-23T14:31:00.000Z'),
          finishedAt: null,
          stagedCount: null,
          autoApprovedCount: null,
          duplicateCount: null,
          unsupportedCount: null,
          unsupportedBreakdown: null,
          errorCode: null,
          errorDetail: null,
          ...data,
        }),
      );
      (h.ibkrClient.fetchActivityXmlForRange as jest.Mock).mockResolvedValue(
        [],
      );

      const dto = await h.service.triggerSync('u1', BrokerProvider.IBKR, {});
      expect(dto.fromDate).toBe('2026-12-20');
      expect(dto.toDate).toBe('2026-12-22');
      expect(dto.errorDetail).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('persists sanitized errorDetail on failed sync run and clears it on success', async () => {
    const h = makeService();
    const conn = makeConnection();
    (h.ibkrClient.fetchActivityXmlForRange as jest.Mock).mockRejectedValueOnce(
      new IbkrFlexApiError(
        IbkrFlexError.STATEMENT_NOT_AVAILABLE,
        'Statement is not\n  available.',
        '1003',
      ),
    );
    h.runUpdate.mockImplementation(({ data }) =>
      Promise.resolve({
        id: 'run-1',
        userId: 'u1',
        connectionId: conn.id,
        trigger: BrokerSyncTrigger.MANUAL,
        fromDate: new Date('2026-12-20T00:00:00.000Z'),
        toDate: new Date('2026-12-22T00:00:00.000Z'),
        stagedCount: null,
        autoApprovedCount: null,
        duplicateCount: null,
        unsupportedCount: null,
        unsupportedBreakdown: null,
        createdAt: new Date('2026-12-23T14:31:00.000Z'),
        ...data,
      }),
    );

    const failed = await h.service.executeSyncRun(
      'u1',
      'run-1',
      conn,
      'secret',
      '2026-12-20',
      '2026-12-22',
    );
    expect(failed.errorCode).toBe(IbkrFlexError.STATEMENT_NOT_AVAILABLE);
    expect(failed.errorDetail).toBe(
      'IBKR error 1003: Statement is not available.',
    );

    (h.ibkrClient.fetchActivityXmlForRange as jest.Mock).mockResolvedValueOnce(
      [],
    );
    const completed = await h.service.executeSyncRun(
      'u1',
      'run-1',
      conn,
      'secret',
      '2026-12-20',
      '2026-12-22',
    );
    expect(completed.status).toBe(BrokerSyncRunStatus.COMPLETED);
    expect(completed.errorDetail).toBeNull();
  });
});
