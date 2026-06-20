import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ImportPositionMatching,
  ImportSession,
  ImportSessionStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { parseImportCsv } from './parsing/csv-parser';
import { validateImportRows } from './parsing/row-validator';
import {
  ImportFileException,
  isCommittableRow,
  type StagedImportRow,
  type StagedImportSymbol,
} from './parsing/import-row.types';
import {
  ImportValidationFailure,
  VALIDATION_MAX_WAIT_MS,
} from './import.constants';
import {
  ImportSymbolResolver,
  symbolGroupKey,
  type SymbolGroupInput,
} from './import-symbol-resolver.service';

/** A controlled validation failure carrying the machine code for `failureReason`
 * (a file/content code from the parser, or a lifecycle code). Exported so the AI
 * extraction worker — which runs the SAME pipeline on the model's CSV — can catch
 * a "the CSV could not be parsed" failure and surface it as a retry, not a hard
 * session failure. */
export class ImportValidationError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = 'ImportValidationError';
  }
}

/** Thrown when the session was discarded mid-run — the worker should stop and
 * leave the (already DISCARDED) status untouched. Exported so the AI worker can
 * reuse it from its own `beforeEachGroup` abort check. */
export class ImportValidationAborted extends Error {
  constructor() {
    super('ImportValidationAborted');
    this.name = 'ImportValidationAborted';
  }
}

/** Inputs to the shared CSV-text validation core. The same staged result feeds
 * the CSV route (raw upload) and the AI route (model-produced CSV). */
export interface ValidateCsvTextOptions {
  csvText: string;
  timezone: string;
  portfolioId: string;
  positionMatching: ImportPositionMatching;
  /** Absolute epoch-ms deadline the resolver waits for Finnhub capacity. */
  resolveDeadline: number;
  /** Awaited before each symbol group — throw `ImportValidationAborted` to stop
   * early once the owning session is discarded. */
  beforeEachGroup?: () => Promise<void> | void;
}

/** The staged outcome of the validation pipeline — caller-agnostic VALUES (no
 * Prisma update wrappers, no session status), composed by each caller into its
 * own update. */
export interface ValidatedImport {
  rows: StagedImportRow[];
  symbols: StagedImportSymbol[];
  totalRows: number;
  errorCount: number;
  ignoredColumns: string[];
}

/**
 * Asynchronously validates a staged CSV upload (IMPORT_DESIGN.md §1, redesign).
 * Runs fire-and-forget after `POST /import/csv` returns 202: parse → row-validate
 * → symbol-resolve (rate-limit-aware WAIT, never a fabricated "invalid symbol"),
 * then flips the session VALIDATING → AWAITING_CONFIRMATION (previewable) or
 * VALIDATION_FAILED (file/content error or a resolution timeout). The status
 * flip into VALIDATING (done by the caller) is the claim, so this method assumes
 * it owns the session. Never throws — every outcome is persisted on the session.
 */
@Injectable()
export class ImportValidateService {
  private readonly logger = new Logger(ImportValidateService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly resolver: ImportSymbolResolver,
  ) {}

