import { ConflictException } from '@nestjs/common';
import {
  BrokerConnection,
  BrokerConnectionStatus,
  BrokerProvider,
  BrokerSyncRunStatus,
  BrokerSyncTrigger,
  BrokerTargetMode,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BrokerSyncError, IbkrFlexError } from './broker-sync.constants';
import { BrokerCredentialCipher } from './crypto/broker-credential.cipher';
import { BrokerConnectionService } from './broker-connection.service';
import { BrokerApproveService } from './broker-approve.service';
import { BrokerItemResolverService } from './broker-item-resolver.service';
import { IbkrFlexApiError, IbkrFlexClient } from './ibkr/ibkr-flex.client';
import { IbkrSyncAdapter } from './ibkr/ibkr-sync.adapter';
import { FutuSyncAdapter } from './futu/futu-sync.adapter';
import { FutuOpenApiClient } from './futu/futu-openapi.client';
import {
  BrokerSyncService,
  computeIncrementalSyncWindow,
} from './broker-sync.service';
import { BrokerSyncSchedulerService } from './broker-sync-scheduler.service';

const makeConnection = (
  overrides: Partial<BrokerConnection> = {},
): BrokerConnection => ({
  id: 'conn-1',
  userId: 'u1',
  portfolioId: 'p1',
  provider: BrokerProvider.IBKR,
  encryptedToken: 'enc-1',
  tokenLast4: '1111',
  flexQueryId: '10001',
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

const SAMPLE_XML = (orderId: string) => `
<FlexQueryResponse>
  <FlexStatements>
    <FlexStatement accountId="U0000000" fromDate="20261217" toDate="20261222">
      <Trades>
        <Trade accountId="U0000000" assetCategory="STK" symbol="AAPL" currency="USD"
          buySell="BUY" quantity="1" tradePrice="190" ibCommission="-1" ibCommissionCurrency="USD"
          ibOrderID="${orderId}" dateTime="20261219;093000" levelOfDetail="EXECUTION" />
      </Trades>
    </FlexStatement>
  </FlexStatements>
</FlexQueryResponse>`;

const EMPTY_XML = `
<FlexQueryResponse>
  <FlexStatements>
    <FlexStatement accountId="U0000000" fromDate="20261217" toDate="20261222">
      <Trades />
      <CashTransactions />
    </FlexStatement>
  </FlexStatements>
</FlexQueryResponse>`;

function makeSchedulerHarness() {
  const connFindMany = jest.fn();
  const runUpdateMany = jest.fn().mockResolvedValue({ count: 0 });
  const prisma = {
    brokerConnection: { findMany: connFindMany },
    brokerSyncRun: { updateMany: runUpdateMany },
  } as unknown as PrismaService;

  const isConfigured = jest.fn().mockReturnValue(true);
  const cipher = { isConfigured } as unknown as BrokerCredentialCipher;

  const getDecryptedConnectionForSync = jest.fn();
  const connectionService = {
    getDecryptedConnectionForSync,
  } as unknown as BrokerConnectionService;

  const createRunningRun = jest.fn();
  const executeSyncRun = jest.fn();
  const syncService = {
    createRunningRun,
    executeSyncRun,
  } as unknown as BrokerSyncService;

  return {
    scheduler: new BrokerSyncSchedulerService(
      prisma,
      cipher,
      connectionService,
      syncService,
    ),
    connFindMany,
    runUpdateMany,
    isConfigured,
    getDecryptedConnectionForSync,
    createRunningRun,
    executeSyncRun,
  };
}

function makeSyncServiceHarness() {
  const runUpdate = jest.fn().mockImplementation(({ data }) =>
    Promise.resolve({
      id: 'run-1',
      userId: 'u1',
      connectionId: 'conn-1',
      trigger: BrokerSyncTrigger.SCHEDULED,
      fromDate: new Date('2026-12-17T00:00:00.000Z'),
      toDate: new Date('2026-12-22T00:00:00.000Z'),
      stagedCount: null,
      duplicateCount: null,
      unsupportedCount: null,
      unsupportedBreakdown: null,
      createdAt: new Date('2026-12-22T06:15:00.000Z'),
      ...data,
    }),
  );
  const connFindUnique = jest.fn().mockResolvedValue({
    encryptedToken: 'enc-1',
    flexQueryId: '10001',
    providerConfig: null,
    autoApproveEnabled: false,
    lastSyncStatus: BrokerConnectionStatus.OK,
  });
  const connUpdate = jest.fn();
  const itemFindMany = jest.fn().mockResolvedValue([]);
  const itemCreateMany = jest.fn().mockResolvedValue({ count: 1 });
  const userSettingsFindUnique = jest
    .fn()
    .mockResolvedValue({ preferredLanguage: 'en' });

  const tx = {
    brokerSyncRun: { update: runUpdate },
    brokerConnection: { findUnique: connFindUnique, update: connUpdate },
  };
  const prisma = {
    brokerSyncRun: { update: runUpdate },
    brokerConnection: { findUnique: connFindUnique, update: connUpdate },
    brokerPendingItem: {
      findMany: itemFindMany,
      createMany: itemCreateMany,
    },
    userSettings: { findUnique: userSettingsFindUnique },
    $transaction: jest.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (client: typeof tx) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  } as unknown as PrismaService;

  const fetchActivityXmlForRange = jest.fn();
  const ibkrClient = { fetchActivityXmlForRange } as unknown as IbkrFlexClient;
  const ibkrAdapter = new IbkrSyncAdapter(ibkrClient);
  const futuAdapter = new FutuSyncAdapter({} as FutuOpenApiClient);

  const itemResolver = {
    resolveAndValidateDraft: jest.fn(({ draft }: { draft: unknown }) =>
      Promise.resolve({
        draft,
        validationErrors: [],
        targetMode: BrokerTargetMode.CREATE_NEW,
        targetPositionId: null,
        newPositionGroupKey: 'new:AAPL:USD',
        resolvedStock: null,
        resolvedCrypto: null,
      }),
    ),
  } as unknown as BrokerItemResolverService;

  const createForUser = jest.fn().mockResolvedValue(undefined);
  const notifications = { createForUser } as unknown as NotificationsService;

  const approveService = {
    autoApproveSyncRunItems: jest
      .fn()
      .mockResolvedValue({ approvedCount: 0, createdPositionCount: 0 }),
  } as unknown as BrokerApproveService;

  return {
    service: new BrokerSyncService(
      prisma,
      {} as BrokerConnectionService,
      itemResolver,
      approveService,
      notifications,
      ibkrAdapter,
      futuAdapter,
    ),
    fetchActivityXmlForRange,
    connFindUnique,
    connUpdate,
    itemCreateMany,
    userSettingsFindUnique,
    createForUser,
  };
}

describe('computeIncrementalSyncWindow', () => {
  const now = new Date('2026-12-22T06:15:00.000Z'); // Tue 01:15 EST

  it('starts from exact lastSyncCursorDate, ends on settled NY weekday (IBKR) or today UTC (FUTU), and clamps future cursors', () => {
    expect(
      computeIncrementalSyncWindow(
        new Date('2026-12-20T00:00:00.000Z'),
        now,
        BrokerProvider.IBKR,
      ),
    ).toEqual({ fromDate: '2026-12-20', toDate: '2026-12-21' });

    expect(
      computeIncrementalSyncWindow(
        new Date('2026-12-20T00:00:00.000Z'),
        now,
        BrokerProvider.FUTU,
      ),
    ).toEqual({ fromDate: '2026-12-20', toDate: '2026-12-22' });

    expect(
      computeIncrementalSyncWindow(
        new Date('2026-12-30T00:00:00.000Z'),
        now,
        BrokerProvider.IBKR,
      ),
    ).toEqual({ fromDate: '2026-12-21', toDate: '2026-12-21' });
  });
});

describe('BrokerSyncSchedulerService', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('runs eligible connections sequentially with 3-day overlap and isolates errors', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-22T06:15:00.000Z'));
    const h = makeSchedulerHarness();
    h.connFindMany.mockResolvedValue([
      {
        id: 'c1',
        userId: 'u1',
        portfolioId: 'p1',
        provider: BrokerProvider.IBKR,
      },
      {
        id: 'c2',
        userId: 'u2',
        portfolioId: 'p2',
        provider: BrokerProvider.IBKR,
      },
      {
        id: 'c3',
        userId: 'u3',
        portfolioId: 'p3',
        provider: BrokerProvider.IBKR,
      },
      {
        id: 'c4',
        userId: 'u4',
        portfolioId: 'p4',
        provider: BrokerProvider.IBKR,
      },
      {
        id: 'c5',
        userId: 'u5',
        portfolioId: 'p5',
        provider: BrokerProvider.FUTU,
      },
      {
        id: 'c6',
        userId: 'u6',
        portfolioId: 'p6',
        provider: BrokerProvider.IBKR,
      },
    ]);

    const c1 = makeConnection({
      id: 'c1',
      userId: 'u1',
      portfolioId: 'p1',
      lastSyncCursorDate: new Date('2026-12-20T00:00:00.000Z'),
    });
    const c3 = makeConnection({
      id: 'c3',
      userId: 'u3',
      portfolioId: 'p3',
      lastSyncCursorDate: new Date('2026-12-21T00:00:00.000Z'),
    });
    const c4 = makeConnection({
      id: 'c4',
      userId: 'u4',
      portfolioId: 'p4',
      autoSyncEnabled: false,
    });
    const c5 = makeConnection({
      id: 'c5',
      userId: 'u5',
      portfolioId: 'p5',
      provider: BrokerProvider.FUTU,
      flexQueryId: null,
      lastSyncCursorDate: null,
    });
    const c6 = makeConnection({
      id: 'c6',
      userId: 'u6',
      portfolioId: 'p6',
      lastSyncStatus: BrokerConnectionStatus.ERROR,
    });

    h.getDecryptedConnectionForSync.mockImplementation((userId: string) => {
      if (userId === 'u1')
        return Promise.resolve({ connection: c1, token: 't1' });
      if (userId === 'u2') return Promise.reject(new Error('decrypt boom'));
      if (userId === 'u3')
        return Promise.resolve({ connection: c3, token: 't3' });
      if (userId === 'u4')
        return Promise.resolve({ connection: c4, token: 't4' });
      if (userId === 'u6')
        return Promise.resolve({ connection: c6, token: 't6' });
      return Promise.resolve({ connection: c5, token: 't5' });
    });

    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let signalFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      signalFirstStarted = resolve;
    });

    h.createRunningRun.mockImplementation(
      (
        _userId: string,
        connId: string,
        trigger: BrokerSyncTrigger,
        fromDate: string,
        toDate: string,
      ) => {
        if (connId === 'c3') {
          return Promise.reject(
            new ConflictException({
              errorCode: BrokerSyncError.SYNC_ALREADY_RUNNING,
            }),
          );
        }
        events.push(`create:${connId}:${trigger}:${fromDate}:${toDate}`);
        return Promise.resolve({ id: `run-${connId}` });
      },
    );
    h.executeSyncRun.mockImplementation(
      async (_userId: string, runId: string) => {
        events.push(`start:${runId}`);
        if (runId === 'run-c1') {
          signalFirstStarted();
          await firstGate;
        }
        events.push(`end:${runId}`);
      },
    );

    const runPromise = h.scheduler.runDailyAutoSync();
    await firstStarted;
    expect(events).toEqual([
      'create:c1:SCHEDULED:2026-12-20:2026-12-21',
      'start:run-c1',
    ]);

    releaseFirst();
    await runPromise;

    expect(events).toEqual([
      'create:c1:SCHEDULED:2026-12-20:2026-12-21',
      'start:run-c1',
      'end:run-c1',
    ]);
    expect(h.connFindMany).toHaveBeenCalledWith({
      where: {
        autoSyncEnabled: true,
        lastSyncStatus: BrokerConnectionStatus.OK,
        lastSyncCursorDate: { not: null },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, userId: true, portfolioId: true, provider: true },
    });
    expect(h.getDecryptedConnectionForSync).toHaveBeenCalledWith(
      'u5',
      BrokerProvider.FUTU,
      'p5',
    );
  });

  it('skips daily auto-sync when credential encryption is not configured', async () => {
    const h = makeSchedulerHarness();
    h.isConfigured.mockReturnValue(false);

    await h.scheduler.runDailyAutoSync();

    expect(h.connFindMany).not.toHaveBeenCalled();
  });

  it('flips orphaned RUNNING runs to FAILED SYNC_INTERRUPTED on bootstrap', async () => {
    const h = makeSchedulerHarness();
    h.runUpdateMany.mockResolvedValue({ count: 2 });

    await h.scheduler.onApplicationBootstrap();

    expect(h.runUpdateMany).toHaveBeenCalledWith({
      where: { status: BrokerSyncRunStatus.RUNNING },
      data: {
        status: BrokerSyncRunStatus.FAILED,
        errorCode: BrokerSyncError.SYNC_INTERRUPTED,
        errorDetail: null,
        finishedAt: expect.any(Date) as Date,
      },
    });
  });
});

