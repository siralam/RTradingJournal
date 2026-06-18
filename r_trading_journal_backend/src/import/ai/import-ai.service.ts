import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import {
  ImportPositionMatching,
  ImportSessionStatus,
  ImportSource,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PortfolioService } from '../../portfolio/portfolio.service';
import { getUserTimezone } from '../../common/utils/user-timezone';
import { LlmService } from '../../llm/llm.service';
import type { LlmChatMessage, LlmRole } from '../../llm/llm.types';
import { IMPORT_SESSION_TTL_DAYS } from '../import.constants';
import { FileConversionError, fileToPlainText } from './file-to-text';
import type {
  AiChatUploadInput,
  AiUploadedFile,
} from './import-ai-chat.reader';
import {
  AI_IMPORT_MAX_ANSWER_TOKENS,
  AI_IMPORT_MAX_CONVERTED_CHARS,
  AI_IMPORT_MAX_HISTORY_MESSAGES,
  AI_IMPORT_MAX_INSTRUCTION_CHARS,
  AiImportChatError,
} from './import-ai.constants';
import { buildFileChatMessages, type FileTextBlock } from './import-ai.prompt';

/** The AI-import session as the read endpoints / UI see it — NEVER the cold file
 * text, only filenames + sizes + the conversation. */
export interface AiImportSessionView {
  id: string;
  status: ImportSessionStatus;
  files: { filename: string; bytes: number }[];
  messages: { role: 'user' | 'assistant'; content: string }[];
  createdAt: string;
  expiresAt: string;
}

/** A converted upload ready to persist + feed the model. */
interface ConvertedFile extends FileTextBlock {
  bytes: number;
}

/**
 * The AI file-read verification flow, now **server-side & resumable** (ADR-43 M3,
 * IMPORT_DESIGN §10). A session reuses `ImportSession(source=AI, status=AI_CHATTING)`
 * (single-WIP shared with CSV) and stores the uploaded files' converted TEXT
 * (`ImportChatFile`) + the conversation (`ImportChatMessage`). Each turn composes
 * a system-framed prompt from the STORED files + history and runs the configured
 * model via `LlmService`.
 *
 * Invariant: a user message is persisted only TOGETHER with its assistant reply —
 * the model is called BEFORE anything is written, so a model failure leaves no
 * dangling half-turn and the stored history always alternates cleanly. Retry just
 * re-sends the same message (nothing was stored).
 *
 * Still a verification probe: NO structured extraction / preview / commit (those
 * are the deferred A1 milestone).
 */
