import { Injectable, Logger } from '@nestjs/common';
import {
  ImportPositionMatching,
  ImportSessionStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { LlmService } from '../../llm/llm.service';
import { resolveLocale, type Locale } from '../../common/locale';
import {
  ImportValidateService,
  ImportValidationAborted,
  ImportValidationError,
} from '../import-validate.service';
import { VALIDATION_MAX_WAIT_MS } from '../import.constants';
import {
  AI_IMPORT_MAX_EXTRACTION_TOKENS,
  AI_IMPORT_MAX_REFUSAL_REASON_CHARS,
} from './import-ai.constants';
import {
  buildCsvExtractionMessages,
  EXTRACTION_REFUSAL_PREFIX,
} from './prompts/csv-extraction.prompt';
import {
  renderExtractionError,
  renderExtractionNoData,
  renderExtractionRefusal,
  renderExtractionSuccess,
  renderExtractionTruncated,
} from './templates/import-ai-chat.template';

/** A model reply that hit the output-token ceiling carries this finish reason —
 * a partial CSV that must NEVER be parsed or committed (convention 14). */
const FINISH_REASON_LENGTH = 'length';

/**
 * The fire-and-forget worker for ONE AI structured-extraction turn (ADR-43 A1).
 * Runs after the create/append endpoint has claimed the session into AI_EXTRACTING
 * and persisted the user's instruction. The status flip into AI_EXTRACTING is the
 * exactly-once claim, so this owns the session while it runs.
 *
 * Pipeline: load stored file text + the cumulative USER instructions → ask the
 * model for ONE canonical CSV → route the reply:
 *   - truncated (finishReason=length)  → loud "too large" bubble, NEVER parsed.
 *   - `ERROR:` refusal (injection / no data) → relay the model's reason.
 *   - otherwise a CSV → run the SAME validate pipeline as CSV upload
 *     (`ImportValidateService.validateCsvText`) → stage rows/symbols on the session
 *     → AWAITING_CONFIRMATION (previewable). A parse failure of the model's CSV is
 *     a retry, not a hard failure; zero rows → "no transactions found".
 *
 * Every terminal write is conditional on the session still being AI_EXTRACTING
 * (a discard mid-run no-ops it), and the assistant bubble is appended in the SAME
 * transaction. The worker NEVER throws — every outcome is persisted on the session.
 */
@Injectable()
export class ImportAiExtractionService {
  private readonly logger = new Logger(ImportAiExtractionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llmService: LlmService,
    private readonly validator: ImportValidateService,
  ) {}

  /** Entry point for the fire-and-forget worker. */
  async run(sessionId: string): Promise<void> {
    const session = await this.prisma.importSession.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        userId: true,
        portfolioId: true,
        status: true,
        timezone: true,
        positionMatching: true,
        totalRows: true,
      },
    });
    if (!session || session.status !== ImportSessionStatus.AI_EXTRACTING) {
      this.logger.warn(
        `AI extraction skipped for ${sessionId}: not in AI_EXTRACTING state`,
      );
      return;
    }

    const locale = await this.resolveUserLocale(session.userId);
    // Resting state on any non-preview outcome: keep a prior good preview if one
    // exists (a refine failed), else back to the chat with no preview.
    const restingStatus =
      session.totalRows != null
        ? ImportSessionStatus.AWAITING_CONFIRMATION
        : ImportSessionStatus.AI_CHATTING;

    try {
      const [files, instructions] = await this.loadTurnInputs(sessionId);
      const reply = await this.llmService.chat(session.userId, {
        model: this.llmService.getDefaultModelId(),
        maxTokens: AI_IMPORT_MAX_EXTRACTION_TOKENS,
        messages: buildCsvExtractionMessages({ files, instructions }),
      });

      // Truncated output — a partial CSV. Surface loudly; never parse it.
      if (reply.finishReason === FINISH_REASON_LENGTH) {
        this.logger.warn(
          `AI extraction truncated for ${sessionId} (finishReason=length)`,
        );
        await this.settle(
          sessionId,
          restingStatus,
          renderExtractionTruncated(locale),
        );
        return;
      }

      const output = stripCodeFences(reply.content);
      if (isRefusal(output)) {
        await this.settle(
          sessionId,
          restingStatus,
          renderExtractionRefusal(locale, sanitizeRefusalReason(output)),
        );
        return;
      }

      await this.stagePreview(
        sessionId,
        session,
        output,
        restingStatus,
        locale,
      );
    } catch (error) {
      if (error instanceof ImportValidationAborted) {
        // Discarded mid-run — leave the (already DISCARDED) status untouched.
        this.logger.log(
          `AI extraction aborted for ${sessionId}: session discarded`,
        );
        return;
      }
      // A model/provider error (rate limit, 502, …) or anything unexpected: a
      // retryable failure. Surface a generic bubble; keep any prior preview.
      this.logger.warn(
        `AI extraction failed for ${sessionId}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
      await this.settle(
        sessionId,
        restingStatus,
        renderExtractionError(locale),
      );
    }
  }

  /** Run the SHARED validate pipeline on the model's CSV and stage the preview. */
  private async stagePreview(
    sessionId: string,
    session: {
      portfolioId: string;
      timezone: string;
      positionMatching: ImportPositionMatching;
    },
    csvText: string,
    restingStatus: ImportSessionStatus,
    locale: Locale,
  ): Promise<void> {
    let result;
    try {
      result = await this.validator.validateCsvText({
        csvText,
        timezone: session.timezone,
        portfolioId: session.portfolioId,
        positionMatching: session.positionMatching,
        resolveDeadline: Date.now() + VALIDATION_MAX_WAIT_MS,
        beforeEachGroup: () => this.throwIfNotExtracting(sessionId),
      });
    } catch (error) {
      if (error instanceof ImportValidationAborted) throw error; // handled above
      if (error instanceof ImportValidationError) {
        // The model produced a CSV we could not parse (bad header / malformed).
        // Retryable — not a hard session failure.
        this.logger.warn(
          `AI extraction produced an unparseable CSV for ${sessionId}: ${error.code}`,
        );
        await this.settle(
          sessionId,
          restingStatus,
          renderExtractionError(locale),
        );
        return;
      }
      throw error;
    }

    // A parseable-but-empty result: the model emitted only a header (no rows).
    if (result.totalRows === 0) {
      await this.settle(
        sessionId,
        restingStatus,
        renderExtractionNoData(locale),
      );
      return;
    }

    // A valid preview — stage it AND flip to AWAITING_CONFIRMATION + the summary
    // bubble, atomically and only if still AI_EXTRACTING (a discard no-ops it).
    await this.settle(
      sessionId,
      ImportSessionStatus.AWAITING_CONFIRMATION,
      renderExtractionSuccess(locale, result.totalRows, result.errorCount),
      {
        rows: result.rows as unknown as Prisma.InputJsonValue,
        symbols: result.symbols as unknown as Prisma.InputJsonValue,
        totalRows: result.totalRows,
        errorCount: result.errorCount,
        ignoredColumns: { set: result.ignoredColumns },
      },
    );
  }

  /**
   * Apply the turn's terminal update + append the assistant bubble in ONE
   * transaction, conditional on the session still being AI_EXTRACTING. A discard
   * mid-run flips the status first, so the claim finds 0 rows and the whole result
   * (status + preview + bubble) is dropped — exactly-once, mirroring the validate
   * worker's `finish`. Single-flight per session (AI_EXTRACTING blocks a second
   * turn), so no advisory lock is needed for `seq`.
   */
  private async settle(
    sessionId: string,
    status: ImportSessionStatus,
    bubble: string,
    preview?: Prisma.ImportSessionUpdateManyMutationInput,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.importSession.updateMany({
        where: { id: sessionId, status: ImportSessionStatus.AI_EXTRACTING },
        data: { status, ...preview },
      });
      if (claimed.count === 0) {
        this.logger.log(
          `AI extraction result for ${sessionId} dropped: no longer AI_EXTRACTING`,
        );
        return;
      }
      const seq = await tx.importChatMessage.count({ where: { sessionId } });
      await tx.importChatMessage.create({
        data: { sessionId, role: 'assistant', content: bubble, seq },
      });
    });
  }

  /** Load the stored file text + the cumulative USER instructions (oldest first).
   * The model is given the instructions, never its own prior CSV output. */
  private async loadTurnInputs(
    sessionId: string,
  ): Promise<[{ name: string; text: string }[], string[]]> {
    const [storedFiles, messages] = await Promise.all([
      this.prisma.importChatFile.findMany({
        where: { sessionId },
        orderBy: { seq: 'asc' },
        select: { filename: true, text: true },
      }),
      this.prisma.importChatMessage.findMany({
        where: { sessionId, role: 'user' },
        orderBy: { seq: 'asc' },
        select: { content: true },
      }),
    ]);
    return [
      storedFiles.map((f) => ({ name: f.filename, text: f.text })),
      messages.map((m) => m.content),
    ];
  }

  /** Re-read the live status; abort (throw) if the session left AI_EXTRACTING
   * (discarded). Runs once per symbol group during resolution. */
  private async throwIfNotExtracting(sessionId: string): Promise<void> {
    const current = await this.prisma.importSession.findUnique({
      where: { id: sessionId },
      select: { status: true },
    });
    if (!current || current.status !== ImportSessionStatus.AI_EXTRACTING) {
      throw new ImportValidationAborted();
    }
  }

  private async resolveUserLocale(userId: string): Promise<Locale> {
    const settings = await this.prisma.userSettings.findUnique({
      where: { userId },
      select: { preferredLanguage: true },
    });
    return resolveLocale(settings?.preferredLanguage);
  }
}

/** Strip a single wrapping ```...``` / ```csv fenced block the model may add. */
export function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```[a-zA-Z0-9]*\n([\s\S]*?)\n?```$/);
  return fenced ? fenced[1].trim() : trimmed;
}

/** A refusal begins with the `ERROR:` sentinel (case-insensitive; a real CSV's
 * first line is the fixed `date,symbol,...` header, so this never false-positives). */
export function isRefusal(output: string): boolean {
  return (
    output.slice(0, EXTRACTION_REFUSAL_PREFIX.length).toUpperCase() ===
    EXTRACTION_REFUSAL_PREFIX.toUpperCase()
  );
}

/**
 * The refusal text after the `ERROR:` sentinel is UNTRUSTED model output (a
 * prompt-injection author can steer it). Before relaying it into a stored chat
 * bubble: drop the sentinel, collapse all whitespace (incl. newlines) to single
 * spaces (a one-line bubble), and hard-cap the length. Display-side escaping is
 * the frontend's job (it renders bubbles as inert text); this bounds the string
 * at the source.
 */
export function sanitizeRefusalReason(output: string): string {
  return output
    .replace(/^error:/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, AI_IMPORT_MAX_REFUSAL_REASON_CHARS);
}
