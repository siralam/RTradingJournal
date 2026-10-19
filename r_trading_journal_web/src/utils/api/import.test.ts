import { describe, it, expect, vi, afterEach } from 'vitest';
import { createCsvImport, getLatestImportSession } from './import';
import type { WireImportSession } from './parsers';

const wireSession: WireImportSession = {
  id: 'sess-1',
  source: 'CSV',
  status: 'AWAITING_CONFIRMATION',
  timezone: 'UTC',
  positionMatching: 'MERGE',
  totalRows: 1,
  errorCount: 0,
  committedCount: null,
  failureReason: null,
  ignoredColumns: [],
  rows: [
    {
      rowNumber: 1,
      date: '2026-04-01T12:00:00.000Z',
      symbol: 'AAPL',
      assetType: 'STOCK',
      type: 'BUY',
      quantity: '10',
      price: '150',
      fees: '0',
      currency: 'USD',
      remarks: null,
      errors: [],
    },
  ],
  symbols: [],
  createdAt: '2026-04-01T00:00:00.000Z',
  expiresAt: '2026-04-08T00:00:00.000Z',
};

function stubFetch(body: unknown): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('getLatestImportSession — { session } envelope unwrap', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns null when the server reports no actionable session', async () => {
    stubFetch({ session: null });
    expect(await getLatestImportSession()).toBeNull();
  });

  it('unwraps and parses the session when present (money → Decimal)', async () => {
    stubFetch({ session: wireSession });
    const session = await getLatestImportSession();
    expect(session?.id).toBe('sess-1');
    // Parsed on ingress: quantity is a Decimal, not the raw wire string.
    expect(session?.rows[0].quantity?.toFixed()).toBe('10');
  });
});

describe('createCsvImport — multipart field contract', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends file + timezone + positionMatching as the named multipart parts', async () => {
    const fetchMock = stubFetch(wireSession);
    const file = new File(
      ['date,symbol,quantity,price\n2026-01-01,AAPL,1,1\n'],
      'x.csv',
      {
        type: 'text/csv',
      },
    );

    await createCsvImport({
      file,
      timezone: 'Asia/Tokyo',
      positionMatching: 'CREATE_NEW',
    });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const body = init.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect((body.get('file') as File).name).toBe('x.csv');
    expect(body.get('timezone')).toBe('Asia/Tokyo');
    expect(body.get('positionMatching')).toBe('CREATE_NEW');
  });
});