@Injectable()
export class ImportAiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly portfolio: PortfolioService,
    private readonly llmService: LlmService,
  ) {}

  /**
   * First message: convert + store the files, run the opening turn, and create
   * the session atomically. Single-WIP — pre-checked to avoid a wasted (paid)
   * model call when the user already has an in-flight import, and DB-guarded by
   * the partial unique index against a concurrent race (P2002 → 409).
   */
  async createSession(
    userId: string,
    input: AiChatUploadInput,
  ): Promise<AiImportSessionView> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const timezone = await getUserTimezone(this.prisma, userId);

    // Fast-fail single-WIP BEFORE the paid model call (the common case). The
    // create below is the race-safe guard. Terminal = COMMITTED / DISCARDED.
    const existing = await this.prisma.importSession.findFirst({
      where: {
        userId,
        status: {
          notIn: [ImportSessionStatus.COMMITTED, ImportSessionStatus.DISCARDED],
        },
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({ errorCode: 'IMPORT_SESSION_EXISTS' });
    }

    const files = await this.convertFiles(input.files);
    const model = this.llmService.getDefaultModelId();
    const reply = await this.llmService.chat(userId, {
      model,
      maxTokens: AI_IMPORT_MAX_ANSWER_TOKENS,
      messages: buildFileChatMessages({
        files,
        history: [],
        message: input.message,
      }),
    });

    const expiresAt = new Date(
      Date.now() + IMPORT_SESSION_TTL_DAYS * 24 * 60 * 60 * 1000,
    );
    try {
      const session = await this.prisma.importSession.create({
        data: {
          userId,
          portfolioId,
          source: ImportSource.AI,
          status: ImportSessionStatus.AI_CHATTING,
          timezone,
          // Placeholder until structured extraction lands (A1) — unused for Q&A.
          positionMatching: ImportPositionMatching.MERGE,
          rows: [],
          symbols: [],
          totalRows: null,
          errorCount: null,
          expiresAt,
          chatFiles: {
            create: files.map((f, i) => ({
              filename: f.name,
              bytes: f.bytes,
              text: f.text,
              seq: i,
            })),
          },
          chatMessages: {
            create: [
              { role: 'user', content: input.message, seq: 0 },
              { role: 'assistant', content: reply.content, seq: 1 },
            ],
          },
        },
        select: SESSION_VIEW_SELECT,
      });
      return toSessionView(session);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({ errorCode: 'IMPORT_SESSION_EXISTS' });
      }
      throw error;
    }
  }

  /**
   * A follow-up turn: load the stored files + history, run the model, then persist
   * the user + assistant pair atomically. 404 if not owned / not an active AI
   * session; the conversation length is capped.
   */
  async appendMessage(
    userId: string,
    sessionId: string,
    rawMessage: string,
  ): Promise<AiImportSessionView> {
    await this.loadActiveAiSession(userId, sessionId);

    const message = rawMessage.trim();
    if (
      message.length === 0 ||
      message.length > AI_IMPORT_MAX_INSTRUCTION_CHARS
    ) {
      throw new BadRequestException({
        errorCode: AiImportChatError.MISSING_INSTRUCTION,
      });
    }

    const priorCount = await this.prisma.importChatMessage.count({
      where: { sessionId },
    });
    if (priorCount >= AI_IMPORT_MAX_HISTORY_MESSAGES) {
      throw new ConflictException({
        errorCode: AiImportChatError.CONVERSATION_TOO_LONG,
      });
    }

    const [storedFiles, history] = await Promise.all([
      this.prisma.importChatFile.findMany({
        where: { sessionId },
        orderBy: { seq: 'asc' },
        select: { filename: true, text: true },
      }),
      this.prisma.importChatMessage.findMany({
        where: { sessionId },
        orderBy: { seq: 'asc' },
        select: { role: true, content: true },
      }),
    ]);

    const model = this.llmService.getDefaultModelId();
    const reply = await this.llmService.chat(userId, {
      model,
      maxTokens: AI_IMPORT_MAX_ANSWER_TOKENS,
      messages: buildFileChatMessages({
        files: storedFiles.map((f) => ({ name: f.filename, text: f.text })),
        history: history.map(
          (m): LlmChatMessage => ({
            role: m.role as LlmRole,
            content: m.content,
          }),
        ),
        message,
      }),
    });

    // Persist the user + assistant turn atomically (one createMany → never a
    // dangling half-turn), serialized per session by a Postgres advisory lock so
    // two concurrent follow-ups can't assign the same `seq` (there is no DB
    // unique on (sessionId, seq); the lock is the guard). Same pattern as the
    // nav-snapshot store's per-portfolio lock. The (slow) model call already ran
    // OUTSIDE the lock, so it is held only for the short count + insert. The seq
    // is re-counted INSIDE the lock so it reflects any turn that landed first.
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${sessionId})::bigint)`;
      const seq = await tx.importChatMessage.count({ where: { sessionId } });
      await tx.importChatMessage.createMany({
        data: [
          { sessionId, role: 'user', content: message, seq },
          {
            sessionId,
            role: 'assistant',
            content: reply.content,
            seq: seq + 1,
          },
        ],
      });
    });

    return this.getSession(userId, sessionId);
  }

  /** Read a session for display/resume — no file text. */
  async getSession(
    userId: string,
    sessionId: string,
  ): Promise<AiImportSessionView> {
    const session = await this.prisma.importSession.findUnique({
      where: { id: sessionId },
      select: { ...SESSION_VIEW_SELECT, userId: true, source: true },
    });
    if (
      !session ||
      session.userId !== userId ||
      session.source !== ImportSource.AI
    ) {
      throw new NotFoundException(`AI import session ${sessionId} not found`);
    }
    return toSessionView(session);
  }

  /** Confirm an active AI session is owned by the caller (404 otherwise). */
  private async loadActiveAiSession(
    userId: string,
    sessionId: string,
  ): Promise<void> {
    const session = await this.prisma.importSession.findUnique({
      where: { id: sessionId },
      select: { userId: true, source: true, status: true },
    });
    if (
      !session ||
      session.userId !== userId ||
      session.source !== ImportSource.AI ||
      session.status !== ImportSessionStatus.AI_CHATTING
    ) {
      throw new NotFoundException(`AI import session ${sessionId} not found`);
    }
  }

  /** Convert every uploaded file to plain text, enforcing the total-output cap
   * (the decompression backstop). A malformed file surfaces as a 400. */
  private async convertFiles(
    uploaded: AiUploadedFile[],
  ): Promise<ConvertedFile[]> {
    const blocks: ConvertedFile[] = [];
    let totalChars = 0;
    for (const file of uploaded) {
      let text: string;
      try {
        text = await fileToPlainText(file.buffer, file.kind);
      } catch (error) {
        if (error instanceof FileConversionError) {
          throw new BadRequestException({
            errorCode: error.code,
            detail: file.filename,
          });
        }
        throw error;
      }
      totalChars += text.length;
      if (totalChars > AI_IMPORT_MAX_CONVERTED_CHARS) {
        throw new PayloadTooLargeException({
          errorCode: AiImportChatError.CONVERTED_TOO_LARGE,
        });
      }
      blocks.push({ name: file.filename, text, bytes: file.buffer.length });
    }
    return blocks;
  }
}

// Shape pulled for a session view — filenames + sizes + the conversation, never
// the cold `text` column (mirrors keeping `ImportSessionUpload.csvText` out of
// hot reads).
const SESSION_VIEW_SELECT = {
  id: true,
  status: true,
  createdAt: true,
  expiresAt: true,
  chatFiles: {
    orderBy: { seq: 'asc' as const },
    select: { filename: true, bytes: true },
  },
  chatMessages: {
    orderBy: { seq: 'asc' as const },
    select: { role: true, content: true },
  },
};

interface SessionViewRow {
  id: string;
  status: ImportSessionStatus;
  createdAt: Date;
  expiresAt: Date;
  chatFiles: { filename: string; bytes: number }[];
  chatMessages: { role: string; content: string }[];
}

function toSessionView(session: SessionViewRow): AiImportSessionView {
  return {
    id: session.id,
    status: session.status,
    files: session.chatFiles.map((f) => ({
      filename: f.filename,
      bytes: f.bytes,
    })),
    messages: session.chatMessages.map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content,
    })),
    createdAt: session.createdAt.toISOString(),
    expiresAt: session.expiresAt.toISOString(),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}
