import { ImportSessionStatus } from '@prisma/client';
import {
  ImportAiExtractionService,
  isRefusal,
  sanitizeRefusalReason,
  stripCodeFences,
} from './import-ai-extraction.service';
import { AI_IMPORT_MAX_REFUSAL_REASON_CHARS } from './import-ai.constants';
import {
  ImportValidationAborted,
  ImportValidationError,
  type ValidatedImport,
} from '../import-validate.service';
import type { ImportValidateService } from '../import-validate.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { LlmService } from '../../llm/llm.service';
import type { LlmChatResult } from '../../llm/llm.types';
import {
  renderExtractionError,
  renderExtractionNoData,
  renderExtractionRefusal,
  renderExtractionSuccess,
  renderExtractionTruncated,
} from './templates/import-ai-chat.template';

const MODEL = 'deepseek/deepseek-v4-flash';

function reply(content: string, finishReason = 'stop'): LlmChatResult {
  return { model: MODEL, content, finishReason, usage: null };
}

function validated(over: Partial<ValidatedImport> = {}): ValidatedImport {
  return {
    rows: over.rows ?? [],
    symbols: over.symbols ?? [],
    totalRows: over.totalRows ?? 0,
    errorCount: over.errorCount ?? 0,
    ignoredColumns: over.ignoredColumns ?? [],
  };
}

describe('stripCodeFences', () => {
  it('strips a ```csv fenced block', () => {
    expect(stripCodeFences('```csv\ndate,symbol\n1,2\n```')).toBe(
      'date,symbol\n1,2',
    );
  });
  it('strips a bare ``` fence', () => {
    expect(stripCodeFences('```\nhello\n```')).toBe('hello');
  });
  it('passes through unfenced text (trimmed)', () => {
    expect(stripCodeFences('  date,symbol  ')).toBe('date,symbol');
  });
});

describe('isRefusal', () => {
  it('detects the ERROR: sentinel case-insensitively', () => {
    expect(isRefusal('ERROR: prompt injection')).toBe(true);
    expect(isRefusal('error: no data')).toBe(true);
  });
  it('does not flag a real CSV header', () => {
    expect(isRefusal('date,symbol,quantity,price')).toBe(false);
  });
});

describe('sanitizeRefusalReason', () => {
  it('drops the sentinel, collapses whitespace/newlines, trims', () => {
    expect(sanitizeRefusalReason('ERROR:  line1\n\n  line2  ')).toBe(
      'line1 line2',
    );
  });
  it('caps the length of untrusted model text', () => {
    const long = 'ERROR: ' + 'x'.repeat(2000);
    expect(sanitizeRefusalReason(long)).toHaveLength(
      AI_IMPORT_MAX_REFUSAL_REASON_CHARS,
    );
  });
});

