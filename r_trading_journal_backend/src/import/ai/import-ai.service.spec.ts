import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import {
  ImportPositionMatching,
  ImportSessionStatus,
  ImportSource,
} from '@prisma/client';
import { ImportAiService } from './import-ai.service';
import type { ImportAiExtractionService } from './import-ai-extraction.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { PortfolioService } from '../../portfolio/portfolio.service';
import {
  aiUsageCapReachedException,
  type AiUsageService,
} from '../../entitlements/ai-usage.service';
import type {
  AiChatUploadInput,
  AiUploadedFile,
} from './import-ai-chat.reader';
import {
  AI_IMPORT_MAX_HISTORY_MESSAGES,
  AiImportChatError,
} from './import-ai.constants';

function csvFile(filename: string, content: string): AiUploadedFile {
  return { filename, kind: 'csv', buffer: Buffer.from(content, 'utf8') };
}

function makeInput(over: Partial<AiChatUploadInput> = {}): AiChatUploadInput {
  return {
    files: over.files ?? [
      csvFile('trades.csv', 'date,symbol\n2024-01-01,AAPL'),
    ],
    message: over.message ?? 'import my trades',
    timezone: over.timezone ?? 'Asia/Tokyo',
    positionMatching: over.positionMatching ?? ImportPositionMatching.MERGE,
  };
}

/** A full session row (the SUPERSET include shape) — all preview columns the
 * shared `toResponseDto` reads, + userId/source for guards, + the chat relations. */
function sessionRow(
  over: Partial<{
    id: string;
    userId: string;
    source: ImportSource;
    status: ImportSessionStatus;
    totalRows: number | null;
    chatFiles: { filename: string; bytes: number }[];
    chatMessages: { role: string; content: string }[];
  }> = {},
) {
  return {
    id: over.id ?? 'sess-1',
    userId: over.userId ?? 'user-1',
    source: over.source ?? ImportSource.AI,
    status: over.status ?? ImportSessionStatus.AI_CHATTING,
    timezone: 'Asia/Tokyo',
    positionMatching: ImportPositionMatching.MERGE,
    totalRows: over.totalRows ?? null,
    errorCount: null,
    committedCount: null,
    failureReason: null,
    rows: [],
    symbols: [],
    ignoredColumns: [],
    createdAt: new Date('2026-06-21T08:00:00.000Z'),
    expiresAt: new Date('2026-06-28T08:00:00.000Z'),
    chatFiles: over.chatFiles ?? [{ filename: 'trades.csv', bytes: 20 }],
    chatMessages: over.chatMessages ?? [{ role: 'user', content: 'q' }],
  };
}

