import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import {
  ImportSession,
  ImportSessionStatus,
  ImportSource,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PortfolioService } from '../../portfolio/portfolio.service';
import { AiUsageService } from '../../entitlements/ai-usage.service';
import { normalizeIanaTimezone } from '../../common/utils/timezone';
import { IMPORT_SESSION_TTL_DAYS } from '../import.constants';
import { toResponseDto } from '../import.service';
import type { ImportSessionResponseDto } from '../dto';
import { FileConversionError, fileToPlainText } from './file-to-text';
import { ImportAiExtractionService } from './import-ai-extraction.service';
import type {
  AiChatUploadInput,
  AiUploadedFile,
} from './import-ai-chat.reader';
import {
  AI_IMPORT_MAX_CONVERTED_CHARS,
  AI_IMPORT_MAX_HISTORY_MESSAGES,
  AI_IMPORT_MAX_INSTRUCTION_CHARS,
  AiImportChatError,
} from './import-ai.constants';
import type { FileTextBlock } from './prompts/csv-extraction.prompt';

/** The AI-import session as the read endpoints / UI see it: a SUPERSET of the
 * shared CSV preview DTO (so the right pane reuses `ImportReview` directly) PLUS
 * the chat files + conversation for the left pane. NEVER the cold file text. */
export type AiImportSessionView = ImportSessionResponseDto & {
  files: { filename: string; bytes: number }[];
  messages: { role: 'user' | 'assistant'; content: string }[];
};

/** A converted upload ready to persist + feed the model. */
interface ConvertedFile extends FileTextBlock {
  bytes: number;
}

/** Statuses an AI session can be in when a follow-up turn is allowed (a resting
 * state). AI_EXTRACTING is deliberately excluded — a turn is already in flight. */
const CLAIMABLE_FOR_TURN: ImportSessionStatus[] = [
  ImportSessionStatus.AI_CHATTING,
  ImportSessionStatus.AWAITING_CONFIRMATION,
];

/**
 * The AI structured-extraction flow (ADR-43 A1) — server-side & resumable. A
 * session reuses `ImportSession(source=AI)` (single-WIP shared with CSV) and
 * stores the uploaded files' converted TEXT (`ImportChatFile`) + the conversation
 * (`ImportChatMessage`).
 *
 * Each turn is ASYNC: the create/append endpoint persists the user's instruction,
 * claims the session into AI_EXTRACTING, returns immediately, and fires the
 * fire-and-forget {@link ImportAiExtractionService} which calls the model, runs
 * the SHARED CSV validate pipeline on the result, and stages a preview on the
 * session. So once the request is accepted the user can LEAVE the page and the
 * turn finishes server-side (resume via `GET`).
 *
 * Every user instruction is a re-extraction that REPLACES the preview; the right
 * pane reuses the CSV `ImportReview`, and Confirm commits via the existing
 * `POST /import/sessions/:id/commit` (source-blind).
 */
@Injectable()
export class ImportAiService {
  private readonly logger = new Logger(ImportAiService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly portfolio: PortfolioService,
    private readonly extraction: ImportAiExtractionService,
    private readonly aiUsage: AiUsageService,
  ) {}

  /**
   * First message: convert + store the files, persist the user's instruction, and
   * create the session in AI_EXTRACTING, then fire the extraction worker and
   * return immediately. Single-WIP — a cheap pre-check fast-fails before the
   * (possibly multi-MB) file conversion when the user already has an in-flight
   * import; the create's partial-unique-index P2002 is the race-safe guard.
   */
  async createSession(
    userId: string,
    input: AiChatUploadInput,
  ): Promise<AiImportSessionView> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const timezone = normalizeIanaTimezone(input.timezone);
    if (!timezone) {
      throw new BadRequestException({ errorCode: 'INVALID_TIMEZONE' });
    }

    // Block synchronously if the user has hit their monthly AI cap (429) — the
    // extraction worker is async/fire-and-forget, so without this the user would
    // get no immediate signal. The worker's LlmService.chat re-checks (ADR-44).
    await this.aiUsage.assertWithinCap(userId);

