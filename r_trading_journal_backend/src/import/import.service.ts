import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ImportSession,
  ImportSessionStatus,
  ImportSource,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { normalizeIanaTimezone } from '../common/utils/timezone';
import type {
  StagedImportRow,
  StagedImportSymbol,
} from './parsing/import-row.types';
import { IMPORT_SESSION_TTL_DAYS, PREVIEW_ROW_LIMIT } from './import.constants';
import { ImportValidateService } from './import-validate.service';
import { ImportCommitService } from './import-commit.service';
import type { CsvUploadInput } from './import-upload.reader';
import type { ImportSessionResponseDto } from './dto';

// Terminal states — a session here is "done": the import page shows the method
// chooser, `latest` returns null, and a new upload is allowed. Everything else
// (VALIDATING / AWAITING_CONFIRMATION / VALIDATION_FAILED / COMMITTING / FAILED)
// is work-in-progress: it is restored on re-entry and blocks a new upload
// (single-WIP, also DB-guarded by the partial unique index).
const TERMINAL_STATUSES: ImportSessionStatus[] = [
  ImportSessionStatus.COMMITTED,
  ImportSessionStatus.DISCARDED,
];

// States a user may discard. COMMITTING is excluded — the near-instant,
// exactly-once commit is left to finish; COMMITTED/DISCARDED are already done.
const DISCARDABLE_STATUSES: ImportSessionStatus[] = [
  ImportSessionStatus.VALIDATING,
  ImportSessionStatus.AWAITING_CONFIRMATION,
  ImportSessionStatus.VALIDATION_FAILED,
  ImportSessionStatus.FAILED,
  // AI route: "Start over" discards the chat/extraction session (AI import M3/A1). An
  // extraction turn in flight (AI_EXTRACTING) is discardable like VALIDATING — the
  // worker's conditional terminal write no-ops once the status flips to DISCARDED.
  ImportSessionStatus.AI_CHATTING,
  ImportSessionStatus.AI_EXTRACTING,
];

