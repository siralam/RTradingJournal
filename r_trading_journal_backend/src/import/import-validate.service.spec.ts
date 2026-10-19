import { ServiceUnavailableException } from '@nestjs/common';
import { ImportPositionMatching, ImportSessionStatus } from '@prisma/client';
import {
  ImportValidateService,
  collectSymbolGroups,
  applyResolutionErrors,
  applyValidRowCounts,
} from './import-validate.service';
import {
  ImportResolutionError,
  ImportValidationFailure,
} from './import.constants';
import {
  ImportSymbolResolver,
  symbolGroupKey,
} from './import-symbol-resolver.service';
import type {
  StagedImportRow,
  StagedImportSymbol,
} from './parsing/import-row.types';

interface UpdateManyArg {
  where: { status: string };
  data: {
    status: string;
    totalRows?: number;
    errorCount?: number;
    failureReason?: string;
  };
}

/** Typed extraction of the first updateMany call's argument (avoids `any`). */
function firstUpdateArg(mock: jest.Mock): UpdateManyArg {
  const calls = mock.mock.calls as [UpdateManyArg][];
  return calls[0][0];
}

function cleanRow(over: Partial<StagedImportRow>): StagedImportRow {
  return {
    rowNumber: 1,
    date: '2024-01-15T03:00:00.000Z',
    symbol: 'AAPL',
    assetType: 'STOCK',
    type: 'BUY',
    quantity: '10',
    price: '150',
    fees: '0',
    currency: 'USD',
    remarks: null,
    errors: [],
    ...over,
  };
}

