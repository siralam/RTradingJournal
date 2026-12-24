import { IbkrFlexError } from '../broker-sync.constants';
import {
  IbkrFlexApiError,
  IbkrFlexClient,
  latestSettledIbkrDay,
  splitDateRangeIntoChunks,
} from './ibkr-flex.client';

const TEST_TOKEN = 'SECRET_IBKR_FLEX+TOKEN/9999=';
const TEST_QUERY_ID = '123456';

function xmlResponse(
  body: string,
  status = 200,
  headers?: HeadersInit,
): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/xml', ...headers },
  });
}

function sendOk(refCode: string): string {
  return `<FlexStatementResponse><Status>Success</Status><ReferenceCode>${refCode}</ReferenceCode></FlexStatementResponse>`;
}

function sendErr(code: string, message: string): string {
  return `<FlexStatementResponse><Status>Fail</Status><ErrorCode>${code}</ErrorCode><ErrorMessage>${message}</ErrorMessage></FlexStatementResponse>`;
}

function makeHarness(
  fetchImpl: jest.Mock,
  overrides?: {
    maxPollMs?: number;
    maxResponseBytes?: number;
    initialPollDelayMs?: number;
  },
) {
  let clock = 1_700_000_000_000;
  const sleeps: number[] = [];
  const client = new IbkrFlexClient({
    fetchImpl: fetchImpl as unknown as typeof fetch,
    now: () => clock,
    sleep: (ms: number) => {
      sleeps.push(ms);
      clock += ms;
      return Promise.resolve();
    },
    initialPollDelayMs: overrides?.initialPollDelayMs ?? 1100,
    maxPollDelayMs: 10_000,
    maxPollMs: overrides?.maxPollMs ?? 60_000,
    maxResponseBytes: overrides?.maxResponseBytes,
  });
  return { client, sleeps, getClock: () => clock };
}

describe('splitDateRangeIntoChunks', () => {
  it('handles 364, 365, and 366 inclusive-day boundaries', () => {
    expect(splitDateRangeIntoChunks('2025-01-01', '2025-12-30')).toEqual([
      { from: '2025-01-01', to: '2025-12-30' },
    ]);
    expect(splitDateRangeIntoChunks('2025-01-01', '2025-12-31')).toEqual([
      { from: '2025-01-01', to: '2025-12-31' },
    ]);
    expect(splitDateRangeIntoChunks('2025-01-01', '2026-01-01')).toEqual([
      { from: '2025-01-01', to: '2025-12-31' },
      { from: '2026-01-01', to: '2026-01-01' },
    ]);
  });

  it('splits a leap year and a 5-year range into contiguous chunks', () => {
    expect(splitDateRangeIntoChunks('2024-01-01', '2024-12-31')).toEqual([
      { from: '2024-01-01', to: '2024-12-30' },
      { from: '2024-12-31', to: '2024-12-31' },
    ]);

    const fiveYears = splitDateRangeIntoChunks('2021-01-01', '2026-01-01');
    expect(fiveYears).toHaveLength(6);
    expect(fiveYears[0].from).toBe('2021-01-01');
    expect(fiveYears[fiveYears.length - 1].to).toBe('2026-01-01');
    for (let i = 1; i < fiveYears.length; i += 1) {
      const prevEnd = Date.parse(`${fiveYears[i - 1].to}T00:00:00Z`);
      const nextStart = Date.parse(`${fiveYears[i].from}T00:00:00Z`);
      expect(nextStart - prevEnd).toBe(86_400_000);
    }
  });

  it('rejects reversed or invalid dates', () => {
    expect(() => splitDateRangeIntoChunks('2025-05-02', '2025-05-01')).toThrow(
      RangeError,
    );
    expect(() => splitDateRangeIntoChunks('2025-02-30', '2025-03-01')).toThrow(
      RangeError,
    );
  });
});