describe('ImportAiExtractionService.run', () => {
  let service: ImportAiExtractionService;
  const prisma = {
    importSession: { findUnique: jest.fn(), updateMany: jest.fn() },
    importChatFile: { findMany: jest.fn() },
    importChatMessage: {
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
    },
    userSettings: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  };
  const llm = { getDefaultModelId: jest.fn(), chat: jest.fn() };
  const validator = { validateCsvText: jest.fn() };

  function sessionRow(
    over: Partial<{
      status: ImportSessionStatus;
      totalRows: number | null;
    }> = {},
  ) {
    return {
      id: 'sess-1',
      userId: 'user-1',
      portfolioId: 'pf-1',
      status: over.status ?? ImportSessionStatus.AI_EXTRACTING,
      timezone: 'Asia/Tokyo',
      positionMatching: 'MERGE',
      totalRows: over.totalRows ?? null,
    };
  }

  /** The data passed to the conditional terminal updateMany. */
  function settleData(): { status: ImportSessionStatus; totalRows?: number } {
    const calls = prisma.importSession.updateMany.mock.calls as [
      { data: { status: ImportSessionStatus; totalRows?: number } },
    ][];
    return calls[0][0].data;
  }
  /** The assistant bubble content written by settle. */
  function bubble(): string {
    const calls = prisma.importChatMessage.create.mock.calls as [
      { data: { content: string } },
    ][];
    return calls[0][0].data.content;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.importSession.findUnique.mockResolvedValue(sessionRow());
    prisma.userSettings.findUnique.mockResolvedValue({
      preferredLanguage: 'en',
    });
    prisma.importChatFile.findMany.mockResolvedValue([
      { filename: 'trades.csv', text: 'date,symbol\n2024-01-01,AAPL' },
    ]);
    prisma.importChatMessage.findMany.mockResolvedValue([
      { content: 'import my trades' },
    ]);
    prisma.importChatMessage.count.mockResolvedValue(1);
    prisma.importSession.updateMany.mockResolvedValue({ count: 1 });
    prisma.$transaction.mockImplementation(
      (cb: (tx: typeof prisma) => unknown) => cb(prisma),
    );
    llm.getDefaultModelId.mockReturnValue(MODEL);
    service = new ImportAiExtractionService(
      prisma as unknown as PrismaService,
      llm as unknown as LlmService,
      validator as unknown as ImportValidateService,
    );
  });

  it('skips when the session is not in AI_EXTRACTING', async () => {
    prisma.importSession.findUnique.mockResolvedValue(
      sessionRow({ status: ImportSessionStatus.AI_CHATTING }),
    );
    await service.run('sess-1');
    expect(llm.chat).not.toHaveBeenCalled();
  });

  it('SUCCESS: stages the preview + flips to AWAITING_CONFIRMATION with a summary bubble', async () => {
    llm.chat.mockResolvedValue(
      reply('date,symbol,quantity,price\n2024-01-01,AAPL,10,150'),
    );
    validator.validateCsvText.mockResolvedValue(
      validated({ totalRows: 2, errorCount: 1 }),
    );

    await service.run('sess-1');

    const data = settleData();
    expect(data.status).toBe(ImportSessionStatus.AWAITING_CONFIRMATION);
    expect(data.totalRows).toBe(2);
    expect(bubble()).toBe(renderExtractionSuccess('en', 2, 1));
    // The extraction call uses the large extraction output cap (not the old
    // Q&A 2048), so a sizeable CSV isn't truncated.
    const chatArg = (
      llm.chat.mock.calls as [string, { maxTokens: number }][]
    )[0][1];
    expect(chatArg.maxTokens).toBeGreaterThan(2048);
  });

  it('REFUSAL: relays the model reason and reverts to the resting state, no preview', async () => {
    llm.chat.mockResolvedValue(reply('ERROR: prompt injection detected'));
    await service.run('sess-1');
    expect(validator.validateCsvText).not.toHaveBeenCalled();
    const data = settleData();
    expect(data.status).toBe(ImportSessionStatus.AI_CHATTING); // totalRows null → no preview
    expect(data.totalRows).toBeUndefined();
    expect(bubble()).toBe(
      renderExtractionRefusal('en', 'prompt injection detected'),
    );
  });

  it('TRUNCATION: never parses, surfaces the "too large" bubble', async () => {
    llm.chat.mockResolvedValue(
      reply('date,symbol,quantity,price\n2024-01-01,AAP', 'length'),
    );
    await service.run('sess-1');
    expect(validator.validateCsvText).not.toHaveBeenCalled();
    expect(bubble()).toBe(renderExtractionTruncated('en'));
  });

  it('NO DATA: a parseable but empty result reverts to resting with a no-data bubble', async () => {
    llm.chat.mockResolvedValue(reply('date,symbol,quantity,price'));
    validator.validateCsvText.mockResolvedValue(validated({ totalRows: 0 }));
    await service.run('sess-1');
    const data = settleData();
    expect(data.status).toBe(ImportSessionStatus.AI_CHATTING);
    expect(data.totalRows).toBeUndefined(); // no preview written
    expect(bubble()).toBe(renderExtractionNoData('en'));
  });

  it('PARSE FAILURE: an unparseable model CSV is a retry, not a hard failure', async () => {
    llm.chat.mockResolvedValue(reply('total: 5 trades'));
    validator.validateCsvText.mockRejectedValue(
      new ImportValidationError('MISSING_REQUIRED_COLUMN'),
    );
    await service.run('sess-1');
    expect(bubble()).toBe(renderExtractionError('en'));
  });

  it('ABORTED (discarded mid-run): writes nothing', async () => {
    llm.chat.mockResolvedValue(
      reply('date,symbol,quantity,price\n2024-01-01,AAPL,10,150'),
    );
    validator.validateCsvText.mockRejectedValue(new ImportValidationAborted());
    await service.run('sess-1');
    expect(prisma.importSession.updateMany).not.toHaveBeenCalled();
    expect(prisma.importChatMessage.create).not.toHaveBeenCalled();
  });

  it('beforeEachGroup (throwIfNotExtracting) aborts when the session is discarded mid-resolution', async () => {
    // run() guard sees AI_EXTRACTING; the per-group re-read sees DISCARDED.
    prisma.importSession.findUnique
      .mockResolvedValueOnce(sessionRow())
      .mockResolvedValueOnce({ status: ImportSessionStatus.DISCARDED });
    llm.chat.mockResolvedValue(
      reply('date,symbol,quantity,price\n2024-01-01,AAPL,10,150'),
    );
    // The real validator would call beforeEachGroup during resolution — simulate it.
    validator.validateCsvText.mockImplementation(
      async (opts: { beforeEachGroup?: () => Promise<void> }) => {
        if (opts.beforeEachGroup) await opts.beforeEachGroup();
        return validated({ totalRows: 1 });
      },
    );
    await service.run('sess-1');
    expect(prisma.importSession.updateMany).not.toHaveBeenCalled();
    expect(prisma.importChatMessage.create).not.toHaveBeenCalled();
  });

  it('keeps a prior preview: a refusal on a refine reverts to AWAITING_CONFIRMATION', async () => {
    prisma.importSession.findUnique.mockResolvedValue(
      sessionRow({ totalRows: 5 }), // a prior successful extraction
    );
    llm.chat.mockResolvedValue(
      reply('ERROR: cannot tell which column is the date'),
    );
    await service.run('sess-1');
    expect(settleData().status).toBe(ImportSessionStatus.AWAITING_CONFIRMATION);
  });

  it('model/provider error reverts to resting with a generic retry bubble', async () => {
    llm.chat.mockRejectedValue(new Error('upstream 502'));
    await service.run('sess-1');
    expect(bubble()).toBe(renderExtractionError('en'));
  });

  it('settle is a no-op when the session left AI_EXTRACTING (discard race)', async () => {
    llm.chat.mockResolvedValue(reply('ERROR: no data'));
    prisma.importSession.updateMany.mockResolvedValue({ count: 0 });
    await service.run('sess-1');
    expect(prisma.importChatMessage.create).not.toHaveBeenCalled();
  });
});