function makeWorker() {
  const importSession = {
    findUnique: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const importSessionUpload = {
    findUnique: jest.fn(),
    deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const prisma = {
    importSession,
    importSessionUpload,
  } as unknown as ConstructorParameters<typeof ImportValidateService>[0];

  const resolve = jest.fn();
  const resolver = { resolve } as unknown as ImportSymbolResolver;

  const worker = new ImportValidateService(prisma, resolver);
  return { worker, importSession, importSessionUpload, resolve };
}

const VALIDATING_SESSION = {
  id: 'sess-1',
  userId: 'user-1',
  portfolioId: 'pf-1',
  status: ImportSessionStatus.VALIDATING,
  timezone: 'UTC',
  positionMatching: ImportPositionMatching.CREATE_NEW,
};

const ONE_ROW_CSV = 'date,symbol,quantity,price\n2024-01-15,AAPL,10,150\n';

describe('ImportValidateService.run', () => {
  it('parses, resolves, and flips a clean upload to AWAITING_CONFIRMATION', async () => {
    const h = makeWorker();
    h.importSession.findUnique.mockResolvedValue(VALIDATING_SESSION);
    h.importSessionUpload.findUnique.mockResolvedValue({
      csvText: ONE_ROW_CSV,
    });
    h.resolve.mockResolvedValue(
      new Map<string, StagedImportSymbol>([
        [
          symbolGroupKey('AAPL', 'STOCK', 'USD'),
          {
            symbol: 'AAPL',
            assetType: 'STOCK',
            currency: 'USD',
            rowCount: 1,
            action: 'CREATE',
            canonicalSymbol: 'AAPL',
            exchangeId: 'ex-us',
            exchangeName: 'NASDAQ',
          },
        ],
      ]),
    );

    await h.worker.run('sess-1');

    const update = firstUpdateArg(h.importSession.updateMany);
    expect(update.where.status).toBe(ImportSessionStatus.VALIDATING); // conditional claim
    expect(update.data.status).toBe(ImportSessionStatus.AWAITING_CONFIRMATION);
    expect(update.data.totalRows).toBe(1);
    expect(update.data.errorCount).toBe(0);
    // The stored CSV is dropped once validation is done.
    expect(h.importSessionUpload.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: 'sess-1' },
    });
  });

  it('flips a content error (missing required column) to VALIDATION_FAILED, no resolve', async () => {
    const h = makeWorker();
    h.importSession.findUnique.mockResolvedValue(VALIDATING_SESSION);
    h.importSessionUpload.findUnique.mockResolvedValue({
      csvText: 'date,symbol,quantity\n2024-01-15,AAPL,10\n', // no price column
    });

    await h.worker.run('sess-1');

    expect(h.resolve).not.toHaveBeenCalled();
    const update = firstUpdateArg(h.importSession.updateMany);
    expect(update.data.status).toBe(ImportSessionStatus.VALIDATION_FAILED);
    expect(update.data.failureReason).toBe('MISSING_REQUIRED_COLUMN');
  });

  it('maps a resolution rate-limit TIMEOUT to a retryable VALIDATION_TIMED_OUT', async () => {
    const h = makeWorker();
    h.importSession.findUnique.mockResolvedValue(VALIDATING_SESSION);
    h.importSessionUpload.findUnique.mockResolvedValue({
      csvText: ONE_ROW_CSV,
    });
    h.resolve.mockRejectedValue(
      new ServiceUnavailableException({
        errorCode: 'FINNHUB_RATE_LIMITED_TIMEOUT',
      }),
    );

    await h.worker.run('sess-1');

    const update = firstUpdateArg(h.importSession.updateMany);
    expect(update.data.status).toBe(ImportSessionStatus.VALIDATION_FAILED);
    expect(update.data.failureReason).toBe(
      ImportValidationFailure.VALIDATION_TIMED_OUT,
    );
  });

  it('classifies a non-rate-limit provider error as a generic VALIDATION_FAILED', async () => {
    const h = makeWorker();
    h.importSession.findUnique.mockResolvedValue(VALIDATING_SESSION);
    h.importSessionUpload.findUnique.mockResolvedValue({
      csvText: ONE_ROW_CSV,
    });
    h.resolve.mockRejectedValue(new Error('Finnhub API error: 503'));

    await h.worker.run('sess-1');

    const update = firstUpdateArg(h.importSession.updateMany);
    expect(update.data.status).toBe(ImportSessionStatus.VALIDATION_FAILED);
    expect(update.data.failureReason).toBe(
      ImportValidationFailure.VALIDATION_FAILED,
    );
  });

  it('no-ops when the stored upload is gone (discarded between create and run)', async () => {
    const h = makeWorker();
    h.importSession.findUnique.mockResolvedValue(VALIDATING_SESSION);
    h.importSessionUpload.findUnique.mockResolvedValue(null);

    await h.worker.run('sess-1');

    expect(h.resolve).not.toHaveBeenCalled();
    expect(h.importSession.updateMany).not.toHaveBeenCalled();
  });

  it('does nothing when the session is no longer VALIDATING', async () => {
    const h = makeWorker();
    h.importSession.findUnique.mockResolvedValue({
      ...VALIDATING_SESSION,
      status: ImportSessionStatus.DISCARDED,
    });
    await h.worker.run('sess-1');
    expect(h.importSessionUpload.findUnique).not.toHaveBeenCalled();
    expect(h.importSession.updateMany).not.toHaveBeenCalled();
  });

  it('does not overwrite the status when the conditional claim finds no VALIDATING row (discarded mid-run)', async () => {
    const h = makeWorker();
    h.importSession.findUnique.mockResolvedValue(VALIDATING_SESSION);
    h.importSessionUpload.findUnique.mockResolvedValue({
      csvText: ONE_ROW_CSV,
    });
    h.resolve.mockResolvedValue(new Map());
    // The session was discarded after resolution → claim updates 0 rows.
    h.importSession.updateMany.mockResolvedValue({ count: 0 });

    await h.worker.run('sess-1');

    // No CSV delete on a lost claim (discard already cleaned it up).
    expect(h.importSessionUpload.deleteMany).not.toHaveBeenCalled();
  });
});