    // Fast-fail single-WIP BEFORE converting files (the common case). The create
    // below is the race-safe guard. Terminal = COMMITTED / DISCARDED.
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
    const expiresAt = new Date(
      Date.now() + IMPORT_SESSION_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    let session;
    try {
      session = await this.prisma.importSession.create({
        data: {
          userId,
          portfolioId,
          source: ImportSource.AI,
          // The turn is in flight — the worker flips this to AWAITING_CONFIRMATION
          // (previewable) or back to AI_CHATTING.
          status: ImportSessionStatus.AI_EXTRACTING,
          timezone,
          positionMatching: input.positionMatching,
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
          // Only the user turn — the assistant bubble is appended by the worker
          // when the model replies (no dangling half-turn while extracting).
          chatMessages: {
            create: [{ role: 'user', content: input.message, seq: 0 }],
          },
        },
        include: SESSION_VIEW_INCLUDE,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({ errorCode: 'IMPORT_SESSION_EXISTS' });
      }
      throw error;
    }

    this.fireExtraction(session.id);
    return toSessionView(session);
  }

  /**
   * A follow-up turn (re-extraction): persist the new instruction, claim the
   * session into AI_EXTRACTING, fire the worker, and return immediately. The
   * conditional claim is the exactly-once guard — it loses to a concurrent commit
   * claim (or a double-submit) and 409s. 404 if not owned / not an AI session.
   */
  async appendMessage(
    userId: string,
    sessionId: string,
    rawMessage: string,
  ): Promise<AiImportSessionView> {
    const message = rawMessage.trim();
    if (
      message.length === 0 ||
      message.length > AI_IMPORT_MAX_INSTRUCTION_CHARS
    ) {
      throw new BadRequestException({
        errorCode: AiImportChatError.MISSING_INSTRUCTION,
      });
    }

    const session = await this.prisma.importSession.findUnique({
      where: { id: sessionId },
      select: { userId: true, source: true, status: true },
    });
    if (
      !session ||
      session.userId !== userId ||
      session.source !== ImportSource.AI
    ) {
      throw new NotFoundException(`AI import session ${sessionId} not found`);
    }

    // Block synchronously on the monthly AI cap (429) before persisting the turn
    // / firing the async worker (ADR-44). AFTER the ownership 404 above so a
    // capped user can't distinguish someone else's session from a missing one
    // (security-through-obscurity convention).
    await this.aiUsage.assertWithinCap(userId);

    if (!CLAIMABLE_FOR_TURN.includes(session.status)) {
      // AI_EXTRACTING → a turn is already running (409); anything else
      // (terminal / committing) → no longer chattable (404).
      throw this.classifyNonClaimable(sessionId, session.status);
    }

    const priorCount = await this.prisma.importChatMessage.count({
      where: { sessionId },
    });
    if (priorCount >= AI_IMPORT_MAX_HISTORY_MESSAGES) {
      throw new ConflictException({
        errorCode: AiImportChatError.CONVERSATION_TOO_LONG,
      });
    }

    // Atomic claim + persist the user message. The claim races a concurrent
    // commit/refine; if it loses (count 0) nothing is written.
    const claimed = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.importSession.updateMany({
        where: {
          id: sessionId,
          userId,
          status: { in: CLAIMABLE_FOR_TURN },
        },
        data: { status: ImportSessionStatus.AI_EXTRACTING },
      });
      if (claim.count === 0) return false;
      const seq = await tx.importChatMessage.count({ where: { sessionId } });
      await tx.importChatMessage.create({
        data: { sessionId, role: 'user', content: message, seq },
      });
      return true;
    });
    if (!claimed) {
      // Lost the race to a concurrent commit / refine. Re-read the live status so
      // the error reflects the ACTUAL cause (a commit → 404, another refine → 409)
      // rather than always claiming "extraction in progress".
      const after = await this.prisma.importSession.findUnique({
        where: { id: sessionId },
        select: { status: true },
      });
      throw this.classifyNonClaimable(sessionId, after?.status);
    }

    this.fireExtraction(sessionId);
    return this.getSession(userId, sessionId);
  }

  /** Map a non-claimable AI-session status to the right error: a turn already in
   * flight is a 409 (retry shortly); anything else (committed / committing /
   * discarded / undefined) is a 404 — the session is no longer chattable. */
  private classifyNonClaimable(
    sessionId: string,
    status: ImportSessionStatus | undefined,
  ): ConflictException | NotFoundException {
    if (status === ImportSessionStatus.AI_EXTRACTING) {
      return new ConflictException({
        errorCode: AiImportChatError.EXTRACTION_IN_PROGRESS,
      });
    }
    return new NotFoundException(`AI import session ${sessionId} not found`);
  }

  /** Read a session for display/resume — no file text. */
  async getSession(
    userId: string,
    sessionId: string,
  ): Promise<AiImportSessionView> {
    const session = await this.prisma.importSession.findUnique({
      where: { id: sessionId },
      include: SESSION_VIEW_INCLUDE,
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

  /** Fire-and-forget the extraction worker. `run` never throws (it persists every
   * outcome on the session); the `.catch` is defence-in-depth. */
  private fireExtraction(sessionId: string): void {
    void this.extraction.run(sessionId).catch((error) => {
      this.logger.error(
        `AI extraction worker crashed for ${sessionId}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    });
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

// The full session row + its chat relations, EXCLUDING the cold `text` column
// (mirrors keeping `ImportSessionUpload.csvText` out of hot reads). The scalar
// columns feed the shared `toResponseDto` (preview superset); the relations feed
// the chat panes.
const SESSION_VIEW_INCLUDE = {
  chatFiles: {
    orderBy: { seq: 'asc' as const },
    select: { filename: true, bytes: true },
  },
  chatMessages: {
    orderBy: { seq: 'asc' as const },
    select: { role: true, content: true },
  },
};

type SessionViewRow = ImportSession & {
  chatFiles: { filename: string; bytes: number }[];
  chatMessages: { role: string; content: string }[];
};

function toSessionView(session: SessionViewRow): AiImportSessionView {
  return {
    // The shared CSV preview fields (source/status/timezone/positionMatching/
    // totalRows/errorCount/committedCount/failureReason/rows(capped)/symbols/
    // ignoredColumns/dates) — one mapping, identical to the CSV route.
    ...toResponseDto(session),
    files: session.chatFiles.map((f) => ({
      filename: f.filename,
      bytes: f.bytes,
    })),
    messages: session.chatMessages.map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content,
    })),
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
