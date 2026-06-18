import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ImportSessionStatus, ImportSource } from '@prisma/client';
import { ImportAiService } from './import-ai.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { PortfolioService } from '../../portfolio/portfolio.service';
import type { LlmService } from '../../llm/llm.service';
import type { LlmChatInput, LlmChatResult } from '../../llm/llm.types';
import type {
  AiChatUploadInput,
  AiUploadedFile,
} from './import-ai-chat.reader';
import { AI_IMPORT_MAX_HISTORY_MESSAGES } from './import-ai.constants';

const MODEL = 'deepseek/deepseek-v4-flash';

function csvFile(filename: string, content: string): AiUploadedFile {
  return { filename, kind: 'csv', buffer: Buffer.from(content, 'utf8') };
}

function reply(content: string): LlmChatResult {
  return { model: MODEL, content, finishReason: 'stop', usage: null };
}

/** A session row as the SESSION_VIEW_SELECT shape (+ userId/source for guards). */
function sessionRow(
  over: Partial<{
    id: string;
    userId: string;
    source: ImportSource;
    status: ImportSessionStatus;
    chatFiles: { filename: string; bytes: number }[];
    chatMessages: { role: string; content: string }[];
  }> = {},
) {
  return {
    id: over.id ?? 'sess-1',
    userId: over.userId ?? 'user-1',
    source: over.source ?? ImportSource.AI,
    status: over.status ?? ImportSessionStatus.AI_CHATTING,
    createdAt: new Date('2026-06-19T08:00:00.000Z'),
    expiresAt: new Date('2026-06-26T08:00:00.000Z'),
    chatFiles: over.chatFiles ?? [{ filename: 'trades.csv', bytes: 20 }],
    chatMessages: over.chatMessages ?? [
      { role: 'user', content: 'q' },
      { role: 'assistant', content: 'a' },
    ],
  };
}