describe('latestSettledIbkrDay', () => {
  it('returns the latest completed weekday in America/New_York', () => {
    // Wednesday 2026-12-23 14:31Z -> NY is Wed 09:31 -> Tue 2026-12-22
    expect(latestSettledIbkrDay(new Date('2026-12-23T14:31:00.000Z'))).toBe(
      '2026-12-22',
    );
    // Thursday 2026-12-24 02:00Z -> NY is still Wed 21:00 -> Tue 2026-12-22
    expect(latestSettledIbkrDay(new Date('2026-12-24T02:00:00.000Z'))).toBe(
      '2026-12-22',
    );
    // Thursday 2026-12-24 06:15Z -> NY is Thu 01:15 -> Wed 2026-12-23
    expect(latestSettledIbkrDay(new Date('2026-12-24T06:15:00.000Z'))).toBe(
      '2026-12-23',
    );
    // Saturday 2026-12-26 15:00Z -> NY is Sat -> Fri 2026-12-25
    expect(latestSettledIbkrDay(new Date('2026-12-26T15:00:00.000Z'))).toBe(
      '2026-12-25',
    );
    // Sunday 2026-12-27 15:00Z -> NY is Sun -> Fri 2026-12-25
    expect(latestSettledIbkrDay(new Date('2026-12-27T15:00:00.000Z'))).toBe(
      '2026-12-25',
    );
    // Monday 2026-12-28 15:00Z -> NY is Mon -> Fri 2026-12-25
    expect(latestSettledIbkrDay(new Date('2026-12-28T15:00:00.000Z'))).toBe(
      '2026-12-25',
    );
  });
});

