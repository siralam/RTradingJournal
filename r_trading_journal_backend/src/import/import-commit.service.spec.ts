import { ImportSessionStatus } from '@prisma/client';
import { ImportCommitService } from './import-commit.service';
import { ImportCommitFailure } from './import.constants';
import * as writeHooks from '../portfolio/write-hooks';
import type {
  StagedImportRow,
  StagedImportSymbol,
} from './parsing/import-row.types';
import { Decimal } from '../common/decimal';

// ── Mock the write-hooks so this spec stays a unit test of the orchestration,
// not of the balance/replay math (those have their own specs). ───────────────
jest.mock('../portfolio/write-hooks', () => ({
  applyTransactionsToBalance: jest.fn(),
  recomputePositionDenormalized: jest.fn(),
  evictNavSnapshotsFrom: jest.fn(),
  earliestAffectedDay: jest.fn((dates: Date[]) =>
    dates
      .reduce((m, d) => (d < m ? d : m))
      .toISOString()
      .slice(0, 10),
  ),
}));

const applyTransactionsToBalance =
  writeHooks.applyTransactionsToBalance as jest.Mock;
const recomputePositionDenormalized =
  writeHooks.recomputePositionDenormalized as jest.Mock;
const evictNavSnapshotsFrom = writeHooks.evictNavSnapshotsFrom as jest.Mock;

function stockRow(over: Partial<StagedImportRow> = {}): StagedImportRow {
  return {
    rowNumber: 1,
    date: '2024-01-15T03:00:00.000Z',
    symbol: 'AAPL',
    assetType: 'STOCK',
    type: 'BUY',
    quantity: '10',
    price: '150',
    fees: '1',
    currency: 'USD',
    remarks: null,
    errors: [],
    ...over,
  };
}

function stockSymbol(
  over: Partial<StagedImportSymbol> = {},
): StagedImportSymbol {
  return {
    symbol: 'AAPL',
    assetType: 'STOCK',
    currency: 'USD',
    rowCount: 1,
    action: 'CREATE',
    canonicalSymbol: 'AAPL',
    exchangeId: 'ex-us',
    exchangeName: 'NASDAQ',
    ...over,
  };
}

interface TxMock {
  transaction: { createMany: jest.Mock };
  position: { create: jest.Mock; findFirst: jest.Mock };
}

interface SessionUpdateArg {
  data: { status: string; committedCount?: number; failureReason?: string };
}

/** Typed view over importSession.update's recorded calls. */
function updateCalls(h: {
  importSession: { update: jest.Mock };
}): [SessionUpdateArg][] {
  return h.importSession.update.mock.calls as [SessionUpdateArg][];
}

function makeCommitService(session: Record<string, unknown>) {
  const tx: TxMock = {
    transaction: {
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    position: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => ({
        id: 'pos-new',
        assetType: data.assetType,
        ticker: data.ticker,
        canonicalSymbol: data.canonicalSymbol ?? null,
        exchangeId: data.exchangeId ?? null,
        cryptoAssetId: data.cryptoAssetId ?? null,
        currency: data.currency,
      })),
      findFirst: jest.fn(),
    },
  };

  const importSession = {
    findUnique: jest.fn().mockResolvedValue(session),
    update: jest.fn().mockResolvedValue(undefined),
  };
  const userSettings = {
    findUnique: jest.fn().mockResolvedValue({ preferredLanguage: 'en' }),
  };

  const prisma = {
    importSession,
    userSettings,
    $transaction: jest.fn((cb: (t: TxMock) => Promise<unknown>) => cb(tx)),
  } as unknown as ConstructorParameters<typeof ImportCommitService>[0];

  const createForUser = jest.fn().mockResolvedValue(undefined);
  const notifications = {
    createForUser,
  } as unknown as ConstructorParameters<typeof ImportCommitService>[1];

  const noop = jest.fn().mockResolvedValue(undefined);
  const stockAsset = {
    registerFromPosition: noop,
  } as unknown as ConstructorParameters<typeof ImportCommitService>[2];
  const primeCacheIfMissing = jest.fn().mockResolvedValue('CACHED');
  const stockRefresh = {
    primeCacheIfMissing,
  } as unknown as ConstructorParameters<typeof ImportCommitService>[3];
  const cryptoRefresh = {
    primeCacheForAsset: noop,
  } as unknown as ConstructorParameters<typeof ImportCommitService>[4];
  const backfill = {
    primeKey: noop,
  } as unknown as ConstructorParameters<typeof ImportCommitService>[5];

  const service = new ImportCommitService(
    prisma,
    notifications,
    stockAsset,
    stockRefresh,
    cryptoRefresh,
    backfill,
  );
  return {
    service,
    tx,
    importSession,
    createForUser,
    userSettings,
    primeCacheIfMissing,
  };
}

