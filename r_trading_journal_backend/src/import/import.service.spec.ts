import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ImportPositionMatching,
  ImportSessionStatus,
  Prisma,
} from '@prisma/client';
import { ImportService, buildPreviewRows } from './import.service';
import { PREVIEW_ROW_LIMIT } from './import.constants';
import { ImportValidateService } from './import-validate.service';
import { ImportCommitService } from './import-commit.service';
import type { StagedImportRow } from './parsing/import-row.types';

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
  const importSessionUpload = { deleteMany: jest.fn() };
  const importChatFile = { deleteMany: jest.fn() };
  const prisma = {
    importSession,
    importSessionUpload,
    importChatFile,
    // discard runs in a $transaction — invoke the callback with the same client.
    $transaction: jest.fn((cb: (tx: unknown) => unknown) =>
      cb({ importSession, importSessionUpload, importChatFile }),
    ),
  } as unknown as ConstructorParameters<typeof ImportService>[0];

  const getDefaultPortfolioId = jest.fn().mockResolvedValue('pf-1');
  const portfolio = {
    getDefaultPortfolioId,
  } as unknown as ConstructorParameters<typeof ImportService>[1];

  const validatorRun = jest.fn().mockResolvedValue(undefined);
  const validator = { run: validatorRun } as unknown as ImportValidateService;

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
      createdAt: new Date('2026-06-14T00:00:00Z'),
      ...data,
    }),
  );

  const service = new ImportService(prisma, portfolio, validator, committer);
  return {
    service,
    importSession,
    importSessionUpload,
    importChatFile,
    validatorRun,
    committerRun,
    getDefaultPortfolioId,
  };
}

describe('ImportService.createCsvImport', () => {
  const input = {
    csvText: 'date,symbol,quantity,price\n2024-01-15,AAPL,10,150\n',
    timezone: 'Asia/Tokyo',
    positionMatching: ImportPositionMatching.CREATE_NEW,
  };

  it('creates a VALIDATING session, stores the CSV, and fires the validate worker', async () => {
    const h = makeService();

    const dto = await h.service.createCsvImport('user-1', input);

    expect(dto.status).toBe(ImportSessionStatus.VALIDATING);
    // Counts are unknown until validation completes — null, never 0.
    expect(dto.totalRows).toBeNull();
    expect(dto.errorCount).toBeNull();
    expect(dto.rows).toEqual([]);
    expect(dto.symbols).toEqual([]);

    const createCalls = h.importSession.create.mock.calls as [
      { data: { status: string; upload: { create: { csvText: string } } } },
    ][];
    const createArg = createCalls[0][0];
    expect(createArg.data.status).toBe(ImportSessionStatus.VALIDATING);
    expect(createArg.data.upload.create.csvText).toBe(input.csvText);

    expect(h.validatorRun).toHaveBeenCalledWith('sess-1');
  });

  it('rejects an invalid timezone with 400 and creates no session', async () => {
    const h = makeService();
    await expect(
      h.service.createCsvImport('user-1', {
        ...input,
        timezone: 'Not/AZone',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.importSession.create).not.toHaveBeenCalled();
    expect(h.validatorRun).not.toHaveBeenCalled();
  });

  it('maps the single-WIP unique violation (P2002) to 409', async () => {
    const h = makeService();
    h.importSession.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      h.service.createCsvImport('user-1', input),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.validatorRun).not.toHaveBeenCalled();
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

  it('getLatest returns the newest non-terminal session', async () => {
    const h = makeService();
    h.importSession.findFirst.mockResolvedValue({
      id: 'sess-1',
      userId: 'user-1',
      source: 'CSV',
      status: ImportSessionStatus.VALIDATING,
      timezone: 'UTC',
      positionMatching: ImportPositionMatching.MERGE,
      totalRows: null,
      errorCount: null,
      committedCount: null,
      failureReason: null,
      rows: [],
      symbols: [],
      createdAt: new Date('2026-06-14T00:00:00Z'),
      expiresAt: new Date('2026-06-21T00:00:00Z'),
    });
    const { session } = await h.service.getLatest('user-1');
    expect(session?.status).toBe(ImportSessionStatus.VALIDATING);
    // Terminal states are excluded from the lookup.
    const findFirstCalls = h.importSession.findFirst.mock.calls as [
      { where: { status: { notIn: ImportSessionStatus[] } } },
    ][];
    const where = findFirstCalls[0][0];
    expect(where.where.status.notIn).toEqual(
      expect.arrayContaining([
        ImportSessionStatus.COMMITTED,
        ImportSessionStatus.DISCARDED,
      ]),
    );
  });

  it('getLatest returns null when only terminal sessions exist', async () => {
    const h = makeService();
    h.importSession.findFirst.mockResolvedValue(null);
    await expect(h.service.getLatest('user-1')).resolves.toEqual({
      session: null,
    });
  });

  it('discard transitions a VALIDATING session → DISCARDED and drops its CSV', async () => {
    const h = makeService();
    h.importSession.findUnique.mockResolvedValue({
      id: 'sess-1',
      userId: 'user-1',
      status: ImportSessionStatus.VALIDATING,
    });
    h.importSession.updateMany.mockResolvedValue({ count: 1 });
    h.importSessionUpload.deleteMany.mockResolvedValue({ count: 1 });

    await expect(
      h.service.discard('user-1', 'sess-1'),
    ).resolves.toBeUndefined();
    expect(h.importSessionUpload.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: 'sess-1' },
    });
  });

  it('discard 409s when the session is not in a discardable state', async () => {
    const h = makeService();
    h.importSession.findUnique.mockResolvedValue({
      id: 'sess-1',
      userId: 'user-1',
      status: ImportSessionStatus.COMMITTING,
    });
    h.importSession.updateMany.mockResolvedValue({ count: 0 });
    await expect(h.service.discard('user-1', 'sess-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(h.importSessionUpload.deleteMany).not.toHaveBeenCalled();
  });

  it('discard transitions an AI_CHATTING session → DISCARDED and frees its chat files', async () => {
    const h = makeService();
    h.importSession.findUnique.mockResolvedValue({
      id: 'sess-1',
      userId: 'user-1',
      status: ImportSessionStatus.AI_CHATTING,
    });
    h.importSession.updateMany.mockResolvedValue({ count: 1 });
    h.importSessionUpload.deleteMany.mockResolvedValue({ count: 0 });
    h.importChatFile.deleteMany.mockResolvedValue({ count: 2 });

    await expect(
      h.service.discard('user-1', 'sess-1'),
    ).resolves.toBeUndefined();
    expect(h.importChatFile.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: 'sess-1' },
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
        createdAt: new Date('2026-06-14T00:00:00Z'),
        expiresAt: new Date('2026-06-21T00:00:00Z'),
      });
    h.importSession.updateMany.mockResolvedValue({ count: 1 });

    const dto = await h.service.requestCommit('user-1', 'sess-1');
    expect(dto.status).toBe(ImportSessionStatus.COMMITTING);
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
    const failedRows = Array.from({ length: 10 }, (_, i) => failed(i + 1));
    const validRows = Array.from({ length: PREVIEW_ROW_LIMIT }, (_, i) =>
      cleanRow({ rowNumber: 1000 + i }),
    );
    const preview = buildPreviewRows([...validRows, ...failedRows]);

    expect(preview).toHaveLength(PREVIEW_ROW_LIMIT);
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
