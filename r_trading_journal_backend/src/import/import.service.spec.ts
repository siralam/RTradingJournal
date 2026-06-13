import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ImportPositionMatching, ImportSessionStatus } from '@prisma/client';
import {
  ImportService,
  collectSymbolGroups,
  applyResolutionErrors,
  buildPreviewRows,
} from './import.service';
import { PREVIEW_ROW_LIMIT } from './import.constants';
import {
  ImportSymbolResolver,
  symbolGroupKey,
} from './import-symbol-resolver.service';
import { ImportCommitService } from './import-commit.service';
import { ImportResolutionError } from './import.constants';
import type {
  StagedImportRow,
  StagedImportSymbol,
} from './parsing/import-row.types';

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

interface ImportSessionDelegate {
  create: jest.Mock;
  findUnique: jest.Mock;
  findFirst: jest.Mock;
  updateMany: jest.Mock;
}

function makeService() {
  const importSession: ImportSessionDelegate = {
    create: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    updateMany: jest.fn(),
  };
  const prisma = {
    importSession,
  } as unknown as ConstructorParameters<typeof ImportService>[0];

  const getDefaultPortfolioId = jest.fn().mockResolvedValue('pf-1');
  const portfolio = {
    getDefaultPortfolioId,
  } as unknown as ConstructorParameters<typeof ImportService>[1];

  const resolve = jest.fn();
  const resolver = { resolve } as unknown as ImportSymbolResolver;

  const committerRun = jest.fn().mockResolvedValue(undefined);
  const committer = {
    run: committerRun,
  } as unknown as ImportCommitService;

  // create echoes the data back with an id/timestamps so toResponseDto works.
  importSession.create.mockImplementation(
    ({ data }: { data: Record<string, unknown> }) => ({
      id: 'sess-1',
      committedCount: null,
      failureReason: null,
      createdAt: new Date('2026-06-13T00:00:00Z'),
      expiresAt: new Date('2026-06-20T00:00:00Z'),
      ...data,
    }),
  );

  const service = new ImportService(prisma, portfolio, resolver, committer);
  return {
    service,
    importSession,
    resolve,
    getDefaultPortfolioId,
    committerRun,
  };
}

const HEADER = 'date,symbol,quantity,price\n';