const BASE_SESSION = {
  id: 'sess-1',
  userId: 'user-1',
  portfolioId: 'pf-1',
  status: ImportSessionStatus.COMMITTING,
};

beforeEach(() => jest.clearAllMocks());

describe('ImportCommitService.run — success', () => {
  it('creates a position + transaction, applies balance, recomputes, evicts, marks COMMITTED', async () => {
    const rows = [stockRow({ rowNumber: 1 }), stockRow({ rowNumber: 2 })];
    const symbols = [stockSymbol({ rowCount: 2 })];
    const h = makeCommitService({ ...BASE_SESSION, rows, symbols });

    await h.service.run('sess-1');

    expect(h.tx.position.create).toHaveBeenCalledTimes(1);
    // Batch path: one createMany with both rows, one netted balance call.
    expect(h.tx.transaction.createMany).toHaveBeenCalledTimes(1);
    const createManyArgs = h.tx.transaction.createMany.mock.calls as [
      { data: unknown[] },
    ][];
    expect(createManyArgs[0][0].data).toHaveLength(2);
    expect(applyTransactionsToBalance).toHaveBeenCalledTimes(1);
    expect(recomputePositionDenormalized).toHaveBeenCalledWith(h.tx, 'pos-new');
    expect(evictNavSnapshotsFrom).toHaveBeenCalledTimes(1);

    const committedUpdate = updateCalls(h).find(
      (c) => c[0].data.status === ImportSessionStatus.COMMITTED,
    );
    expect(committedUpdate?.[0].data.committedCount).toBe(2);
    expect(h.createForUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ url: '/import', title: 'Import complete' }),
    );
  });

  it('sends the "import complete" notice before priming prices, and primes waiting in line', async () => {
    const h = makeCommitService({
      ...BASE_SESSION,
      rows: [stockRow({ rowNumber: 1 })],
      symbols: [stockSymbol({ rowCount: 1 })],
    });
    const order: string[] = [];
    h.createForUser.mockImplementation(() => {
      order.push('notice');
      return Promise.resolve(undefined);
    });
    h.primeCacheIfMissing.mockImplementation(() => {
      order.push('prime');
      return Promise.resolve('CACHED');
    });

    await h.service.run('sess-1');

    expect(order).toEqual(['notice', 'prime']);
    expect(h.primeCacheIfMissing).toHaveBeenCalledWith(
      expect.any(String),
      expect.anything(),
      'priority-wait',
    );
  });

  it('keeps the import COMMITTED when a price prime fails afterwards', async () => {
    const h = makeCommitService({
      ...BASE_SESSION,
      rows: [stockRow({ rowNumber: 1 })],
      symbols: [stockSymbol({ rowCount: 1 })],
    });
    h.primeCacheIfMissing.mockRejectedValueOnce(new Error('redis down'));

    await h.service.run('sess-1');

    const statuses = updateCalls(h).map((c) => c[0].data.status);
    expect(statuses).toEqual([ImportSessionStatus.COMMITTED]);
    expect(h.createForUser).toHaveBeenCalledTimes(1);
    expect(h.createForUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ title: 'Import complete' }),
    );
  });

  it('inserts BUY/SELL with amount 0 and the magnitude quantity', async () => {
    const rows = [stockRow({ type: 'SELL', quantity: '5' })];
    const h = makeCommitService({
      ...BASE_SESSION,
      rows,
      symbols: [stockSymbol()],
    });

    await h.service.run('sess-1');

    const createManyCalls = h.tx.transaction.createMany.mock.calls as [
      {
        data: {
          type: string;
          quantity: Decimal;
          amount: Decimal;
        }[];
      },
    ][];
    const inserted = createManyCalls[0][0].data[0];
    expect(inserted.type).toBe('SELL');
    expect(inserted.quantity.toString()).toBe('5');
    expect(inserted.amount.toString()).toBe('0');
  });

  it('skips failed rows and commits only the clean ones', async () => {
    const rows = [
      stockRow({ rowNumber: 1 }),
      stockRow({
        rowNumber: 2,
        errors: [{ code: 'NEGATIVE_PRICE', field: 'price', value: '-1' }],
      }),
      stockRow({ rowNumber: 3 }),
    ];
    const h = makeCommitService({
      ...BASE_SESSION,
      errorCount: 1,
      rows,
      symbols: [stockSymbol({ rowCount: 3 })],
    });

    await h.service.run('sess-1');

    // Only the 2 clean rows are inserted; the failed one is skipped.
    const createManyCalls = h.tx.transaction.createMany.mock.calls as [
      { data: unknown[] },
    ][];
    expect(createManyCalls[0][0].data).toHaveLength(2);

    const committedUpdate = updateCalls(h).find(
      (c) => c[0].data.status === ImportSessionStatus.COMMITTED,
    );
    expect(committedUpdate?.[0].data.committedCount).toBe(2);
    // The success notification reports the skipped count.
    const notifyCalls = h.createForUser.mock.calls as [
      string,
      { title: string; body: string; url: string },
    ][];
    expect(notifyCalls[0][1].title).toBe('Import complete');
    expect(notifyCalls[0][1].body).toContain('1 skipped');
  });
});