describe('BrokerSyncService notifications', () => {
  it('sends localized new-items notifications in en and zh-TW, and skips when stagedCount is 0', async () => {
    const h = makeSyncServiceHarness();
    const conn = makeConnection();

    h.fetchActivityXmlForRange.mockResolvedValueOnce([SAMPLE_XML('1001')]);
    h.itemCreateMany.mockResolvedValueOnce({ count: 1 });
    await h.service.executeSyncRun(
      'u1',
      'run-1',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
      new Date('2026-12-22T06:15:00.000Z'),
    );
    expect(h.createForUser).toHaveBeenCalledWith('u1', {
      title: 'New broker sync items',
      body: '1 new item is ready for review from IBKR.',
      url: '/broker-sync',
    });

    h.createForUser.mockClear();
    h.userSettingsFindUnique.mockResolvedValueOnce({
      preferredLanguage: 'zh-TW',
    });
    h.fetchActivityXmlForRange.mockResolvedValueOnce([SAMPLE_XML('1002')]);
    h.itemCreateMany.mockResolvedValueOnce({ count: 3 });
    await h.service.executeSyncRun(
      'u1',
      'run-2',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
      new Date('2026-12-22T06:15:00.000Z'),
    );
    expect(h.createForUser).toHaveBeenCalledWith('u1', {
      title: '券商同步有新項目',
      body: '從 IBKR 同步了 3 筆新項目等待審核。',
      url: '/broker-sync',
    });

    h.createForUser.mockClear();
    h.fetchActivityXmlForRange.mockResolvedValueOnce([SAMPLE_XML('1004')]);
    h.itemCreateMany.mockResolvedValueOnce({ count: 3 });
    await h.service.executeSyncRun(
      'u1',
      'run-3',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
      new Date('2026-12-22T06:15:00.000Z'),
    );
    expect(h.createForUser).toHaveBeenCalledWith('u1', {
      title: 'New broker sync items',
      body: '3 new items are ready for review from IBKR.',
      url: '/broker-sync',
    });

    h.createForUser.mockClear();
    h.fetchActivityXmlForRange.mockResolvedValueOnce([EMPTY_XML]);
    await h.service.executeSyncRun(
      'u1',
      'run-4',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
      new Date('2026-12-22T06:15:00.000Z'),
    );
    expect(h.createForUser).not.toHaveBeenCalled();

    h.fetchActivityXmlForRange.mockResolvedValueOnce([SAMPLE_XML('1005')]);
    h.itemCreateMany.mockResolvedValueOnce({ count: 0 });
    await h.service.executeSyncRun(
      'u1',
      'run-5',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
      new Date('2026-12-22T06:15:00.000Z'),
    );
    expect(h.createForUser).not.toHaveBeenCalled();
  });

  it('keeps sync COMPLETED or FAILED even when notification persistence throws', async () => {
    const h = makeSyncServiceHarness();
    const conn = makeConnection();
    h.fetchActivityXmlForRange.mockResolvedValueOnce([SAMPLE_XML('1003')]);
    h.createForUser.mockRejectedValueOnce(new Error('db down'));

    const completed = await h.service.executeSyncRun(
      'u1',
      'run-1',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
      new Date('2026-12-22T06:15:00.000Z'),
    );
    expect(completed.status).toBe(BrokerSyncRunStatus.COMPLETED);

    h.fetchActivityXmlForRange.mockRejectedValueOnce(
      new IbkrFlexApiError(IbkrFlexError.TOKEN_EXPIRED, 'Expired', '1012'),
    );
    h.createForUser.mockRejectedValueOnce(new Error('db down'));
    const failed = await h.service.executeSyncRun(
      'u1',
      'run-2',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
    );
    expect(failed.status).toBe(BrokerSyncRunStatus.FAILED);
    expect(failed.errorCode).toBe(IbkrFlexError.TOKEN_EXPIRED);
  });

  it('pauses auto-sync and notifies once on TOKEN_EXPIRED, and skips when credentials changed or error is non-expiry', async () => {
    const h = makeSyncServiceHarness();
    const conn = makeConnection();
    h.userSettingsFindUnique.mockResolvedValueOnce({
      preferredLanguage: 'zh-TW',
    });
    h.fetchActivityXmlForRange.mockRejectedValueOnce(
      new IbkrFlexApiError(IbkrFlexError.TOKEN_EXPIRED, 'Expired', '1012'),
    );

    await h.service.executeSyncRun(
      'u1',
      'run-1',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
    );
    expect(h.connUpdate).toHaveBeenCalledWith({
      where: { id: conn.id },
      data: {
        lastSyncStatus: BrokerConnectionStatus.TOKEN_EXPIRED,
        lastSyncErrorCode: IbkrFlexError.TOKEN_EXPIRED,
        autoSyncEnabled: false,
      },
    });
    expect(h.createForUser).toHaveBeenCalledWith('u1', {
      title: 'IBKR 憑證已過期或失效',
      body: '您的IBKR Flex 權杖已過期或驗證失敗，自動同步已暫停。請更新憑證以恢復同步。',
      url: '/broker-sync',
    });

    h.createForUser.mockClear();
    h.fetchActivityXmlForRange.mockRejectedValueOnce(
      new IbkrFlexApiError(IbkrFlexError.TOKEN_EXPIRED, 'Expired', '1012'),
    );
    await h.service.executeSyncRun(
      'u1',
      'run-en',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
    );
    expect(h.createForUser).toHaveBeenCalledWith('u1', {
      title: 'IBKR credentials expired',
      body: 'Your IBKR Flex token has expired or failed verification and auto-sync is paused. Update your credentials to resume syncing.',
      url: '/broker-sync',
    });

    h.connUpdate.mockClear();
    h.createForUser.mockClear();
    h.connFindUnique.mockResolvedValueOnce({
      encryptedToken: 'enc-1',
      flexQueryId: '10001',
      providerConfig: null,
      lastSyncStatus: BrokerConnectionStatus.TOKEN_EXPIRED,
    });
    h.fetchActivityXmlForRange.mockRejectedValueOnce(
      new IbkrFlexApiError(IbkrFlexError.TOKEN_EXPIRED, 'Expired', '1012'),
    );
    await h.service.executeSyncRun(
      'u1',
      'run-dup',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
    );
    expect(h.createForUser).not.toHaveBeenCalled();

    h.connUpdate.mockClear();
    h.connFindUnique.mockResolvedValueOnce({
      encryptedToken: 'enc-rotated',
      flexQueryId: '10001',
      lastSyncStatus: BrokerConnectionStatus.OK,
    });
    h.fetchActivityXmlForRange.mockRejectedValueOnce(
      new IbkrFlexApiError(IbkrFlexError.TOKEN_EXPIRED, 'Expired', '1012'),
    );
    await h.service.executeSyncRun(
      'u1',
      'run-2',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
    );
    expect(h.connUpdate).not.toHaveBeenCalled();
    expect(h.createForUser).not.toHaveBeenCalled();

    h.connFindUnique.mockResolvedValueOnce({
      encryptedToken: 'enc-1',
      flexQueryId: '99999',
      lastSyncStatus: BrokerConnectionStatus.OK,
    });
    h.fetchActivityXmlForRange.mockRejectedValueOnce(
      new IbkrFlexApiError(IbkrFlexError.TOKEN_EXPIRED, 'Expired', '1012'),
    );
    await h.service.executeSyncRun(
      'u1',
      'run-qid',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
    );
    expect(h.connUpdate).not.toHaveBeenCalled();
    expect(h.createForUser).not.toHaveBeenCalled();

    h.connFindUnique.mockResolvedValueOnce(null);
    h.fetchActivityXmlForRange.mockRejectedValueOnce(
      new IbkrFlexApiError(IbkrFlexError.TOKEN_EXPIRED, 'Expired', '1012'),
    );
    await h.service.executeSyncRun(
      'u1',
      'run-3',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
    );
    expect(h.connUpdate).not.toHaveBeenCalled();
    expect(h.createForUser).not.toHaveBeenCalled();

    h.fetchActivityXmlForRange.mockRejectedValueOnce(
      new IbkrFlexApiError(
        IbkrFlexError.STATEMENT_NOT_AVAILABLE,
        'Statement is not available.',
        '1003',
      ),
    );
    const failed = await h.service.executeSyncRun(
      'u1',
      'run-4',
      conn,
      'secret',
      '2026-12-17',
      '2026-12-22',
    );
    expect(failed.errorCode).toBe(IbkrFlexError.STATEMENT_NOT_AVAILABLE);
    expect(failed.errorDetail).toBe(
      'IBKR error 1003: Statement is not available.',
    );
    expect(h.connUpdate).toHaveBeenCalledWith({
      where: { id: conn.id },
      data: {
        lastSyncStatus: BrokerConnectionStatus.ERROR,
        lastSyncErrorCode: IbkrFlexError.STATEMENT_NOT_AVAILABLE,
      },
    });
    expect(h.createForUser).not.toHaveBeenCalled();
  });
});