describe('ImportService.createCsvImport', () => {
  it('stages a clean upload with errorCount 0', async () => {
    const h = makeService();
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

    const preview = await h.service.createCsvImport('user-1', {
      csvText: `${HEADER}2024-01-15,AAPL,10,150\n`,
      timezone: 'Asia/Tokyo',
      positionMatching: ImportPositionMatching.CREATE_NEW,
    });

    expect(preview.totalRows).toBe(1);
    expect(preview.errorCount).toBe(0);
    expect(preview.status).toBe(ImportSessionStatus.AWAITING_CONFIRMATION);
    expect(preview.timezone).toBe('Asia/Tokyo');
    expect(preview.committedCount).toBeNull();
    expect(preview.rows[0].date).toBe('2024-01-15T03:00:00.000Z'); // noon JST
  });

  it('counts a resolution failure toward errorCount', async () => {
    const h = makeService();
    h.resolve.mockResolvedValue(
      new Map<string, StagedImportSymbol>([
        [
          symbolGroupKey('AAPL', 'STOCK', 'USD'),
          {
            symbol: 'AAPL',
            assetType: 'STOCK',
            currency: 'USD',
            rowCount: 1,
            action: null,
            error: ImportResolutionError.INVALID_STOCK_SYMBOL,
          },
        ],
      ]),
    );

    const preview = await h.service.createCsvImport('user-1', {
      csvText: `${HEADER}2024-01-15,AAPL,10,150\n`,
      timezone: 'UTC',
      positionMatching: ImportPositionMatching.CREATE_NEW,
    });

    expect(preview.errorCount).toBe(1);
    expect(preview.rows[0].errors[0].code).toBe(
      ImportResolutionError.INVALID_STOCK_SYMBOL,
    );
  });

  it('maps a file-level failure to 400 and creates no session', async () => {
    const h = makeService();
    await expect(
      h.service.createCsvImport('user-1', {
        csvText: 'date,symbol,quantity\n2024-01-15,AAPL,10\n', // missing price column
        timezone: 'UTC',
        positionMatching: ImportPositionMatching.CREATE_NEW,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.importSession.create).not.toHaveBeenCalled();
  });

  it('maps too-many-rows to 413', async () => {
    const h = makeService();
    const body = Array.from(
      { length: 20001 },
      () => '2024-01-15,AAPL,10,150',
    ).join('\n');
    await expect(
      h.service.createCsvImport('user-1', {
        csvText: HEADER + body,
        timezone: 'UTC',
        positionMatching: ImportPositionMatching.CREATE_NEW,
      }),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
  });
});

describe('ImportService session lifecycle', () => {
  it('getById 404s a session owned by someone else', async () => {
    const h = makeService();
    h.importSession.findUnique.mockResolvedValue({
      id: 'sess-1',
      userId: 'other-user',
    });
    await expect(h.service.getById('user-1', 'sess-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('discard transitions AWAITING_CONFIRMATION → DISCARDED', async () => {
    const h = makeService();
    h.importSession.findUnique.mockResolvedValue({
      id: 'sess-1',
      userId: 'user-1',
      status: ImportSessionStatus.AWAITING_CONFIRMATION,
    });
    h.importSession.updateMany.mockResolvedValue({ count: 1 });
    await expect(
      h.service.discard('user-1', 'sess-1'),
    ).resolves.toBeUndefined();
  });

  it('discard 409s when the session is no longer discardable', async () => {
    const h = makeService();
    h.importSession.findUnique.mockResolvedValue({
      id: 'sess-1',
      userId: 'user-1',
      status: ImportSessionStatus.COMMITTED,
    });
    h.importSession.updateMany.mockResolvedValue({ count: 0 });
    await expect(h.service.discard('user-1', 'sess-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('getLatest returns null when no actionable session exists', async () => {
    const h = makeService();
    h.importSession.findFirst.mockResolvedValue(null);
    await expect(h.service.getLatest('user-1')).resolves.toEqual({
      session: null,
    });
  });
});

describe('ImportService.requestCommit', () => {
  it('claims AWAITING_CONFIRMATION → COMMITTING and kicks off the worker', async () => {
    const h = makeService();
    h.importSession.findUnique
      .mockResolvedValueOnce({
        id: 'sess-1',
        userId: 'user-1',
        totalRows: 5,
        errorCount: 2, // some failed — still committable (skipped)
        status: ImportSessionStatus.AWAITING_CONFIRMATION,
      })
      .mockResolvedValueOnce({
        id: 'sess-1',
        userId: 'user-1',
        totalRows: 5,
        errorCount: 2,
        status: ImportSessionStatus.COMMITTING,
        source: 'CSV',
        timezone: 'UTC',
        positionMatching: ImportPositionMatching.CREATE_NEW,
        committedCount: null,
        failureReason: null,
        rows: [],
        symbols: [],
        createdAt: new Date('2026-06-13T00:00:00Z'),
        expiresAt: new Date('2026-06-20T00:00:00Z'),
      });
    h.importSession.updateMany.mockResolvedValue({ count: 1 });

    const preview = await h.service.requestCommit('user-1', 'sess-1');
    expect(preview.status).toBe(ImportSessionStatus.COMMITTING);
    expect(h.committerRun).toHaveBeenCalledWith('sess-1');
  });

  it('rejects with 422 when NO rows are valid (all failed)', async () => {
    const h = makeService();
    h.importSession.findUnique.mockResolvedValue({
      id: 'sess-1',
      userId: 'user-1',
      totalRows: 2,
      errorCount: 2, // every row failed → nothing to commit
      status: ImportSessionStatus.AWAITING_CONFIRMATION,
    });
    await expect(
      h.service.requestCommit('user-1', 'sess-1'),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(h.importSession.updateMany).not.toHaveBeenCalled();
    expect(h.committerRun).not.toHaveBeenCalled();
  });

  it('rejects with 409 when the session is no longer committable', async () => {
    const h = makeService();
    h.importSession.findUnique.mockResolvedValue({
      id: 'sess-1',
      userId: 'user-1',
      totalRows: 1,
      errorCount: 0,
      status: ImportSessionStatus.COMMITTING,
    });
    h.importSession.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      h.service.requestCommit('user-1', 'sess-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.committerRun).not.toHaveBeenCalled();
  });
});

describe('buildPreviewRows', () => {
  const failed = (n: number) =>
    cleanRow({
      rowNumber: n,
      errors: [{ code: 'INVALID_PRICE', field: 'price', value: '-1' }],
    });

  it('returns all rows unchanged when under the cap', () => {
    const rows = [cleanRow({ rowNumber: 1 }), failed(2)];
    expect(buildPreviewRows(rows)).toHaveLength(2);
  });

  it('caps at the limit, pinning failed rows first then filling with valid', () => {
    // 10 failed + many valid, total over the cap.
    const failedRows = Array.from({ length: 10 }, (_, i) => failed(i + 1));
    const validRows = Array.from({ length: PREVIEW_ROW_LIMIT }, (_, i) =>
      cleanRow({ rowNumber: 1000 + i }),
    );
    const preview = buildPreviewRows([...validRows, ...failedRows]);

    expect(preview).toHaveLength(PREVIEW_ROW_LIMIT);
    // First 10 are the failed rows (pinned), regardless of original position.
    expect(preview.slice(0, 10).every((r) => r.errors.length > 0)).toBe(true);
    expect(preview.slice(10).every((r) => r.errors.length === 0)).toBe(true);
  });

  it('shows only failed rows when failures alone exceed the cap', () => {
    const failedRows = Array.from({ length: PREVIEW_ROW_LIMIT + 50 }, (_, i) =>
      failed(i + 1),
    );
    const preview = buildPreviewRows(failedRows);
    expect(preview).toHaveLength(PREVIEW_ROW_LIMIT);
    expect(preview.every((r) => r.errors.length > 0)).toBe(true);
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
    // Same symbol, different currency = a distinct group (currency is immutable).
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
