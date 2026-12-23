import { BrokerProvider } from '@prisma/client';
import { BrokerSyncError, FutuApiErrorCode } from '../broker-sync.constants';
import { FutuApiError, type FutuOpenApiClient } from './futu-openapi.client';
import { FutuSyncAdapter } from './futu-sync.adapter';

const VALID_CREDS = JSON.stringify({
  appKey: 'futu-app-key',
  privateKeyPem: 'dummy-pem',
});

function makeFutuClient() {
  return {
    getAuthorizedAccounts: jest.fn(),
    getHistoricalOrders: jest.fn().mockResolvedValue([]),
    getHistoricalFills: jest.fn().mockResolvedValue([]),
    getTodayFills: jest.fn().mockResolvedValue([]),
    getOrderDetails: jest.fn().mockResolvedValue([]),
    getOrderFees: jest.fn().mockResolvedValue(null),
    getCashLogs: jest.fn().mockResolvedValue([]),
    getCryptoFillHistory: jest.fn().mockResolvedValue([]),
  };
}

describe('FutuSyncAdapter', () => {
  it('calls only getCryptoFillHistory for crypto accounts and never securities endpoints', async () => {
    const client = makeFutuClient();
    client.getAuthorizedAccounts.mockResolvedValue([
      {
        accountId: '999000111',
        displayName: 'Crypto Account',
        securityFirm: 'FUTU_HK',
        enableMarkets: [7],
        accType: 'CASH',
        isCrypto: true,
      },
    ]);
    client.getCryptoFillHistory.mockResolvedValue([
      {
        order_id: 'co-1',
        fill_id: 'cf-1',
        symbol_pair: { symbol: 'BTCUSD', base: 'BTC', quote: 'USD' },
        side: 'BUY',
        quantity: '0.1',
        price: '90000',
        amount: '9000',
        fill_time: '1766188800000000',
      },
    ]);
    const adapter = new FutuSyncAdapter(client as unknown as FutuOpenApiClient);

    const results = await adapter.fetchActivityForRange({
      decryptedCredential: VALID_CREDS,
      flexQueryId: null,
      providerConfig: { selectedAccountIds: [] },
      fromDate: '2026-12-01',
      toDate: '2026-12-20',
      reportTimezone: 'Asia/Hong_Kong',
      now: new Date('2026-12-22T00:00:00.000Z'),
    });

    expect(client.getCryptoFillHistory).toHaveBeenCalledTimes(1);
    expect(client.getHistoricalOrders).not.toHaveBeenCalled();
    expect(client.getHistoricalFills).not.toHaveBeenCalled();
    expect(client.getTodayFills).not.toHaveBeenCalled();
    expect(client.getCashLogs).not.toHaveBeenCalled();
    expect(results).toHaveLength(1);
    expect(results[0].items[0].draft).toMatchObject({
      recordKind: 'TRADE',
      assetType: 'CRYPTO',
      symbol: 'BTC',
      currency: 'USD',
    });
  });

  it('fetches securities markets, missing order details, skips unsupported fees gracefully, and calls getCashLogs once per account', async () => {
    const client = makeFutuClient();
    client.getAuthorizedAccounts.mockResolvedValue([
      {
        accountId: '281756455988247916',
        displayName: 'Margin',
        securityFirm: 'FUTU_HK',
        enableMarkets: [1, 2],
        accType: 'MARGIN',
        isCrypto: false,
      },
    ]);
    client.getHistoricalFills.mockImplementation(
      (_c: unknown, _a: string, p: { trdMarket: string }) => {
        if (p.trdMarket === 'US') {
          return Promise.resolve([
            {
              deal_id: 'd1',
              order_id: 'o-missing',
              trd_side: 'BUY',
              code: 'US.AAPL',
              qty: '2',
              price: '200',
              create_time: '1766188800000000',
              status: 'OK',
            },
          ]);
        }
        return Promise.resolve([]);
      },
    );
    client.getOrderDetails.mockResolvedValue([
      {
        order_id: 'o-missing',
        side: 'BUY',
        code: 'US.AAPL',
        security_type: 'STOCK',
        currency: 'USD',
      },
    ]);
    client.getOrderFees.mockRejectedValue(
      new FutuApiError(FutuApiErrorCode.INVALID_RESPONSE, 'unsupported broker'),
    );
    client.getCashLogs.mockResolvedValue([
      {
        transaction_name: 'Wire deposit',
        created_time: '12/15/2026 10:00:00',
        cash_change: '1000',
        balance: '5000',
      },
    ]);
    const adapter = new FutuSyncAdapter(client as unknown as FutuOpenApiClient);

    const results = await adapter.fetchActivityForRange({
      decryptedCredential: VALID_CREDS,
      flexQueryId: null,
      providerConfig: { defaultCashLogCurrency: 'HKD' },
      fromDate: '2026-12-15',
      toDate: '2026-12-22',
      reportTimezone: 'Asia/Hong_Kong',
      now: new Date('2026-12-22T06:00:00.000Z'),
    });

    expect(client.getHistoricalOrders).toHaveBeenCalledTimes(2);
    expect(client.getHistoricalFills).toHaveBeenCalledTimes(2);
    expect(client.getTodayFills).toHaveBeenCalledTimes(2);
    expect(client.getOrderDetails).toHaveBeenCalledWith(
      JSON.parse(VALID_CREDS),
      '281756455988247916',
      'US',
      ['o-missing'],
    );
    expect(client.getOrderFees).toHaveBeenCalledTimes(1);
    expect(client.getCashLogs).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(2);
    expect(results[0].items).toHaveLength(1);
    expect(results[1].items).toHaveLength(1);
    expect(results[1].items[0].validationErrors).toContain(
      'CURRENCY_UNCONFIRMED',
    );
  });

  it('throws NO_AUTHORIZED_ACCOUNTS when none match and maps Futu errors cleanly', async () => {
    const client = makeFutuClient();
    client.getAuthorizedAccounts.mockResolvedValue([]);
    const adapter = new FutuSyncAdapter(client as unknown as FutuOpenApiClient);

    await expect(
      adapter.fetchActivityForRange({
        decryptedCredential: VALID_CREDS,
        flexQueryId: null,
        providerConfig: null,
        fromDate: '2026-12-01',
        toDate: '2026-12-10',
        reportTimezone: 'Asia/Hong_Kong',
        now: new Date('2026-12-22T00:00:00.000Z'),
      }),
    ).rejects.toMatchObject({ code: FutuApiErrorCode.NO_AUTHORIZED_ACCOUNTS });

    expect(adapter.provider).toBe(BrokerProvider.FUTU);
    expect(
      adapter.mapSyncError(
        new FutuApiError(FutuApiErrorCode.TOKEN_EXPIRED, 'bad sig'),
      ),
    ).toEqual({
      errorCode: BrokerSyncError.TOKEN_EXPIRED,
      message: 'bad sig',
      isTokenExpired: true,
    });
    expect(
      adapter.mapSyncError(
        new FutuApiError(FutuApiErrorCode.INSUFFICIENT_PERMISSION, 'no scope'),
      ),
    ).toEqual({
      errorCode: BrokerSyncError.INSUFFICIENT_PERMISSION,
      message: 'no scope',
      isTokenExpired: false,
    });
  });
});
