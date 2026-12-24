import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  AssetType,
  BrokerConnectionStatus,
  BrokerPendingItemStatus,
  BrokerPendingRecordKind,
  BrokerProvider,
  BrokerSyncRunStatus,
  BrokerSyncTrigger,
  BrokerTargetMode,
} from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { Decimal } from '../../src/common/decimal';
import type { PortfolioService } from '../../src/portfolio/portfolio.service';
import type { StockIdentityResolver } from '../../src/market-data/stock-identity.resolver';
import type { CryptoLivePriceRouter } from '../../src/market-data/crypto-live-price.router';
import type { StockAssetService } from '../../src/market-data/stock-asset.service';
import type { StockRefreshService } from '../../src/market-data/stock-refresh.service';
import type { CryptoRefreshService } from '../../src/market-data/crypto-refresh.service';
import type { BackfillService } from '../../src/historical-data/backfill.service';
import type { NotificationsService } from '../../src/notifications/notifications.service';
import { BrokerCredentialCipher } from '../../src/broker-sync/crypto/broker-credential.cipher';
import { BrokerConnectionService } from '../../src/broker-sync/broker-connection.service';
import {
  IbkrFlexApiError,
  type IbkrFlexClient,
} from '../../src/broker-sync/ibkr/ibkr-flex.client';
import { IbkrSyncAdapter } from '../../src/broker-sync/ibkr/ibkr-sync.adapter';
import { generateFutuEd25519KeyPair } from '../../src/broker-sync/futu/futu-auth.signer';
import type { FutuOpenApiClient } from '../../src/broker-sync/futu/futu-openapi.client';
import { FutuSyncAdapter } from '../../src/broker-sync/futu/futu-sync.adapter';
import { BrokerItemResolverService } from '../../src/broker-sync/broker-item-resolver.service';
import { BrokerSyncService } from '../../src/broker-sync/broker-sync.service';
import { BrokerApproveService } from '../../src/broker-sync/broker-approve.service';
import {
  BrokerSyncError,
  BrokerValidationError,
  IbkrFlexError,
} from '../../src/broker-sync/broker-sync.constants';
import { createIntegrationPrisma, seedTestAccount } from './harness';