describe('ImportCommitService.run — MERGE re-verify', () => {
  it('uses the existing position when the merge target still lives', async () => {
    const h = makeCommitService({
      ...BASE_SESSION,
      rows: [stockRow()],
      symbols: [stockSymbol({ action: 'MERGE', positionId: 'pos-existing' })],
    });
    h.tx.position.findFirst.mockResolvedValue({ id: 'pos-existing' });

    await h.service.run('sess-1');

    expect(h.tx.position.create).not.toHaveBeenCalled();
    expect(recomputePositionDenormalized).toHaveBeenCalledWith(
      h.tx,
      'pos-existing',
    );
  });

  it('fails the whole import when a merge target vanished', async () => {
    const h = makeCommitService({
      ...BASE_SESSION,
      rows: [stockRow()],
      symbols: [stockSymbol({ action: 'MERGE', positionId: 'pos-gone' })],
    });
    h.tx.position.findFirst.mockResolvedValue(null);

    await h.service.run('sess-1');

    const failedUpdate = updateCalls(h).find(
      (c) => c[0].data.status === ImportSessionStatus.FAILED,
    );
    expect(failedUpdate?.[0].data.failureReason).toBe(
      ImportCommitFailure.MERGE_TARGET_GONE,
    );
    expect(h.createForUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ title: 'Import failed' }),
    );
  });
});

describe('ImportCommitService.run — guards', () => {
  it('does nothing when the session is not COMMITTING', async () => {
    const h = makeCommitService({
      ...BASE_SESSION,
      status: ImportSessionStatus.AWAITING_CONFIRMATION,
    });
    await h.service.run('sess-1');
    expect(h.importSession.update).not.toHaveBeenCalled();
  });

  it('renders the success notification in zh-TW', async () => {
    const h = makeCommitService({
      ...BASE_SESSION,
      rows: [stockRow()],
      symbols: [stockSymbol()],
    });
    h.userSettings.findUnique.mockResolvedValue({ preferredLanguage: 'zh-TW' });

    await h.service.run('sess-1');

    expect(h.createForUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ title: '匯入完成' }),
    );
  });
});