  /** Entry point for the fire-and-forget worker. */
  async run(sessionId: string): Promise<void> {
    const session = await this.prisma.importSession.findUnique({
      where: { id: sessionId },
    });
    if (!session || session.status !== ImportSessionStatus.VALIDATING) {
      this.logger.warn(
        `Import validation skipped for ${sessionId}: not in VALIDATING state`,
      );
      return;
    }
    const upload = await this.prisma.importSessionUpload.findUnique({
      where: { sessionId },
      select: { csvText: true },
    });
    if (!upload) {
      // CSV gone (discarded between create and run). Nothing to validate.
      this.logger.warn(
        `Import validation skipped for ${sessionId}: no stored upload`,
      );
      return;
    }

    try {
      const update = await this.validate(session, upload.csvText);
      await this.finish(sessionId, update);
    } catch (error) {
      if (error instanceof ImportValidationAborted) {
        this.logger.log(
          `Import validation aborted for ${sessionId}: session discarded`,
        );
        return;
      }
      const code = this.toFailureCode(error);
      this.logger.warn(
        `Import validation failed for ${sessionId} (${code}): ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
      await this.finish(sessionId, {
        status: ImportSessionStatus.VALIDATION_FAILED,
        failureReason: code,
      });
    }
  }

  /**
   * The SHARED validation core: CSV text → staged rows + per-symbol resolution +
   * counts. The single source of truth both the CSV route (raw upload) and the AI
   * route (model-produced CSV) run, so a rule change is one edit for both. Returns
   * caller-agnostic values; throws `ImportValidationError` for a file/content
   * problem (bad header / malformed / too many rows), or `ImportValidationAborted`
   * if `beforeEachGroup` signals the session was discarded mid-run.
   */
  async validateCsvText(
    opts: ValidateCsvTextOptions,
  ): Promise<ValidatedImport> {
    const parsed = this.parseOrThrow(opts.csvText);
    const rows = validateImportRows(parsed, {
      timezone: opts.timezone,
      now: new Date(),
    });

    const groups = collectSymbolGroups(rows);
    const symbolMap = await this.resolver.resolve(
      opts.portfolioId,
      groups,
      opts.positionMatching,
      {
        stockSearchDeadline: opts.resolveDeadline,
        beforeEachGroup: opts.beforeEachGroup,
      },
    );
    applyResolutionErrors(rows, symbolMap);
    applyValidRowCounts(rows, symbolMap);

    const errorCount = rows.filter((r) => r.errors.length > 0).length;
    return {
      rows,
      symbols: [...symbolMap.values()],
      totalRows: rows.length,
      errorCount,
      ignoredColumns: parsed.ignoredColumns,
    };
  }

  /** Parse + validate + resolve, returning the terminal AWAITING_CONFIRMATION
   * update. Throws ImportValidationError (mapped to VALIDATION_FAILED) for a
   * file/content problem, or ImportValidationAborted if discarded mid-run. */
  private async validate(
    session: ImportSession,
    csvText: string,
  ): Promise<Prisma.ImportSessionUpdateManyMutationInput> {
    const result = await this.validateCsvText({
      csvText,
      timezone: session.timezone,
      portfolioId: session.portfolioId,
      positionMatching: session.positionMatching,
      resolveDeadline: Date.now() + VALIDATION_MAX_WAIT_MS,
      beforeEachGroup: () => this.throwIfDiscarded(session.id),
    });
    return {
      status: ImportSessionStatus.AWAITING_CONFIRMATION,
      rows: result.rows as unknown as Prisma.InputJsonValue,
      symbols: result.symbols as unknown as Prisma.InputJsonValue,
      totalRows: result.totalRows,
      errorCount: result.errorCount,
      // Header columns we dropped (unrecognised) — shown as a non-fatal note.
      ignoredColumns: { set: result.ignoredColumns },
    };
  }

  /**
   * Apply the terminal update ONLY if the session is still VALIDATING (the
   * conditional claim — a discard mid-run leaves it DISCARDED and this no-ops),
   * then drop the stored CSV. Mirrors the commit worker's exactly-once guard.
   */
  private async finish(
    sessionId: string,
    update: Prisma.ImportSessionUpdateManyMutationInput,
  ): Promise<void> {
    const claimed = await this.prisma.importSession.updateMany({
      where: { id: sessionId, status: ImportSessionStatus.VALIDATING },
      data: update,
    });
    if (claimed.count === 0) {
      this.logger.log(
        `Import validation result for ${sessionId} dropped: no longer VALIDATING`,
      );
      return;
    }
    // Validation done — the raw CSV is no longer needed. Best-effort.
    await this.prisma.importSessionUpload
      .deleteMany({ where: { sessionId } })
      .catch((error: unknown) =>
        this.logger.warn(
          `Failed to delete import upload ${sessionId}: ` +
            `${error instanceof Error ? error.message : String(error)}`,
        ),
      );
  }

  /** Re-read the live status; throw to abort if the session left VALIDATING
   * (discarded). Cheap — runs once per symbol group. */
  private async throwIfDiscarded(sessionId: string): Promise<void> {
    const current = await this.prisma.importSession.findUnique({
      where: { id: sessionId },
      select: { status: true },
    });
    if (!current || current.status !== ImportSessionStatus.VALIDATING) {
      throw new ImportValidationAborted();
    }
  }

  /** Map the pure parser's file-level exception onto a VALIDATION_FAILED code. */
  private parseOrThrow(csvText: string): ReturnType<typeof parseImportCsv> {
    try {
      return parseImportCsv(csvText);
    } catch (error) {
      if (error instanceof ImportFileException) {
        // The file/content code (MISSING_REQUIRED_COLUMN, MALFORMED_CSV,
        // TOO_MANY_ROWS, …) becomes the session's failureReason.
        throw new ImportValidationError(error.code);
      }
      throw error;
    }
  }

  /** Classify a thrown error into a stored failureReason machine code. */
  private toFailureCode(error: unknown): string {
    if (error instanceof ImportValidationError) {
      return error.code;
    }
    if (
      error instanceof ServiceUnavailableException &&
      this.errorCodeOf(error) === 'FINNHUB_RATE_LIMITED_TIMEOUT'
    ) {
      // Resolution waited the full budget for Finnhub capacity and gave up.
      return ImportValidationFailure.VALIDATION_TIMED_OUT;
    }
    return ImportValidationFailure.VALIDATION_FAILED;
  }

  /** Pull the `errorCode` out of a Nest HttpException's response body. */
  private errorCodeOf(error: ServiceUnavailableException): string | undefined {
    const body = error.getResponse();
    if (typeof body === 'object' && body !== null && 'errorCode' in body) {
      const code = (body as { errorCode?: unknown }).errorCode;
      return typeof code === 'string' ? code : undefined;
    }
    return undefined;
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

/**
 * Stamp each staged symbol with `validRowCount` — the number of CLEAN
 * (committable) rows in its group, via the shared {@link isCommittableRow} rule
 * the commit worker also uses, so a group's count matches the rows the commit
 * imports. MUST run AFTER {@link applyResolutionErrors} so a resolution failure
 * (which marks every row in the group) zeroes the count.
 *
 * The UI counts "positions affected" as groups with `validRowCount > 0`, which
 * removes the failed-rows over-count. It counts by INPUT symbol group, so one
 * residual remains (pre-existing + orthogonal to this): a MERGE where two
 * distinct input symbols fold into the SAME existing position counts both, over
 * by 1. Acceptable — the headline bug was groups that import nothing.
 */
export function applyValidRowCounts(
  rows: StagedImportRow[],
  symbolMap: Map<string, StagedImportSymbol>,
): void {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!isCommittableRow(row)) continue;
    const key = symbolGroupKey(row.symbol, row.assetType, row.currency);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const [key, symbol] of symbolMap) {
    symbol.validRowCount = counts.get(key) ?? 0;
  }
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
