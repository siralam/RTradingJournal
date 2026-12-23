import { FutuApiErrorCode } from '../broker-sync.constants';
import { generateFutuEd25519KeyPair } from './futu-auth.signer';
import { FutuApiError, FutuOpenApiClient } from './futu-openapi.client';
import type { FutuCredentialBundle } from './futu-openapi.types';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function getRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

const noopSleep = (): Promise<void> => Promise.resolve();

describe('FutuOpenApiClient', () => {
  const { privateKeyPem } = generateFutuEd25519KeyPair();
  const creds: FutuCredentialBundle = {
    appKey: 'test-app-key-1234',
    privateKeyPem,
  };

  it('reads account_id_str only and omits card numbers', async () => {
    const fetchMock = jest.fn<
      Promise<Response>,
      [RequestInfo | URL, RequestInit?]
    >(() =>
      Promise.resolve(
        jsonResponse({
          s: 'ok',
          d: {
            accounts: [
              {
                // Deliberately differs from account_id_str to prove numeric account_id is ignored.
                account_id: 1234567890123,
                account_id_str: '281756457888247915',
                display_name: 'HK Securities',
                security_firm: 'FUTU_HK',
                enable_market: [1, 2],
                acc_type: 'MARGIN',
                univs_account_card_number: 'CARD-SECRET-1',
                account_card_number: 'CARD-SECRET-2',
              },
              {
                account_id: 1234567890,
                account_id_str: '777777777777777777',
                display_name: 'Crypto Spot',
                security_firm: 'FUTU_HK',
                enable_market: [7],
                acc_type: 'CASH',
              },
            ],
          },
        }),
      ),
    );

    const client = new FutuOpenApiClient({
      fetchImpl: fetchMock,
      minRequestGapMs: 0,
      sleep: noopSleep,
    });
    const accounts = await client.getAuthorizedAccounts(creds);

    expect(accounts).toEqual([
      {
        accountId: '281756457888247915',
        displayName: 'HK Securities',
        securityFirm: 'FUTU_HK',
        enableMarkets: [1, 2],
        accType: 'MARGIN',
        isCrypto: false,
      },
      {
        accountId: '777777777777777777',
        displayName: 'Crypto Spot',
        securityFirm: 'FUTU_HK',
        enableMarkets: [7],
        accType: 'CASH',
        isCrypto: true,
      },
    ]);
    expect(JSON.stringify(accounts)).not.toContain('CARD-SECRET');
  });

  it('syncs clock once on -12006 and retries with adjusted timestamp', async () => {
    const timestamps: string[] = [];
    let callCount = 0;
    const fetchMock = jest.fn<
      Promise<Response>,
      [RequestInfo | URL, RequestInit?]
    >((url, init) => {
      callCount += 1;
      const urlStr = getRequestUrl(url);
      const headers = init?.headers as Record<string, string> | undefined;
      if (headers?.['X-Timestamp']) {
        timestamps.push(headers['X-Timestamp']);
      }
      if (callCount === 1) {
        return Promise.resolve(
          jsonResponse({ s: 'error', code: -12006, msg: 'timestamp' }),
        );
      }
      if (urlStr.endsWith('/api/v1.0/server-time')) {
        return Promise.resolve(
          jsonResponse({ server_time_ms: '1700000060000' }),
        );
      }
      return Promise.resolve(jsonResponse({ s: 'ok', d: { accounts: [] } }));
    });

    const client = new FutuOpenApiClient({
      fetchImpl: fetchMock,
      now: () => 1700000000000,
      minRequestGapMs: 0,
      sleep: noopSleep,
    });
    const accounts = await client.getAuthorizedAccounts(creds);
    expect(accounts).toEqual([]);
    expect(timestamps).toEqual(['1700000000000', '1700000060000']);
  });

  it('retries rate-limit errors then throws RATE_LIMITED when exhausted', async () => {
    const sleepMock = jest.fn<Promise<void>, [number]>(() => Promise.resolve());
    const fetchMock = jest.fn<
      Promise<Response>,
      [RequestInfo | URL, RequestInit?]
    >(() =>
      Promise.resolve(
        jsonResponse({ s: 'error', code: -12011, msg: 'busy' }, 429),
      ),
    );

    const client = new FutuOpenApiClient({
      fetchImpl: fetchMock,
      minRequestGapMs: 0,
      maxRetries: 2,
      initialRetryDelayMs: 10,
      sleep: sleepMock,
    });

    await expect(client.getAuthorizedAccounts(creds)).rejects.toMatchObject({
      code: FutuApiErrorCode.RATE_LIMITED,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleepMock.mock.calls).toEqual([[10], [20]]);
  });

  it('maps permission, auth, and upstream errors cleanly without leaking secrets', async () => {
    const makeClient = (response: Response) =>
      new FutuOpenApiClient({
        fetchImpl: jest.fn(() => Promise.resolve(response)),
        minRequestGapMs: 0,
        maxRetries: 0,
        sleep: noopSleep,
      });

    try {
      await makeClient(
        jsonResponse(
          { s: 'error', errcode: 485210003, errmsg: `denied ${creds.appKey}` },
          439,
        ),
      ).getAuthorizedAccounts(creds);
      throw new Error('Expected FutuApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(FutuApiError);
      const apiErr = err as FutuApiError;
      expect(apiErr.code).toBe(FutuApiErrorCode.INSUFFICIENT_PERMISSION);
      expect(apiErr.message).not.toContain(creds.appKey);
    }

    await expect(
      makeClient(
        jsonResponse({ s: 'error', code: -12102, msg: 'expired' }, 401),
      ).getAuthorizedAccounts(creds),
    ).rejects.toMatchObject({ code: FutuApiErrorCode.TOKEN_EXPIRED });

    await expect(
      makeClient(
        jsonResponse({ s: 'error', code: -12301, msg: 'timeout' }, 504),
      ).getAuthorizedAccounts(creds),
    ).rejects.toMatchObject({ code: FutuApiErrorCode.UPSTREAM_UNAVAILABLE });
  });

  it('chunks getOrderDetails into batches of 49 and uses crypto envelope for crypto fills', async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    const fetchMock = jest.fn<
      Promise<Response>,
      [RequestInfo | URL, RequestInit?]
    >((url, init) => {
      const urlStr = getRequestUrl(url);
      calls.push({ url: urlStr, body: init?.body as string | undefined });
      if (urlStr.includes('/orders/detail')) {
        const parsed = JSON.parse(init?.body as string) as {
          order_ids: string[];
        };
        return Promise.resolve(
          jsonResponse({
            s: 'ok',
            d: parsed.order_ids.map((id) => ({ order_id: id })),
          }),
        );
      }
      if (urlStr.includes('/api/v1/crypto/')) {
        const isPage2 = urlStr.includes('page_flag=p2');
        return Promise.resolve(
          jsonResponse({
            code: 0,
            msg: 'ok',
            data: {
              fills: [
                {
                  order_id: isPage2 ? 'co2' : 'co1',
                  fill_id: isPage2 ? 'cf2' : 'cf1',
                  symbol_pair: { symbol: 'BTCUSD', base: 'BTC', quote: 'USD' },
                  side: 'BUY',
                  quantity: '0.1',
                  price: '60000',
                  amount: '6000',
                  fill_time: '1700000000000000',
                },
              ],
              page_flag: isPage2 ? '' : 'p2',
              completed: isPage2,
            },
          }),
        );
      }
      return Promise.resolve(jsonResponse({ s: 'ok', d: {} }));
    });

    const client = new FutuOpenApiClient({
      fetchImpl: fetchMock,
      minRequestGapMs: 0,
      sleep: noopSleep,
    });

    const ids = Array.from({ length: 52 }, (_, i) => `O${i}`);
    const orders = await client.getOrderDetails(creds, 'ACC1', 'HK', ids);
    expect(orders).toHaveLength(52);
    const detailBodies = calls
      .filter((c) => c.url.includes('/orders/detail'))
      .map((c) => JSON.parse(c.body as string) as { order_ids: string[] });
    expect(detailBodies.map((b) => b.order_ids.length)).toEqual([49, 3]);

    const cryptoFills = await client.getCryptoFillHistory(creds, 'CRYPTO1', {
      startTimeUs: '1700000000000000',
      endTimeUs: '1700086400000000',
    });
    expect(cryptoFills).toHaveLength(2);
    expect(cryptoFills.map((f) => f.fill_id)).toEqual(['cf1', 'cf2']);
  });
});