@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly portfolio: PortfolioService,
    private readonly validator: ImportValidateService,
    private readonly committer: ImportCommitService,
  ) {}

  /**
   * Stage a CSV upload and kick off ASYNC validation (IMPORT_DESIGN.md §1,
   * redesign). The slow part (symbol resolution) no longer blocks this request:
   * we persist the raw CSV, create the session in VALIDATING, fire the validate
   * worker, and return immediately (the controller responds 202). The frontend
   * polls the session and renders Validating → preview / failed.
   *
   * Single-WIP: a user may have at most one non-terminal session. The DB partial
   * unique index rejects a concurrent second upload (P2002 → 409), so a two-tab
   * race cannot duplicate. Request-malformed problems (bad timezone) still throw
   * 4xx with no session; CONTENT problems (bad header, malformed, too many rows)
   * become a VALIDATION_FAILED session inside the worker, not a 4xx here.
   */
  async createCsvImport(
    userId: string,
    input: CsvUploadInput,
  ): Promise<ImportSessionResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const timezone = normalizeIanaTimezone(input.timezone);
    if (!timezone) {
      throw new BadRequestException({ errorCode: 'INVALID_TIMEZONE' });
    }

    const expiresAt = new Date(
      Date.now() + IMPORT_SESSION_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    let session: ImportSession;
    try {
      session = await this.prisma.importSession.create({
        data: {
          userId,
          portfolioId,
          source: ImportSource.CSV,
          status: ImportSessionStatus.VALIDATING,
          timezone,
          positionMatching: input.positionMatching,
          // Empty until the worker stages them; counts are null (not yet known).
          rows: [],
          symbols: [],
          totalRows: null,
          errorCount: null,
          expiresAt,
          upload: { create: { csvText: input.csvText } },
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // The single-WIP partial unique index fired — the user already has an
        // in-flight / unresolved import. The client resyncs to it.
        throw new ConflictException({ errorCode: 'IMPORT_SESSION_EXISTS' });
      }
      throw error;
    }

    // Fire-and-forget. `run` never throws (it persists VALIDATION_FAILED), but
    // the `.catch` is defence-in-depth against an unhandled rejection.
    void this.validator.run(session.id).catch((error) => {
      this.logger.error(
        `Import validate worker crashed for ${session.id}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    });

    return toResponseDto(session);
  }

  /**
   * Newest non-terminal session for the user, or null (IMPORT_DESIGN.md §7,
   * redesign). Drives the single-state import page: any work-in-progress state
   * (VALIDATING / AWAITING / VALIDATION_FAILED / COMMITTING / FAILED) is restored
   * so the page renders the matching screen; null → the method chooser. The
   * single-WIP index guarantees at most one such session.
   */
  async getLatest(
    userId: string,
  ): Promise<{ session: ImportSessionResponseDto | null }> {
    const session = await this.prisma.importSession.findFirst({
      where: { userId, status: { notIn: TERMINAL_STATUSES } },
      orderBy: { createdAt: 'desc' },
    });
    return { session: session ? toResponseDto(session) : null };
  }

  async getById(userId: string, id: string): Promise<ImportSessionResponseDto> {
    const session = await this.loadOwned(userId, id);
    return toResponseDto(session);
  }

  /**
   * Confirm an import: AWAITING_CONFIRMATION → COMMITTING via a conditional
   * update (the exactly-once claim — a repeat call finds 0 rows → 409), then
   * kick off the async commit worker (IMPORT_DESIGN.md §8). Failed rows are
   * **skipped** (the "skip failed, continue" flow) — the commit imports only
   * the clean rows. The only block is a session with NO valid rows. Returns the
   * session in its COMMITTING state; the controller responds 202.
   */
  async requestCommit(
    userId: string,
    id: string,
  ): Promise<ImportSessionResponseDto> {
    const session = await this.loadOwned(userId, id);

    // Counts are non-null on AWAITING_CONFIRMATION (set by the validate worker);
    // a non-AWAITING session is caught by the conditional claim below.
    const validRows = (session.totalRows ?? 0) - (session.errorCount ?? 0);
    if (validRows <= 0) {
      throw new UnprocessableEntityException({
        errorCode: 'IMPORT_NO_VALID_ROWS',
        errorCount: session.errorCount,
      });
    }

    const claim = await this.prisma.importSession.updateMany({
      where: {
        id,
        userId,
        status: ImportSessionStatus.AWAITING_CONFIRMATION,
      },
      data: { status: ImportSessionStatus.COMMITTING },
    });
    if (claim.count === 0) {
      // Already committing/committed/discarded — not a fresh, committable session.
      throw new ConflictException({
        errorCode: 'IMPORT_SESSION_NOT_COMMITTABLE',
      });
    }

    // Fire-and-forget. `run` never throws (it persists FAILED + notifies), but
    // the `.catch` is defence-in-depth against an unhandled rejection.
    void this.committer.run(id).catch((error) => {
      this.logger.error(
        `Import commit worker crashed for ${id}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    });

    const committing = await this.loadOwned(userId, id);
    return toResponseDto(committing);
  }

  /**
   * Abandon an uncommitted session → DISCARDED, and delete its stored CSV. The
   * only escape from any work-in-progress state back to a fresh chooser. A
   * conditional update keeps it idempotent-safe; an aborting VALIDATING worker
   * sees the status flip on its next check and stops.
   */
  async discard(userId: string, id: string): Promise<void> {
    // Confirm ownership first so a cross-tenant id is a 404, not a silent no-op.
    await this.loadOwned(userId, id);
    const count = await this.prisma.$transaction(async (tx) => {
      const result = await tx.importSession.updateMany({
        where: { id, userId, status: { in: DISCARDABLE_STATUSES } },
        data: { status: ImportSessionStatus.DISCARDED },
      });
      if (result.count > 0) {
        // Free the stored CSV now (no-op if the worker already deleted it).
        await tx.importSessionUpload.deleteMany({ where: { sessionId: id } });
        // AI route: free the (potentially multi-MB) converted file text now too;
        // the small chat messages are left for the GC cron's cascade delete.
        await tx.importChatFile.deleteMany({ where: { sessionId: id } });
      }
      return result.count;
    });
    if (count === 0) {
      // Owned (loadOwned passed) but not in a discardable state.
      throw new ConflictException({
        errorCode: 'IMPORT_SESSION_NOT_DISCARDABLE',
      });
    }
  }

  private async loadOwned(userId: string, id: string): Promise<ImportSession> {
    const session = await this.prisma.importSession.findUnique({
      where: { id },
    });
    if (!session || session.userId !== userId) {
      throw new NotFoundException(`Import session ${id} not found`);
    }
    return session;
  }
}

/** Map an ImportSession row to the read DTO. Exported so the AI route can build
 * its SUPERSET session view (the same preview fields + files + messages) from one
 * mapping — keeping the preview shape a single source of truth across both routes. */
export function toResponseDto(
  session: ImportSession,
): ImportSessionResponseDto {
  return {
    id: session.id,
    source: session.source,
    status: session.status,
    timezone: session.timezone,
    positionMatching: session.positionMatching,
    totalRows: session.totalRows,
    errorCount: session.errorCount,
    committedCount: session.committedCount,
    failureReason: session.failureReason,
    // Preview is capped (IMPORT_DESIGN.md §7): failed rows first, then valid
    // ones, ≤ PREVIEW_ROW_LIMIT. The full set stays on the session for commit.
    // Empty while VALIDATING / VALIDATION_FAILED.
    rows: buildPreviewRows(session.rows as unknown as StagedImportRow[]),
    symbols: session.symbols as unknown as StagedImportSymbol[],
    ignoredColumns: session.ignoredColumns,
    createdAt: session.createdAt.toISOString(),
    expiresAt: session.expiresAt.toISOString(),
  };
}

/**
 * Cap the preview at PREVIEW_ROW_LIMIT rows: every failed row first (so the user
 * sees exactly what to fix), then valid rows filling the remainder. Preserves
 * each partition's original order.
 */
export function buildPreviewRows(rows: StagedImportRow[]): StagedImportRow[] {
  if (rows.length <= PREVIEW_ROW_LIMIT) return rows;
  const failed = rows.filter((r) => r.errors.length > 0);
  const valid = rows.filter((r) => r.errors.length === 0);
  const failedShown = failed.slice(0, PREVIEW_ROW_LIMIT);
  const remaining = PREVIEW_ROW_LIMIT - failedShown.length;
  return remaining > 0
    ? [...failedShown, ...valid.slice(0, remaining)]
    : failedShown;
}