describe('collectSymbolGroups', () => {
  it('dedupes by (symbol, assetType, currency) and counts rows', () => {
    const rows = [
      cleanRow({ rowNumber: 1 }),
      cleanRow({ rowNumber: 2 }),
      cleanRow({ rowNumber: 3, symbol: 'MSFT' }),
      cleanRow({ rowNumber: 4, symbol: 'AAPL', currency: 'JPY' }),
    ];
    const groups = collectSymbolGroups(rows);
    expect(groups).toContainEqual({
      symbol: 'AAPL',
      assetType: 'STOCK',
      currency: 'USD',
      rowCount: 2,
    });
    expect(groups).toContainEqual({
      symbol: 'MSFT',
      assetType: 'STOCK',
      currency: 'USD',
      rowCount: 1,
    });
    expect(groups).toContainEqual({
      symbol: 'AAPL',
      assetType: 'STOCK',
      currency: 'JPY',
      rowCount: 1,
    });
  });

  it('skips rows missing any of the three identity fields', () => {
    const rows = [
      cleanRow({ symbol: null }),
      cleanRow({ assetType: null }),
      cleanRow({ currency: null }),
    ];
    expect(collectSymbolGroups(rows)).toEqual([]);
  });
});

describe('applyResolutionErrors', () => {
  it('pushes an unresolved symbol error onto every row in its group', () => {
    const rows = [cleanRow({ rowNumber: 1 }), cleanRow({ rowNumber: 2 })];
    const symbolMap = new Map<string, StagedImportSymbol>([
      [
        symbolGroupKey('AAPL', 'STOCK', 'USD'),
        {
          symbol: 'AAPL',
          assetType: 'STOCK',
          currency: 'USD',
          rowCount: 2,
          action: null,
          error: ImportResolutionError.INVALID_STOCK_SYMBOL,
        },
      ],
    ]);

    applyResolutionErrors(rows, symbolMap);
    for (const row of rows) {
      expect(row.errors).toContainEqual({
        code: ImportResolutionError.INVALID_STOCK_SYMBOL,
        field: 'symbol',
        value: 'AAPL',
      });
    }
  });

  it('leaves rows untouched when the symbol resolved cleanly', () => {
    const rows = [cleanRow({})];
    const symbolMap = new Map<string, StagedImportSymbol>([
      [
        symbolGroupKey('AAPL', 'STOCK', 'USD'),
        {
          symbol: 'AAPL',
          assetType: 'STOCK',
          currency: 'USD',
          rowCount: 1,
          action: 'CREATE',
          canonicalSymbol: 'AAPL',
          exchangeId: 'ex-us',
          exchangeName: 'NASDAQ',
        },
      ],
    ]);

    applyResolutionErrors(rows, symbolMap);
    expect(rows[0].errors).toEqual([]);
  });
});

describe('applyValidRowCounts', () => {
  it('counts only clean rows per group, zeroing a group whose rows all failed', () => {
    const rows: StagedImportRow[] = [
      // AAPL: one clean + one failed -> validRowCount 1
      cleanRow({ rowNumber: 1, symbol: 'AAPL' }),
      cleanRow({
        rowNumber: 2,
        symbol: 'AAPL',
        errors: [{ code: 'MISSING_QUANTITY', field: 'quantity' }],
      }),
      // MSFT: only a failed row -> validRowCount 0 (resolves, but imports nothing)
      cleanRow({
        rowNumber: 3,
        symbol: 'MSFT',
        errors: [{ code: 'NEGATIVE_PRICE', field: 'price' }],
      }),
    ];
    const symbolMap = new Map<string, StagedImportSymbol>([
      [
        symbolGroupKey('AAPL', 'STOCK', 'USD'),
        {
          symbol: 'AAPL',
          assetType: 'STOCK',
          currency: 'USD',
          rowCount: 2,
          action: 'CREATE',
        },
      ],
      [
        symbolGroupKey('MSFT', 'STOCK', 'USD'),
        {
          symbol: 'MSFT',
          assetType: 'STOCK',
          currency: 'USD',
          rowCount: 1,
          action: 'CREATE',
        },
      ],
    ]);

    applyValidRowCounts(rows, symbolMap);

    expect(
      symbolMap.get(symbolGroupKey('AAPL', 'STOCK', 'USD'))?.validRowCount,
    ).toBe(1);
    expect(
      symbolMap.get(symbolGroupKey('MSFT', 'STOCK', 'USD'))?.validRowCount,
    ).toBe(0);
  });
});