describe('ImportAiService', () => {
  let service: ImportAiService;
  const prisma = {
    importSession: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    importChatMessage: {
      count: jest.fn(),
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  const portfolio = { getDefaultPortfolioId: jest.fn() };
  const extraction = { run: jest.fn() };
  const aiUsage = { assertWithinCap: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    portfolio.getDefaultPortfolioId.mockResolvedValue('pf-1');
    // The atomic claim+persist runs in a $transaction with the same mock client.
    prisma.$transaction.mockImplementation(
      (cb: (tx: typeof prisma) => unknown) => cb(prisma),
    );
    extraction.run.mockResolvedValue(undefined);
    aiUsage.assertWithinCap.mockResolvedValue(undefined);
    service = new ImportAiService(
      prisma as unknown as PrismaService,
      portfolio as unknown as PortfolioService,
      extraction as unknown as ImportAiExtractionService,
      aiUsage as unknown as AiUsageService,
    );
  });

  describe('createSession', () => {
    it('persists source=AI / AI_EXTRACTING with ONLY the user turn, then fires the worker', async () => {
      prisma.importSession.findFirst.mockResolvedValue(null);
      prisma.importSession.create.mockResolvedValue(
        sessionRow({ status: ImportSessionStatus.AI_EXTRACTING }),
      );

      const view = await service.createSession('user-1', makeInput());

      expect(view.files).toEqual([{ filename: 'trades.csv', bytes: 20 }]);

      const createArg = (
        prisma.importSession.create.mock.calls as [
          {
            data: {
              source: ImportSource;
              status: ImportSessionStatus;
              positionMatching: ImportPositionMatching;
              chatFiles: { create: { text: string; seq: number }[] };
              chatMessages: { create: { role: string; seq: number }[] };
            };
          },
        ][]
      )[0][0];
      expect(createArg.data.source).toBe(ImportSource.AI);
      expect(createArg.data.status).toBe(ImportSessionStatus.AI_EXTRACTING);
      expect(createArg.data.positionMatching).toBe(
        ImportPositionMatching.MERGE,
      );
      expect(createArg.data.chatFiles.create[0].text).toContain('AAPL');
      // ONLY the user turn — the assistant bubble is appended by the worker.
      expect(createArg.data.chatMessages.create.map((m) => m.role)).toEqual([
        'user',
      ]);

      // Fire-and-forget extraction was kicked off for the new session.
      expect(extraction.run).toHaveBeenCalledWith('sess-1');
    });

    it('rejects (409) BEFORE converting files when a WIP session exists', async () => {
      prisma.importSession.findFirst.mockResolvedValue({ id: 'other' });
      await expect(
        service.createSession('user-1', makeInput()),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.importSession.create).not.toHaveBeenCalled();
      expect(extraction.run).not.toHaveBeenCalled();
    });

    it('maps a create-time unique violation (race) to 409', async () => {
      prisma.importSession.findFirst.mockResolvedValue(null);
      prisma.importSession.create.mockRejectedValue(
        Object.assign(new Error('unique'), { code: 'P2002' }),
      );
      await expect(
        service.createSession('user-1', makeInput()),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(extraction.run).not.toHaveBeenCalled();
    });

    it('400s on an invalid timezone without persisting or firing the worker', async () => {
      prisma.importSession.findFirst.mockResolvedValue(null);
      await expect(
        service.createSession('user-1', makeInput({ timezone: 'Not/AZone' })),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.importSession.create).not.toHaveBeenCalled();
      expect(extraction.run).not.toHaveBeenCalled();
    });

    it('rejects an empty file (conversion error) without persisting or firing', async () => {
      prisma.importSession.findFirst.mockResolvedValue(null);
      const empty = makeInput({
        files: [{ filename: 'e.csv', kind: 'csv', buffer: Buffer.alloc(0) }],
      });
      await expect(
        service.createSession('user-1', empty),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.importSession.create).not.toHaveBeenCalled();
      expect(extraction.run).not.toHaveBeenCalled();
    });

    it('blocks with 429 when the monthly AI cap is reached (no session created)', async () => {
      aiUsage.assertWithinCap.mockRejectedValueOnce(
        aiUsageCapReachedException(),
      );
      await expect(
        service.createSession('user-1', makeInput()),
      ).rejects.toBeInstanceOf(HttpException);
      expect(prisma.importSession.findFirst).not.toHaveBeenCalled();
      expect(prisma.importSession.create).not.toHaveBeenCalled();
      expect(extraction.run).not.toHaveBeenCalled();
    });
  });

  describe('appendMessage', () => {
    beforeEach(() => {
      prisma.importSession.findUnique.mockResolvedValue(sessionRow());
      prisma.importChatMessage.count.mockResolvedValue(2);
      prisma.importSession.updateMany.mockResolvedValue({ count: 1 });
    });

    it('claims AI_CHATTING/AWAITING → AI_EXTRACTING, persists the user turn at the next seq, fires the worker', async () => {
      // getSession (returned at the end) reads the post-claim session.
      prisma.importSession.findUnique
        .mockResolvedValueOnce(sessionRow()) // ownership/claimability check
        .mockResolvedValueOnce(
          sessionRow({ status: ImportSessionStatus.AI_EXTRACTING }),
        ); // final getSession

      await service.appendMessage(
        'user-1',
        'sess-1',
        '  treat column 3 as fees  ',
      );

      const claimArg = (
        prisma.importSession.updateMany.mock.calls as [
          {
            where: { status: { in: ImportSessionStatus[] } };
            data: { status: ImportSessionStatus };
          },
        ][]
      )[0][0];
      expect(claimArg.where.status.in).toEqual([
        ImportSessionStatus.AI_CHATTING,
        ImportSessionStatus.AWAITING_CONFIRMATION,
      ]);
      expect(claimArg.data.status).toBe(ImportSessionStatus.AI_EXTRACTING);

      const msgArg = (
        prisma.importChatMessage.create.mock.calls as [
          { data: { role: string; content: string; seq: number } },
        ][]
      )[0][0];
      expect(msgArg.data).toEqual({
        sessionId: 'sess-1',
        role: 'user',
        content: 'treat column 3 as fees',
        seq: 2,
      });
      expect(extraction.run).toHaveBeenCalledWith('sess-1');
    });

    it('blocks an owned, claimable session with 429 when the cap is reached', async () => {
      prisma.importSession.findUnique.mockResolvedValue(sessionRow()); // owned + claimable
      aiUsage.assertWithinCap.mockRejectedValueOnce(
        aiUsageCapReachedException(),
      );
      await expect(
        service.appendMessage('user-1', 'sess-1', 'more'),
      ).rejects.toBeInstanceOf(HttpException);
      expect(prisma.importChatMessage.count).not.toHaveBeenCalled();
      expect(extraction.run).not.toHaveBeenCalled();
    });

    it('404s a non-owned session BEFORE the cap check (obscurity ordering)', async () => {
      prisma.importSession.findUnique.mockResolvedValue(
        sessionRow({ userId: 'someone-else' }),
      );
      // assertWithinCap must NOT be reached — ownership 404 comes first.
      await expect(
        service.appendMessage('user-1', 'sess-1', 'more'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(aiUsage.assertWithinCap).not.toHaveBeenCalled();
    });

    it('409s (EXTRACTION_IN_PROGRESS) when a turn is already in flight', async () => {
      prisma.importSession.findUnique.mockResolvedValue(
        sessionRow({ status: ImportSessionStatus.AI_EXTRACTING }),
      );
      await expect(
        service.appendMessage('user-1', 'sess-1', 'hi'),
      ).rejects.toMatchObject({
        response: { errorCode: AiImportChatError.EXTRACTION_IN_PROGRESS },
      });
      expect(prisma.importSession.updateMany).not.toHaveBeenCalled();
      expect(extraction.run).not.toHaveBeenCalled();
    });

    it('409s when the claim loses to a concurrent REFINE (re-read shows AI_EXTRACTING)', async () => {
      prisma.importSession.findUnique
        .mockResolvedValueOnce(sessionRow()) // pre-check: claimable
        .mockResolvedValueOnce(
          sessionRow({ status: ImportSessionStatus.AI_EXTRACTING }),
        ); // post-loss re-read: another refine won
      prisma.importSession.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.appendMessage('user-1', 'sess-1', 'hi'),
      ).rejects.toMatchObject({
        response: { errorCode: AiImportChatError.EXTRACTION_IN_PROGRESS },
      });
      expect(extraction.run).not.toHaveBeenCalled();
    });

    it('404s when the claim loses to a concurrent COMMIT/discard (re-read shows COMMITTING)', async () => {
      prisma.importSession.findUnique
        .mockResolvedValueOnce(sessionRow())
        .mockResolvedValueOnce(
          sessionRow({ status: ImportSessionStatus.COMMITTING }),
        );
      prisma.importSession.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.appendMessage('user-1', 'sess-1', 'hi'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(extraction.run).not.toHaveBeenCalled();
    });

    it('404s when the session is not owned / not an AI session', async () => {
      prisma.importSession.findUnique.mockResolvedValue(
        sessionRow({ userId: 'someone-else' }),
      );
      await expect(
        service.appendMessage('user-1', 'sess-1', 'hi'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(extraction.run).not.toHaveBeenCalled();
    });

    it('404s when the AI session is terminal (e.g. COMMITTED)', async () => {
      prisma.importSession.findUnique.mockResolvedValue(
        sessionRow({ status: ImportSessionStatus.COMMITTED }),
      );
      await expect(
        service.appendMessage('user-1', 'sess-1', 'hi'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('409s when the conversation is already at the message cap', async () => {
      prisma.importChatMessage.count.mockResolvedValue(
        AI_IMPORT_MAX_HISTORY_MESSAGES,
      );
      await expect(
        service.appendMessage('user-1', 'sess-1', 'hi'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.importSession.updateMany).not.toHaveBeenCalled();
    });

    it('400s on an empty message', async () => {
      await expect(
        service.appendMessage('user-1', 'sess-1', '   '),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('getSession', () => {
    it('returns a SUPERSET view: chat files/messages + the shared preview fields', async () => {
      prisma.importSession.findUnique.mockResolvedValue(
        sessionRow({ status: ImportSessionStatus.AWAITING_CONFIRMATION }),
      );
      const view = await service.getSession('user-1', 'sess-1');
      expect(view.id).toBe('sess-1');
      expect(view.files).toHaveLength(1);
      expect(view.messages).toHaveLength(1);
      // The preview fields the right-pane ImportReview consumes are present
      // (source=AI, the staged rows/symbols, the matching/timezone).
      expect(view.source).toBe(ImportSource.AI);
      expect(view.positionMatching).toBe(ImportPositionMatching.MERGE);
      expect(view.rows).toEqual([]);
      expect(view.symbols).toEqual([]);
      expect(view.totalRows).toBeNull();
    });

    it('404s for a CSV session or another user', async () => {
      prisma.importSession.findUnique.mockResolvedValue(
        sessionRow({ source: ImportSource.CSV }),
      );
      await expect(
        service.getSession('user-1', 'sess-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