describe('ImportAiService', () => {
  let service: ImportAiService;
  const prisma = {
    importSession: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    importChatMessage: {
      count: jest.fn(),
      findMany: jest.fn(),
      createMany: jest.fn(),
    },
    importChatFile: { findMany: jest.fn() },
    userSettings: { findUnique: jest.fn() },
    $executeRaw: jest.fn(),
    $transaction: jest.fn(),
  };
  const portfolio = { getDefaultPortfolioId: jest.fn() };
  const llm = { getDefaultModelId: jest.fn(), chat: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    portfolio.getDefaultPortfolioId.mockResolvedValue('pf-1');
    prisma.userSettings.findUnique.mockResolvedValue({
      timezone: 'Asia/Tokyo',
    });
    // appendMessage serializes the seq insert in a $transaction + advisory lock —
    // run the callback with the same mock client.
    prisma.$transaction.mockImplementation(
      (cb: (tx: typeof prisma) => unknown) => cb(prisma),
    );
    llm.getDefaultModelId.mockReturnValue(MODEL);
    service = new ImportAiService(
      prisma as unknown as PrismaService,
      portfolio as unknown as PortfolioService,
      llm as unknown as LlmService,
    );
  });

  describe('createSession', () => {
    const input: AiChatUploadInput = {
      files: [csvFile('trades.csv', 'date,symbol\n2024-01-01,AAPL')],
      message: 'how many rows?',
    };

    it('pre-checks single-WIP, runs the opening turn, and persists source=AI / AI_CHATTING', async () => {
      prisma.importSession.findFirst.mockResolvedValue(null);
      llm.chat.mockResolvedValue(reply('There are 2 rows.'));
      prisma.importSession.create.mockResolvedValue(sessionRow());

      const view = await service.createSession('user-1', input);

      expect(view.files).toEqual([{ filename: 'trades.csv', bytes: 20 }]);
      expect(view.messages).toEqual([
        { role: 'user', content: 'q' },
        { role: 'assistant', content: 'a' },
      ]);

      // The model saw a system message with the file text + the user question.
      const [, req] = llm.chat.mock.calls[0] as [string, LlmChatInput];
      expect(req.messages[0].role).toBe('system');
      expect(req.messages[0].content).toContain('2024-01-01,AAPL');
      expect(req.messages.at(-1)).toEqual({
        role: 'user',
        content: 'how many rows?',
      });

      // Persisted with the right source/status + the file text + both turns.
      const createCalls = prisma.importSession.create.mock.calls as [
        {
          data: {
            source: ImportSource;
            status: ImportSessionStatus;
            chatFiles: { create: { text: string; seq: number }[] };
            chatMessages: { create: { role: string; seq: number }[] };
          };
        },
      ][];
      const createArg = createCalls[0][0];
      expect(createArg.data.source).toBe(ImportSource.AI);
      expect(createArg.data.status).toBe(ImportSessionStatus.AI_CHATTING);
      expect(createArg.data.chatFiles.create[0].text).toContain('AAPL');
      expect(createArg.data.chatMessages.create.map((m) => m.role)).toEqual([
        'user',
        'assistant',
      ]);
    });

    it('rejects (409) BEFORE the paid model call when a WIP session exists', async () => {
      prisma.importSession.findFirst.mockResolvedValue({ id: 'other' });
      await expect(
        service.createSession('user-1', input),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(llm.chat).not.toHaveBeenCalled();
      expect(prisma.importSession.create).not.toHaveBeenCalled();
    });

    it('maps a create-time unique violation (race) to 409', async () => {
      prisma.importSession.findFirst.mockResolvedValue(null);
      llm.chat.mockResolvedValue(reply('hi'));
      prisma.importSession.create.mockRejectedValue(
        Object.assign(new Error('unique'), { code: 'P2002' }),
      );
      await expect(
        service.createSession('user-1', input),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects an empty file (conversion error) without persisting or calling the model', async () => {
      prisma.importSession.findFirst.mockResolvedValue(null);
      const empty: AiChatUploadInput = {
        files: [{ filename: 'e.csv', kind: 'csv', buffer: Buffer.alloc(0) }],
        message: 'hi',
      };
      await expect(
        service.createSession('user-1', empty),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(llm.chat).not.toHaveBeenCalled();
      expect(prisma.importSession.create).not.toHaveBeenCalled();
    });
  });

  describe('appendMessage', () => {
    beforeEach(() => {
      prisma.importSession.findUnique.mockResolvedValue(sessionRow());
      prisma.importChatFile.findMany.mockResolvedValue([
        { filename: 'trades.csv', text: 'col\n1' },
      ]);
      prisma.importChatMessage.findMany.mockResolvedValue([
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
      ]);
      prisma.importChatMessage.count.mockResolvedValue(2);
      llm.chat.mockResolvedValue(reply('follow-up answer'));
    });

    it('threads stored files + history, then persists the user+assistant pair at the next seq', async () => {
      await service.appendMessage('user-1', 'sess-1', '  any dividends?  ');

      const [, req] = llm.chat.mock.calls[0] as [string, LlmChatInput];
      expect(req.messages.map((m) => m.role)).toEqual([
        'system',
        'user',
        'assistant',
        'user',
      ]);
      expect(req.messages[0].content).toContain('col\n1');
      expect(req.messages.at(-1)).toEqual({
        role: 'user',
        content: 'any dividends?',
      });

      const createManyCalls = prisma.importChatMessage.createMany.mock
        .calls as [
        {
          data: {
            sessionId: string;
            role: string;
            content: string;
            seq: number;
          }[];
        },
      ][];
      const createArg = createManyCalls[0][0];
      expect(createArg.data).toEqual([
        {
          sessionId: 'sess-1',
          role: 'user',
          content: 'any dividends?',
          seq: 2,
        },
        {
          sessionId: 'sess-1',
          role: 'assistant',
          content: 'follow-up answer',
          seq: 3,
        },
      ]);
    });

    it('404s when the session is not owned / not an active AI session', async () => {
      prisma.importSession.findUnique.mockResolvedValue(
        sessionRow({ userId: 'someone-else' }),
      );
      await expect(
        service.appendMessage('user-1', 'sess-1', 'hi'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(llm.chat).not.toHaveBeenCalled();
    });

    it('409s when the conversation is already at the message cap', async () => {
      prisma.importChatMessage.count.mockResolvedValue(
        AI_IMPORT_MAX_HISTORY_MESSAGES,
      );
      await expect(
        service.appendMessage('user-1', 'sess-1', 'hi'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(llm.chat).not.toHaveBeenCalled();
    });

    it('400s on an empty message', async () => {
      await expect(
        service.appendMessage('user-1', 'sess-1', '   '),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('getSession', () => {
    it('returns the view for an owned AI session', async () => {
      prisma.importSession.findUnique.mockResolvedValue(sessionRow());
      const view = await service.getSession('user-1', 'sess-1');
      expect(view.id).toBe('sess-1');
      expect(view.files).toHaveLength(1);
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
