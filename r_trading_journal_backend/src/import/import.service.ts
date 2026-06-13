import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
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
import { parseImportCsv } from './parsing/csv-parser';
import { validateImportRows } from './parsing/row-validator';
import {
  ImportFileException,
  type StagedImportRow,
  type StagedImportSymbol,
} from './parsing/import-row.types';
import { ImportFileError, IMPORT_SESSION_TTL_DAYS } from './import.constants';
import {
  ImportSymbolResolver,
  symbolGroupKey,
  type SymbolGroupInput,
} from './import-symbol-resolver.service';
import { ImportCommitService } from './import-commit.service';
import type { CreateCsvImportDto, ImportSessionResponseDto } from './dto';

// Sessions the user can still act on — the only ones `latest` restores and the
// only state `discard` accepts.
const ACTIONABLE_STATUSES: ImportSessionStatus[] = [
  ImportSessionStatus.AWAITING_CONFIRMATION,
  ImportSessionStatus.COMMITTING,
];

@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly portfolio: PortfolioService,
    private readonly resolver: ImportSymbolResolver,
    private readonly committer: ImportCommitService,
  ) {}

  /**
   * Parse → validate → resolve → stage a CSV upload into a new ImportSession,
   * returning the preview. Synchronous (IMPORT_DESIGN.md §1): the user is
   * waiting. File-level problems throw (no session created); row/symbol
   * problems are staged as per-row errors and block commit later.
   */
  async createCsvImport(
    userId: string,
    dto: CreateCsvImportDto,
  ): Promise<ImportSessionResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const timezone = normalizeIanaTimezone(dto.timezone);
    if (!timezone) {
      throw new BadRequestException({ errorCode: 'INVALID_TIMEZONE' });
    }

    const parsed = this.parseOrThrow(dto.csvText);
    const rows = validateImportRows(parsed, { timezone, now: new Date() });

    const groups = collectSymbolGroups(rows);
    const symbolMap = await this.resolver.resolve(
      portfolioId,
      groups,
      dto.positionMatching,
    );
    applyResolutionErrors(rows, symbolMap);

    const errorCount = rows.filter((r) => r.errors.length > 0).length;
    const expiresAt = new Date(
      Date.now() + IMPORT_SESSION_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    const session = await this.prisma.importSession.create({
      data: {
        userId,
        portfolioId,
        source: ImportSource.CSV,
        status: ImportSessionStatus.AWAITING_CONFIRMATION,
        timezone,
        positionMatching: dto.positionMatching,
        rows: rows as unknown as Prisma.InputJsonValue,
        symbols: [...symbolMap.values()] as unknown as Prisma.InputJsonValue,
        totalRows: rows.length,
        errorCount,
        expiresAt,
      },
    });

    return toResponseDto(session);
  }

  /** Newest actionable session for the user, or null (IMPORT_DESIGN.md §7). */
  async getLatest(
    userId: string,
  ): Promise<{ session: ImportSessionResponseDto | null }> {
    const session = await this.prisma.importSession.findFirst({
      where: { userId, status: { in: ACTIONABLE_STATUSES } },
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
   * kick off the async commit worker (IMPORT_DESIGN.md §8). Returns the session
   * in its COMMITTING state; the controller responds 202.
   */
  async requestCommit(
    userId: string,
    id: string,
  ): Promise<ImportSessionResponseDto> {
    const session = await this.loadOwned(userId, id);

    if (session.errorCount > 0) {
      throw new UnprocessableEntityException({
        errorCode: 'IMPORT_HAS_ERRORS',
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

  /** AWAITING_CONFIRMATION → DISCARDED. Idempotent-safe via a conditional update. */
  async discard(userId: string, id: string): Promise<void> {
    // Confirm ownership first so a cross-tenant id is a 404, not a silent no-op.
    await this.loadOwned(userId, id);
    const result = await this.prisma.importSession.updateMany({
      where: {
        id,
        userId,
        status: ImportSessionStatus.AWAITING_CONFIRMATION,
      },
      data: { status: ImportSessionStatus.DISCARDED },
    });
    if (result.count === 0) {
      // Owned (loadOwned passed) but not in the discardable state.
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

  /** Maps the pure parser's file-level exception onto the right HTTP status. */
  private parseOrThrow(csvText: string) {
    try {
      return parseImportCsv(csvText);
    } catch (error) {
      if (error instanceof ImportFileException) {
        if (error.code === ImportFileError.TOO_MANY_ROWS) {
          throw new PayloadTooLargeException({
            errorCode: error.code,
            detail: error.detail,
          });
        }
        throw new BadRequestException({
          errorCode: error.code,
          detail: error.detail,
        });
      }
      throw error;
    }
  }
}

/** Distinct (symbol, assetType, currency) groups across rows that have all
 * three fields — those are the only rows that can be resolved/committed. */
export function collectSymbolGroups(
  rows: StagedImportRow[],
): SymbolGroupInput[] {
  const groups = new Map<string, SymbolGroupInput>();
  for (const row of rows) {
    if (!row.symbol || !row.assetType || !row.currency) continue;
    const key = symbolGroupKey(row.symbol, row.assetType, row.currency);
    const existing = groups.get(key);
    if (existing) {
      existing.rowCount += 1;
    } else {
      groups.set(key, {
        symbol: row.symbol,
        assetType: row.assetType,
        currency: row.currency,
        rowCount: 1,
      });
    }
  }
  return [...groups.values()];
}

/** Push each unresolved symbol's error onto every row in its group, so the
 * error count (and the commit gate) reflects resolution failures too. */
export function applyResolutionErrors(
  rows: StagedImportRow[],
  symbolMap: Map<string, StagedImportSymbol>,
): void {
  for (const row of rows) {
    if (!row.symbol || !row.assetType || !row.currency) continue;
    const resolved = symbolMap.get(
      symbolGroupKey(row.symbol, row.assetType, row.currency),
    );
    if (resolved?.error) {
      row.errors.push({
        code: resolved.error,
        field: 'symbol',
        value: row.symbol,
      });
    }
  }
}

function toResponseDto(session: ImportSession): ImportSessionResponseDto {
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
    rows: session.rows as unknown as StagedImportRow[],
    symbols: session.symbols as unknown as StagedImportSymbol[],
    createdAt: session.createdAt.toISOString(),
    expiresAt: session.expiresAt.toISOString(),
  };
}