describe('IbkrFlexClient', () => {
  it('tests credentials with a 7-day range ending on the latest settled NY weekday', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(xmlResponse(sendOk('REF-TEST')))
      .mockResolvedValueOnce(
        xmlResponse('<FlexQueryResponse><FlexStatements/></FlexQueryResponse>'),
      );
    const { client } = makeHarness(fetchMock);
    // clock 1_700_000_000_000 = 2023-11-14T22:13:20Z (Tue 17:13 EST) -> latest settled is Mon 2023-11-13
    await client.testCredentials(TEST_TOKEN, TEST_QUERY_ID);
    const [sendUrl] = fetchMock.mock.calls[0] as [string];
    expect(sendUrl).toContain('fd=20231107&td=20231113&v=3');
  });

  it('polls past 1019 generation-in-progress responses and uses redirect:error', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(xmlResponse(sendOk('REF-1')))
      .mockResolvedValueOnce(
        xmlResponse(sendErr('1019', 'Statement generation in progress.')),
      )
      .mockResolvedValueOnce(
        xmlResponse('<FlexQueryResponse><FlexStatements/></FlexQueryResponse>'),
      );

    const { client, sleeps } = makeHarness(fetchMock);
    const docs = await client.fetchActivityXmlForRange(
      TEST_TOKEN,
      TEST_QUERY_ID,
      '2025-01-01',
      '2025-01-10',
    );

    expect(docs).toEqual([
      '<FlexQueryResponse><FlexStatements/></FlexQueryResponse>',
    ]);
    expect(sleeps).toEqual([1100, 2200]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const call of fetchMock.mock.calls as [string, RequestInit][]) {
      expect(call[1].redirect).toBe('error');
    }
    const [sendUrl] = fetchMock.mock.calls[0] as [string];
    expect(sendUrl).toContain('fd=20250101&td=20250110&v=3');
    const [pollUrl] = fetchMock.mock.calls[1] as [string];
    expect(pollUrl).toContain('q=REF-1&v=3');
  });

  it('serializes concurrent callers so every request stays paced by at least 1100 ms', async () => {
    jest.useFakeTimers({ now: 1_700_000_000_000 });
    try {
      const requestTimestamps: number[] = [];
      const fetchMock = jest.fn().mockImplementation((url: string) => {
        requestTimestamps.push(Date.now());
        return Promise.resolve(
          xmlResponse(
            url.includes('/SendRequest')
              ? sendOk(`REF-${requestTimestamps.length}`)
              : '<FlexQueryResponse/>',
          ),
        );
      });
      const client = new IbkrFlexClient({
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      const work = Promise.all([
        client.fetchActivityXmlForRange(
          TEST_TOKEN,
          TEST_QUERY_ID,
          '2025-01-01',
          '2025-01-02',
        ),
        client.fetchActivityXmlForRange(
          TEST_TOKEN,
          TEST_QUERY_ID,
          '2025-01-03',
          '2025-01-04',
        ),
      ]);
      await jest.runAllTimersAsync();
      await work;

      expect(requestTimestamps).toHaveLength(4);
      for (let i = 1; i < requestTimestamps.length; i += 1) {
        expect(
          requestTimestamps[i] - requestTimestamps[i - 1],
        ).toBeGreaterThanOrEqual(1100);
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it('stops polling 1019 once maxPollMs elapses and throws UPSTREAM_UNAVAILABLE', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(xmlResponse(sendOk('REF-1')))
      .mockImplementation(() =>
        Promise.resolve(xmlResponse(sendErr('1019', 'Still generating'))),
      );

    const { client } = makeHarness(fetchMock, {
      initialPollDelayMs: 5000,
      maxPollMs: 12_000,
    });

    await expect(
      client.testCredentials(TEST_TOKEN, TEST_QUERY_ID),
    ).rejects.toMatchObject({
      code: IbkrFlexError.UPSTREAM_UNAVAILABLE,
      ibkrCode: '1019',
    });
  });

  it('classifies IBKR XML error codes and scrubs raw, encoded, and errorCode token leaks', async () => {
    const encoded = encodeURIComponent(TEST_TOKEN);
    const cases: [string, string, string, string | undefined][] = [
      [
        '1012',
        `Token ${TEST_TOKEN} expired`,
        IbkrFlexError.TOKEN_EXPIRED,
        '1012',
      ],
      [
        '1015',
        `Encoded ${encoded} &amp; bad`,
        IbkrFlexError.TOKEN_EXPIRED,
        '1015',
      ],
      ['1014', 'Query is invalid', IbkrFlexError.INVALID_QUERY_ID, '1014'],
      ['1020', 'Invalid request', IbkrFlexError.INVALID_QUERY_ID, '1020'],
      ['1018', 'Too many requests', IbkrFlexError.RATE_LIMITED, '1018'],
      [
        '1003',
        'Statement unavailable',
        IbkrFlexError.STATEMENT_NOT_AVAILABLE,
        '1003',
      ],
      [
        '1004',
        'Statement incomplete',
        IbkrFlexError.UPSTREAM_UNAVAILABLE,
        '1004',
      ],
      [
        TEST_TOKEN,
        'Echoed in ErrorCode',
        IbkrFlexError.UPSTREAM_UNAVAILABLE,
        undefined,
      ],
    ];

    for (const [ibkrCode, msg, expected, expectedSafeCode] of cases) {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(xmlResponse(sendErr(ibkrCode, msg)));
      const { client } = makeHarness(fetchMock);
      let caught: unknown;
      try {
        await client.testCredentials(`  ${TEST_TOKEN}  `, TEST_QUERY_ID);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(IbkrFlexApiError);
      const apiErr = caught as IbkrFlexApiError;
      expect(apiErr.code).toBe(expected);
      expect(apiErr.ibkrCode).toBe(expectedSafeCode);
      expect(apiErr.message).not.toContain(TEST_TOKEN);
      expect(apiErr.message).not.toContain(encoded);
      if (ibkrCode === '1015') {
        expect(apiErr.message).toContain('[REDACTED] & bad');
      }
    }
  });

  it('rejects error messages containing <FlexQueryResponse> and malformed XML as INVALID_XML', async () => {
    const spoofMock = jest
      .fn()
      .mockResolvedValueOnce(xmlResponse(sendOk('REF-1')))
      .mockResolvedValueOnce(
        xmlResponse(sendErr('1012', 'Expected &lt;FlexQueryResponse&gt;')),
      );
    await expect(
      makeHarness(spoofMock).client.testCredentials(TEST_TOKEN, TEST_QUERY_ID),
    ).rejects.toMatchObject({ code: IbkrFlexError.TOKEN_EXPIRED });

    const spoofLiteralMock = jest
      .fn()
      .mockResolvedValueOnce(xmlResponse(sendOk('REF-1')))
      .mockResolvedValueOnce(
        xmlResponse(
          '<FlexStatementResponse><Status>Fail</Status><ErrorCode>1012</ErrorCode><ErrorMessage><FlexQueryResponse/></ErrorMessage></FlexStatementResponse>',
        ),
      );
    await expect(
      makeHarness(spoofLiteralMock).client.testCredentials(
        TEST_TOKEN,
        TEST_QUERY_ID,
      ),
    ).rejects.toMatchObject({ code: IbkrFlexError.TOKEN_EXPIRED });

    const badXmlMock = jest
      .fn()
      .mockResolvedValueOnce(xmlResponse('<FlexStatementResponse>'));
    await expect(
      makeHarness(badXmlMock).client.testCredentials(TEST_TOKEN, TEST_QUERY_ID),
    ).rejects.toMatchObject({ code: IbkrFlexError.INVALID_XML });

    const unexpectedGetMock = jest
      .fn()
      .mockResolvedValueOnce(xmlResponse(sendOk('REF-1')))
      .mockResolvedValueOnce(xmlResponse('<OtherRoot/>'));
    await expect(
      makeHarness(unexpectedGetMock).client.testCredentials(
        TEST_TOKEN,
        TEST_QUERY_ID,
      ),
    ).rejects.toMatchObject({ code: IbkrFlexError.INVALID_XML });

    const failWithoutCode = jest
      .fn()
      .mockResolvedValueOnce(
        xmlResponse(
          '<FlexStatementResponse><Status>Fail</Status></FlexStatementResponse>',
        ),
      );
    await expect(
      makeHarness(failWithoutCode).client.testCredentials(
        TEST_TOKEN,
        TEST_QUERY_ID,
      ),
    ).rejects.toMatchObject({
      code: IbkrFlexError.UPSTREAM_UNAVAILABLE,
      ibkrCode: undefined,
    });
  });

  it('scrubs encoded token from network errors, classifies HTTP 429/502, and cancels error bodies', async () => {
    const encoded = encodeURIComponent(TEST_TOKEN).toLowerCase();
    const netFail = jest
      .fn()
      .mockRejectedValueOnce(new Error(`timeout for ?t=${encoded}`));
    const netHarness = makeHarness(netFail);
    try {
      await netHarness.client.testCredentials(TEST_TOKEN, TEST_QUERY_ID);
      throw new Error('expected failure');
    } catch (err) {
      expect(err).toBeInstanceOf(IbkrFlexApiError);
      expect((err as IbkrFlexApiError).code).toBe(
        IbkrFlexError.UPSTREAM_UNAVAILABLE,
      );
      expect((err as IbkrFlexApiError).message).not.toContain(encoded);
    }

    const res429 = xmlResponse('too many', 429);
    const cancelSpy429 = jest.spyOn(res429.body!, 'cancel');
    await expect(
      makeHarness(
        jest.fn().mockResolvedValueOnce(res429),
      ).client.testCredentials(TEST_TOKEN, TEST_QUERY_ID),
    ).rejects.toMatchObject({ code: IbkrFlexError.RATE_LIMITED });
    expect(cancelSpy429).toHaveBeenCalledTimes(1);

    const res502 = xmlResponse('bad gateway', 502);
    const cancelSpy502 = jest.spyOn(res502.body!, 'cancel');
    await expect(
      makeHarness(
        jest.fn().mockResolvedValueOnce(res502),
      ).client.testCredentials(TEST_TOKEN, TEST_QUERY_ID),
    ).rejects.toMatchObject({ code: IbkrFlexError.UPSTREAM_UNAVAILABLE });
    expect(cancelSpy502).toHaveBeenCalledTimes(1);
  });

  it('enforces the response byte cap on streaming and declared content-length', async () => {
    const headerFail = jest
      .fn()
      .mockResolvedValueOnce(
        xmlResponse('<FlexQueryResponse/>', 200, { 'content-length': '1024' }),
      );
    await expect(
      makeHarness(headerFail, { maxResponseBytes: 100 }).client.testCredentials(
        TEST_TOKEN,
        TEST_QUERY_ID,
      ),
    ).rejects.toMatchObject({ code: IbkrFlexError.RESPONSE_TOO_LARGE });

    const streamFail = jest
      .fn()
      .mockResolvedValueOnce(xmlResponse('x'.repeat(200)));
    await expect(
      makeHarness(streamFail, { maxResponseBytes: 100 }).client.testCredentials(
        TEST_TOKEN,
        TEST_QUERY_ID,
      ),
    ).rejects.toMatchObject({ code: IbkrFlexError.RESPONSE_TOO_LARGE });
  });
});