describe('Broker sync & approve (real database)', () => {
  const prisma = createIntegrationPrisma();

  const stockIdentityStub = {
    resolveStockIdentity: jest.fn((symbol: string, currency: string) =>
      Promise.resolve({
        kind: 'match' as const,
        canonicalSymbol: symbol.toUpperCase(),
        exchangeId: exchangeId,
        exchangeName: 'US Exchanges (NYSE / NASDAQ / AMEX)',
        currency,
      }),
    ),
  } as unknown as StockIdentityResolver;

  let exchangeId: string;
  const noopStockAsset = {
    registerFromPosition: jest.fn().mockResolvedValue(undefined),
  } as unknown as StockAssetService;
  const noopStockRefresh = {
    primeCacheIfMissing: jest.fn().mockResolvedValue(undefined),
  } as unknown as StockRefreshService;
  const noopCryptoRefresh = {
    primeCacheForAsset: jest.fn().mockResolvedValue(undefined),
  } as unknown as CryptoRefreshService;
  const cryptoLivePriceStub = {
    isLivePriceable: jest.fn().mockResolvedValue(true),
  } as unknown as CryptoLivePriceRouter;
  const noopBackfill = {
    primeKey: jest.fn().mockResolvedValue(undefined),
  } as unknown as BackfillService;
  const ibkrClientStub = {
    fetchActivityXmlForRange: jest.fn(),
  } as unknown as IbkrFlexClient;
  const futuClientStub = {
    getAuthorizedAccounts: jest.fn(),
    getCryptoFillHistory: jest.fn(),
    getHistoricalOrders: jest.fn(),
    getHistoricalFills: jest.fn(),
    getTodayFills: jest.fn(),
    getOrderDetails: jest.fn(),
    getOrderFees: jest.fn(),
    getCashLogs: jest.fn(),
  } as unknown as FutuOpenApiClient;

  const resolver = new BrokerItemResolverService(
    prisma,
    stockIdentityStub,
    cryptoLivePriceStub,
  );
  const approveService = new BrokerApproveService(
    prisma,
    resolver,
    noopStockAsset,
    noopStockRefresh,
    noopCryptoRefresh,
    noopBackfill,
  );
  const noopNotifications = {
    createForUser: jest.fn().mockResolvedValue(undefined),
  } as unknown as NotificationsService;
  const syncService = new BrokerSyncService(
    prisma,
    {} as BrokerConnectionService,
    resolver,
    approveService,
    noopNotifications,
    new IbkrSyncAdapter(ibkrClientStub),
    new FutuSyncAdapter(futuClientStub),
  );

  const createdUserIds: string[] = [];

  beforeAll(async () => {
    const ex = await prisma.exchange.upsert({
      where: { exchangeCode: 'US' },
      update: {},
      create: {
        exchangeCode: 'US',
        name: 'US Exchanges (NYSE / NASDAQ / AMEX)',
        currency: 'USD',
      },
    });
    exchangeId = ex.id;
  });

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      const ids = createdUserIds.splice(0);
      await prisma.userSettings.deleteMany({
        where: { userId: { in: ids } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: ids } },
      });
    }
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function seedConnection() {
    const account = await seedTestAccount(prisma, { baseCurrency: 'USD' });
    createdUserIds.push(account.userId);
    const connection = await prisma.brokerConnection.create({
      data: {
        userId: account.userId,
        portfolioId: account.portfolioId,
        provider: BrokerProvider.IBKR,
        encryptedToken: 'v1:test:cipher',
        tokenLast4: '0000',
        flexQueryId: '12345',
        reportTimezone: 'America/New_York',
        autoSyncEnabled: true,
        lastSyncStatus: BrokerConnectionStatus.OK,
      },
    });
    return { account, connection };
  }

  it('enforces one RUNNING sync run per connection via partial unique index and allows retry after completion', async () => {
    const { account, connection } = await seedConnection();

    const first = await syncService.createRunningRun(
      account.userId,
      connection.id,
      BrokerSyncTrigger.MANUAL,
      '2026-12-01',
      '2026-12-20',
    );
    expect(first.status).toBe(BrokerSyncRunStatus.RUNNING);
    expect(first.stagedCount).toBeNull();

    let caught: unknown;
    try {
      await syncService.createRunningRun(
        account.userId,
        connection.id,
        BrokerSyncTrigger.MANUAL,
        '2026-12-01',
        '2026-12-20',
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConflictException);
    expect((caught as ConflictException).getResponse()).toMatchObject({
      errorCode: BrokerSyncError.SYNC_ALREADY_RUNNING,
    });

    await prisma.brokerSyncRun.update({
      where: { id: first.id },
      data: { status: BrokerSyncRunStatus.COMPLETED, finishedAt: new Date() },
    });

    const second = await syncService.createRunningRun(
      account.userId,
      connection.id,
      BrokerSyncTrigger.MANUAL,
      '2026-12-18',
      '2026-12-21',
    );
    expect(second.status).toBe(BrokerSyncRunStatus.RUNNING);
  });

  it('deduplicates against PENDING, APPROVED, and DISMISSED rows across sync runs', async () => {
    const { account, connection } = await seedConnection();
    const run = await syncService.createRunningRun(
      account.userId,
      connection.id,
      BrokerSyncTrigger.MANUAL,
      '2026-12-01',
      '2026-12-20',
    );

    const xml = `
<FlexQueryResponse>
  <FlexStatements>
    <FlexStatement accountId="U0000000" fromDate="20261201" toDate="20261220">
      <CashTransactions>
        <CashTransaction accountId="U0000000" currency="USD" amount="100"
          type="Deposits/Withdrawals" dateTime="20261210" transactionID="T_PEND" levelOfDetail="DETAIL" />
        <CashTransaction accountId="U0000000" currency="USD" amount="200"
          type="Deposits/Withdrawals" dateTime="20261211" transactionID="T_APPR" levelOfDetail="DETAIL" />
        <CashTransaction accountId="U0000000" currency="USD" amount="300"
          type="Deposits/Withdrawals" dateTime="20261212" transactionID="T_DISM" levelOfDetail="DETAIL" />
      </CashTransactions>
    </FlexStatement>
  </FlexStatements>
</FlexQueryResponse>`;

    (ibkrClientStub.fetchActivityXmlForRange as jest.Mock).mockResolvedValue([
      xml,
    ]);
    const first = await syncService.executeSyncRun(
      account.userId,
      run.id,
      connection,
      'tok',
      '2026-12-01',
      '2026-12-20',
      new Date('2026-12-22T00:00:00.000Z'),
    );
    expect(first.stagedCount).toBe(3);
    expect(first.duplicateCount).toBe(0);

    await prisma.brokerPendingItem.update({
      where: {
        connectionId_externalId: {
          connectionId: connection.id,
          externalId: 'ibkr:cash:T_APPR',
        },
      },
      data: {
        status: BrokerPendingItemStatus.APPROVED,
        resolvedAt: new Date(),
      },
    });
    await prisma.brokerPendingItem.update({
      where: {
        connectionId_externalId: {
          connectionId: connection.id,
          externalId: 'ibkr:cash:T_DISM',
        },
      },
      data: {
        status: BrokerPendingItemStatus.DISMISSED,
        resolvedAt: new Date(),
      },
    });

    const run2 = await syncService.createRunningRun(
      account.userId,
      connection.id,
      BrokerSyncTrigger.MANUAL,
      '2026-12-01',
      '2026-12-20',
    );
    const second = await syncService.executeSyncRun(
      account.userId,
      run2.id,
      connection,
      'tok',
      '2026-12-01',
      '2026-12-20',
      new Date('2026-12-22T00:00:00.000Z'),
    );
    expect(second.stagedCount).toBe(0);
    expect(second.duplicateCount).toBe(3);
  });

  it('groups shared CREATE_NEW trades into one position, updates balances/denormalized fields, and evicts NAV snapshots', async () => {
    const { account, connection } = await seedConnection();
    const run = await syncService.createRunningRun(
      account.userId,
      connection.id,
      BrokerSyncTrigger.MANUAL,
      '2026-12-01',
      '2026-12-20',
    );

    await prisma.navSnapshot.createMany({
      data: [
        {
          portfolioId: account.portfolioId,
          baseCurrency: 'USD',
          date: new Date('2026-12-09T00:00:00.000Z'),
          nav: new Decimal(1000),
          pnl: new Decimal(0),
        },
        {
          portfolioId: account.portfolioId,
          baseCurrency: 'USD',
          date: new Date('2026-12-10T00:00:00.000Z'),
          nav: new Decimal(1000),
          pnl: new Decimal(0),
        },
      ],
    });

    const deposit = await prisma.brokerPendingItem.create({
      data: {
        userId: account.userId,
        portfolioId: account.portfolioId,
        connectionId: connection.id,
        syncRunId: run.id,
        externalId: 'ibkr:cash:dep1',
        recordKind: BrokerPendingRecordKind.CASHFLOW,
        rawPayload: {},
        draftPayload: {
          recordKind: 'CASHFLOW',
          date: '2026-12-10T12:00:00.000Z',
          type: 'DEPOSIT',
          amount: '5000',
          currency: 'USD',
          symbol: null,
          description: null,
          remarks: null,
        },
        validationErrors: [],
      },
    });
    const buy1 = await prisma.brokerPendingItem.create({
      data: {
        userId: account.userId,
        portfolioId: account.portfolioId,
        connectionId: connection.id,
        syncRunId: run.id,
        externalId: 'ibkr:order:1',
        recordKind: BrokerPendingRecordKind.TRADE,
        rawPayload: {},
        draftPayload: {
          recordKind: 'TRADE',
          date: '2026-12-11T14:30:00.000Z',
          symbol: 'AAPL',
          listingExchange: 'NASDAQ',
          isin: null,
          conid: null,
          description: null,
          side: 'BUY',
          quantity: '10',
          price: '100',
          fees: '1',
          currency: 'USD',
          remarks: null,
        },
        targetMode: BrokerTargetMode.CREATE_NEW,
        newPositionGroupKey: 'new:AAPL:USD',
        validationErrors: [],
      },
    });
    const buy2 = await prisma.brokerPendingItem.create({
      data: {
        userId: account.userId,
        portfolioId: account.portfolioId,
        connectionId: connection.id,
        syncRunId: run.id,
        externalId: 'ibkr:order:2',
        recordKind: BrokerPendingRecordKind.TRADE,
        rawPayload: {},
        draftPayload: {
          recordKind: 'TRADE',
          date: '2026-12-12T14:30:00.000Z',
          symbol: 'AAPL',
          listingExchange: 'NASDAQ',
          isin: null,
          conid: null,
          description: null,
          side: 'BUY',
          quantity: '10',
          price: '120',
          fees: '1',
          currency: 'USD',
          remarks: null,
        },
        targetMode: BrokerTargetMode.CREATE_NEW,
        newPositionGroupKey: 'new:AAPL:USD',
        validationErrors: [],
      },
    });
    const fx = await prisma.brokerPendingItem.create({
      data: {
        userId: account.userId,
        portfolioId: account.portfolioId,
        connectionId: connection.id,
        syncRunId: run.id,
        externalId: 'ibkr:fx:1',
        recordKind: BrokerPendingRecordKind.FX_CONVERSION,
        rawPayload: {},
        draftPayload: {
          recordKind: 'FX_CONVERSION',
          date: '2026-12-13T14:30:00.000Z',
          fromCurrency: 'USD',
          fromAmount: '100',
          toCurrency: 'HKD',
          toAmount: '780',
          transactionCost: '2',
          transactionCostCurrency: 'USD',
          remarks: null,
        },
        validationErrors: [],
      },
    });

    const res = await approveService.approvePendingItems(account.userId, [
      deposit.id,
      buy1.id,
      buy2.id,
      fx.id,
    ]);
    expect(res).toEqual({ approvedCount: 4, createdPositionCount: 1 });

    const positions = await prisma.position.findMany({
      where: { portfolioId: account.portfolioId, deletedAt: null },
    });
    expect(positions).toHaveLength(1);
    expect(positions[0].currentQuantity.toFixed()).toBe('20');
    expect(positions[0].averageEntryPrice.toFixed()).toBe('110.1');

    const usdBalance = await prisma.balance.findUniqueOrThrow({
      where: {
        portfolioId_currency: {
          portfolioId: account.portfolioId,
          currency: 'USD',
        },
      },
    });
    const hkdBalance = await prisma.balance.findUniqueOrThrow({
      where: {
        portfolioId_currency: {
          portfolioId: account.portfolioId,
          currency: 'HKD',
        },
      },
    });
    // 5000 - 1001 - 1201 - 102 = 2696 USD
    expect(usdBalance.amount.toFixed()).toBe('2696');
    expect(hkdBalance.amount.toFixed()).toBe('780');

    const snapshots = await prisma.navSnapshot.findMany({
      where: { portfolioId: account.portfolioId },
      orderBy: { date: 'asc' },
    });
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].date.toISOString().slice(0, 10)).toBe('2026-12-09');
  });

  it('serializes concurrent approvePendingItems calls and enforces cross-tenant 404', async () => {
    const { account, connection } = await seedConnection();
    const otherAccount = await seedTestAccount(prisma, { baseCurrency: 'USD' });
    createdUserIds.push(otherAccount.userId);

    const run = await syncService.createRunningRun(
      account.userId,
      connection.id,
      BrokerSyncTrigger.MANUAL,
      '2026-12-01',
      '2026-12-20',
    );
    const item = await prisma.brokerPendingItem.create({
      data: {
        userId: account.userId,
        portfolioId: account.portfolioId,
        connectionId: connection.id,
        syncRunId: run.id,
        externalId: 'ibkr:cash:race',
        recordKind: BrokerPendingRecordKind.CASHFLOW,
        rawPayload: {},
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
        validationErrors: [],
      },
    });

    await expect(
      approveService.approvePendingItems(otherAccount.userId, [item.id]),
    ).rejects.toBeInstanceOf(NotFoundException);

    const results = await Promise.allSettled([
      approveService.approvePendingItems(account.userId, [item.id]),
      approveService.approvePendingItems(account.userId, [item.id]),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);

    const usdBalance = await prisma.balance.findUniqueOrThrow({
      where: {
        portfolioId_currency: {
          portfolioId: account.portfolioId,
          currency: 'USD',
        },
      },
    });
    expect(usdBalance.amount.toFixed()).toBe('100');
  });

  it('filters listPendingItems by hasErrors, unblocks a dividend after its position exists, and rolls back failed batches', async () => {
    const { account, connection } = await seedConnection();
    const run = await syncService.createRunningRun(
      account.userId,
      connection.id,
      BrokerSyncTrigger.MANUAL,
      '2026-12-01',
      '2026-12-20',
    );

    const deposit = await prisma.brokerPendingItem.create({
      data: {
        userId: account.userId,
        portfolioId: account.portfolioId,
        connectionId: connection.id,
        syncRunId: run.id,
        externalId: 'ibkr:cash:ok',
        recordKind: BrokerPendingRecordKind.CASHFLOW,
        rawPayload: {},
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
        validationErrors: [],
      },
    });
    const dividend = await prisma.brokerPendingItem.create({
      data: {
        userId: account.userId,
        portfolioId: account.portfolioId,
        connectionId: connection.id,
        syncRunId: run.id,
        externalId: 'ibkr:cash:div-stale',
        recordKind: BrokerPendingRecordKind.DIVIDEND,
        rawPayload: {},
        draftPayload: {
          recordKind: 'DIVIDEND',
          date: '2026-12-12T12:00:00.000Z',
          symbol: 'AAPL',
          description: 'Dividend',
          amount: '10',
          currency: 'USD',
          remarks: null,
        },
        targetMode: null,
        targetPositionId: null,
        validationErrors: ['TARGET_POSITION_REQUIRED'],
      },
    });

    const errored = await syncService.listPendingItems(account.userId, {
      hasErrors: true,
      page: 1,
      pageSize: 50,
    });
    expect(errored.data.map((i) => i.id)).toEqual([dividend.id]);

    const clean = await syncService.listPendingItems(account.userId, {
      hasErrors: false,
      page: 1,
      pageSize: 50,
    });
    expect(clean.data.map((i) => i.id)).toEqual([deposit.id]);

    const pos = await prisma.position.create({
      data: {
        portfolioId: account.portfolioId,
        ticker: 'AAPL',
        canonicalSymbol: 'AAPL',
        exchangeId,
        assetType: 'STOCK',
        exchange: 'US Exchanges (NYSE / NASDAQ / AMEX)',
        currency: 'USD',
        entryDate: new Date('2026-12-01T14:30:00.000Z'),
        currentQuantity: new Decimal(1),
        tags: [],
      },
    });

    const approvedDiv = await approveService.approvePendingItems(
      account.userId,
      [dividend.id],
    );
    expect(approvedDiv).toEqual({ approvedCount: 1, createdPositionCount: 0 });

    await prisma.position.update({
      where: { id: pos.id },
      data: { deletedAt: new Date() },
    });

    const secondDiv = await prisma.brokerPendingItem.create({
      data: {
        userId: account.userId,
        portfolioId: account.portfolioId,
        connectionId: connection.id,
        syncRunId: run.id,
        externalId: 'ibkr:cash:div-gone',
        recordKind: BrokerPendingRecordKind.DIVIDEND,
        rawPayload: {},
        draftPayload: {
          recordKind: 'DIVIDEND',
          date: '2026-12-13T12:00:00.000Z',
          symbol: 'AAPL',
          description: 'Dividend 2',
          amount: '5',
          currency: 'USD',
          remarks: null,
        },
        targetMode: BrokerTargetMode.EXISTING_POSITION,
        targetPositionId: pos.id,
        validationErrors: [],
      },
    });

    await expect(
      approveService.approvePendingItems(account.userId, [
        deposit.id,
        secondDiv.id,
      ]),
    ).rejects.toThrow();

    const depositAfter = await prisma.brokerPendingItem.findUniqueOrThrow({
      where: { id: deposit.id },
    });
    expect(depositAfter.status).toBe(BrokerPendingItemStatus.PENDING);
    const usdBalance = await prisma.balance.findUniqueOrThrow({
      where: {
        portfolioId_currency: {
          portfolioId: account.portfolioId,
          currency: 'USD',
        },
      },
    });
    expect(usdBalance.amount.toFixed()).toBe('10');
  });

  it('supports Futu connection CRUD, crypto trade approval, and CURRENCY_UNCONFIRMED confirmation flow', async () => {
    const account = await seedTestAccount(prisma, { baseCurrency: 'HKD' });
    createdUserIds.push(account.userId);
    const portfolioStub = {
      getDefaultPortfolioId: jest.fn().mockResolvedValue(account.portfolioId),
    } as unknown as PortfolioService;
    const configStub = {
      get: jest.fn((key: string) =>
        key === 'BROKER_CREDENTIAL_ENCRYPTION_KEY' ? 'a'.repeat(64) : undefined,
      ),
    } as unknown as ConfigService;
    const cipher = new BrokerCredentialCipher(configStub);
    const connectionService = new BrokerConnectionService(
      prisma,
      portfolioStub,
      cipher,
      ibkrClientStub,
      futuClientStub,
    );

    const keypair = generateFutuEd25519KeyPair();
    const createdConn = await connectionService.upsertFutuConnection(
      account.userId,
      {
        appKey: 'futu-int-key-1234',
        privateKeyPem: keypair.privateKeyPem,
        selectedAccountIds: ['281756455988247916'],
        defaultCashLogCurrency: 'HKD',
      },
    );
    expect(createdConn.provider).toBe(BrokerProvider.FUTU);
    expect(createdConn.flexQueryId).toBeNull();
    expect(createdConn.providerConfig?.publicKeyPem).toContain(
      'BEGIN PUBLIC KEY',
    );

    const { connection: futuConn, token: decrypted } =
      await connectionService.getDecryptedConnectionForSync(
        account.userId,
        BrokerProvider.FUTU,
      );
    expect(JSON.parse(decrypted)).toMatchObject({
      appKey: 'futu-int-key-1234',
    });

    const cryptoAsset = await prisma.cryptoAsset.upsert({
      where: { symbol: 'BTC' },
      update: {},
      create: { symbol: 'BTC', name: 'Bitcoin' },
    });

    const run = await syncService.createRunningRun(
      account.userId,
      futuConn.id,
      BrokerSyncTrigger.MANUAL,
      '2026-12-01',
      '2026-12-20',
    );
    const cryptoItem = await prisma.brokerPendingItem.create({
      data: {
        userId: account.userId,
        portfolioId: account.portfolioId,
        connectionId: futuConn.id,
        syncRunId: run.id,
        externalId: 'futu:crypto-order:acc:btc-1',
        recordKind: BrokerPendingRecordKind.TRADE,
        rawPayload: {},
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
        targetMode: BrokerTargetMode.CREATE_NEW,
        newPositionGroupKey: 'new:CRYPTO:BTC:USD',
        validationErrors: [],
      },
    });
    const cashLogItem = await prisma.brokerPendingItem.create({
      data: {
        userId: account.userId,
        portfolioId: account.portfolioId,
        connectionId: futuConn.id,
        syncRunId: run.id,
        externalId: 'futu:cashlog:acc:dep-1',
        recordKind: BrokerPendingRecordKind.CASHFLOW,
        rawPayload: {},
        draftPayload: {
          recordKind: 'CASHFLOW',
          date: '2026-12-10T12:00:00.000Z',
          type: 'DEPOSIT',
          amount: '50000',
          currency: 'HKD',
          symbol: null,
          description: 'Deposit',
          remarks: null,
        },
        validationErrors: [BrokerValidationError.CURRENCY_UNCONFIRMED],
      },
    });

    const listedFutu = await syncService.listPendingItems(account.userId, {
      provider: BrokerProvider.FUTU,
      page: 1,
      pageSize: 50,
    });
    expect(listedFutu.data).toHaveLength(2);
    expect(
      listedFutu.data.every((i) => i.provider === BrokerProvider.FUTU),
    ).toBe(true);

    const editedWithoutCurrency = await syncService.updatePendingItem(
      account.userId,
      cashLogItem.id,
      { draft: { amount: '55000' } },
    );
    expect(editedWithoutCurrency.validationErrors).toContain(
      BrokerValidationError.CURRENCY_UNCONFIRMED,
    );

    const confirmedCurrency = await syncService.updatePendingItem(
      account.userId,
      cashLogItem.id,
      { draft: { currency: 'HKD' } },
    );
    expect(confirmedCurrency.validationErrors).toEqual([]);

    const approved = await approveService.approvePendingItems(account.userId, [
      cryptoItem.id,
      cashLogItem.id,
    ]);
    expect(approved).toEqual({ approvedCount: 2, createdPositionCount: 1 });

    const cryptoPos = await prisma.position.findFirstOrThrow({
      where: {
        portfolioId: account.portfolioId,
        assetType: AssetType.CRYPTO,
        deletedAt: null,
      },
    });
    expect(cryptoPos.cryptoAssetId).toBe(cryptoAsset.id);
    expect(cryptoPos.currentQuantity.toFixed()).toBe('0.5');

    await connectionService.deleteFutuConnection(account.userId);
    const afterDelete = await connectionService.getFutuConnectionStatus(
      account.userId,
    );
    expect(afterDelete.connected).toBe(false);
  });

  it('auto-approves valid items on sync when autoApproveEnabled is true while leaving invalid items pending', async () => {
    const account = await seedTestAccount(prisma, { baseCurrency: 'USD' });
    createdUserIds.push(account.userId);
    const connection = await prisma.brokerConnection.create({
      data: {
        userId: account.userId,
        portfolioId: account.portfolioId,
        provider: BrokerProvider.IBKR,
        encryptedToken: 'v1:test:cipher',
        tokenLast4: '0000',
        flexQueryId: '12345',
        reportTimezone: 'America/New_York',
        autoSyncEnabled: true,
        autoApproveEnabled: true,
        lastSyncStatus: BrokerConnectionStatus.OK,
      },
    });

    (ibkrClientStub.fetchActivityXmlForRange as jest.Mock).mockResolvedValue([
      `
<FlexQueryResponse>
  <FlexStatements>
    <FlexStatement accountId="U0000000" fromDate="20261201" toDate="20261220">
      <Trades>
        <Trade accountId="U0000000" assetCategory="STK" symbol="AAPL" listingExchange="NASDAQ"
          currency="USD" buySell="BUY" quantity="2" tradePrice="190" ibCommission="-1"
          ibCommissionCurrency="USD" ibOrderID="AUTO1" dateTime="20261215;093000"
          levelOfDetail="EXECUTION" />
      </Trades>
      <CashTransactions>
        <CashTransaction accountId="U0000000" currency="USD" amount="15"
          type="Dividends" symbol="AAPL" dateTime="20261216" transactionID="AUTODIV1"
          levelOfDetail="DETAIL" />
        <CashTransaction accountId="U0000000" currency="USD" amount="25"
          type="Dividends" symbol="ZZZBAD" dateTime="20261216" transactionID="AUTOBAD1"
          levelOfDetail="DETAIL" />
      </CashTransactions>
    </FlexStatement>
  </FlexStatements>
</FlexQueryResponse>`,
    ]);

    const run = await syncService.createRunningRun(
      account.userId,
      connection.id,
      BrokerSyncTrigger.MANUAL,
      '2026-12-01',
      '2026-12-20',
    );
    const finished = await syncService.executeSyncRun(
      account.userId,
      run.id,
      connection,
      'secret',
      '2026-12-01',
      '2026-12-20',
      new Date('2026-12-22T00:00:00.000Z'),
    );

    expect(finished.status).toBe(BrokerSyncRunStatus.COMPLETED);
    expect(finished.autoApprovedCount).toBe(2);
    expect(finished.stagedCount).toBe(1);

    const pos = await prisma.position.findFirstOrThrow({
      where: { portfolioId: account.portfolioId, deletedAt: null },
    });
    expect(pos.ticker).toBe('AAPL');
    expect(pos.currentQuantity.toFixed()).toBe('2');

    const txns = await prisma.transaction.findMany({
      where: { portfolioId: account.portfolioId, deletedAt: null },
      orderBy: { date: 'asc' },
    });
    expect(txns).toHaveLength(2);
    expect(txns.map((t) => t.type)).toEqual(['BUY', 'DIVIDEND']);

    const remainingPending = await prisma.brokerPendingItem.findMany({
      where: {
        userId: account.userId,
        syncRunId: run.id,
        status: BrokerPendingItemStatus.PENDING,
      },
    });
    expect(remainingPending).toHaveLength(1);
    expect(remainingPending[0].externalId).toContain('AUTOBAD1');
  });

  it('persists errorDetail on a failed sync run and returns it via listSyncRuns', async () => {
    const { account, connection } = await seedConnection();
    const run = await syncService.createRunningRun(
      account.userId,
      connection.id,
      BrokerSyncTrigger.BULK_PERIOD,
      '2026-11-23',
      '2026-12-23',
    );

    (
      ibkrClientStub.fetchActivityXmlForRange as jest.Mock
    ).mockRejectedValueOnce(
      new IbkrFlexApiError(
        IbkrFlexError.STATEMENT_NOT_AVAILABLE,
        'Statement is not available.',
        '1003',
      ),
    );

    const failed = await syncService.executeSyncRun(
      account.userId,
      run.id,
      connection,
      'secret',
      '2026-11-23',
      '2026-12-23',
    );
    expect(failed.status).toBe(BrokerSyncRunStatus.FAILED);
    expect(failed.errorCode).toBe(IbkrFlexError.STATEMENT_NOT_AVAILABLE);
    expect(failed.errorDetail).toBe(
      'IBKR error 1003: Statement is not available.',
    );

    const listed = await syncService.listSyncRuns(account.userId, {
      page: 1,
      pageSize: 10,
    });
    expect(listed.data[0].errorDetail).toBe(
      'IBKR error 1003: Statement is not available.',
    );
  });
});
