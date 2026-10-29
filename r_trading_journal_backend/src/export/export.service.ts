import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { exportStamp, shiftDay, todayUtcDay } from '@rtj/shared';
import { buildDateRangeFilter } from '../common/date-range-filter';
import { Decimal, serializeDecimal } from '../common/decimal';
import { resolveLocale } from '../common/locale';
import { parseDayParam } from '../common/day-param';
import { instantFromZoneParts } from '../common/utils/timezone';
import { getUserTimezone } from '../common/utils/user-timezone';
import { NavHistoryService } from '../portfolio/nav-history.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  EXPORT_RECORD_TYPES,
  type CashflowExportRowDto,
  type ExportPerformanceResponseDto,
  type ExportRecordType,
  type ExportTransactionsResponseDto,
  type FxConversionExportRowDto,
  type TransactionExportRowDto,
} from './dto';
import type { CsvFile } from './csv';
import { buildPerformanceCsv } from './performance-csv';
import {
  buildPerformanceExportRows,
  type LiveValuation,
} from './performance-export';
import { buildTransactionsCsv } from './transactions-csv';

/**
 * What to export. A plain object, not the HTTP query DTO, so a caller that
 * is not an HTTP route (API key, MCP) passes the same thing; the service
 * checks it itself rather than relying on the HTTP validation pipe.
 */
export interface TransactionsExportFilters {
  types: readonly ExportRecordType[];
  /** First day, `YYYY-MM-DD` in the journal timezone; null = no limit. */
  from: string | null;
  /** Last day (inclusive), `YYYY-MM-DD`; null = no limit. */
  to: string | null;
}

/** What performance history to export. UTC days; null = the default. */
export interface PerformanceExportFilters {
  /** Starting-point day; null = just before inception. */
  from: string | null;
  /** Last day (inclusive); null = today. */
  to: string | null;
}

/**
 * The accepted day range. Older dates are typing mistakes (and `Date.UTC`
 * reads years 0–99 as 19xx); the day after the last one must still be a
 * four-digit year, because the end of the range is "the day after `to`".
 */
const EARLIEST_DAY = '1900-01-01';
const LATEST_DAY = '9999-12-30';

/**
 * The data export (`GET /export/*`). Every method takes the user id and the
 * filters only, so the web page, a future API key and MCP all call the same
 * code; only the controller's auth guard would differ.
 *
 * Rows are built once, as the JSON response. The CSV files are written from
 * those same rows, so the two formats cannot disagree.
 */
@Injectable()
export class ExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly portfolio: PortfolioService,
    private readonly navHistory: NavHistoryService,
  ) {}

  /**
   * Daily NAV, P&L and time-weighted return (TWRR) since the window start,
   * computed exactly like the dashboard chart (see `performance-export.ts`).
   */
  async exportPerformance(
    userId: string,
    filters: PerformanceExportFilters,
  ): Promise<ExportPerformanceResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    return this.loadPerformance(portfolioId, filters);
  }

  /** The same data as one CSV file, with remarks in the user's language. */
  async exportPerformanceCsv(
    userId: string,
    filters: PerformanceExportFilters,
  ): Promise<CsvFile> {
    const [portfolioId, settings] = await Promise.all([
      this.portfolio.getDefaultPortfolioId(userId),
      this.prisma.userSettings.findUnique({
        where: { userId },
        select: { preferredLanguage: true, timezone: true },
      }),
    ]);
    const data = await this.loadPerformance(portfolioId, filters);
    return buildPerformanceCsv(
      data,
      resolveLocale(settings?.preferredLanguage),
      exportStamp(new Date(data.generatedAt), settings?.timezone ?? 'UTC'),
    );
  }

  private async loadPerformance(
    portfolioId: string,
    filters: PerformanceExportFilters,
  ): Promise<ExportPerformanceResponseDto> {
    const generatedAt = new Date();
    const today = todayUtcDay(generatedAt);
    const askedFrom =
      filters.from === null ? null : parseDayParam(filters.from, 'from');
    const to = filters.to === null ? today : parseDayParam(filters.to, 'to');
    if (askedFrom !== null && askedFrom > to) {
      throw new BadRequestException('`from` must be on or before `to`');
    }

    const [portfolio, earliest] = await Promise.all([
      this.prisma.portfolio.findUnique({
        where: { id: portfolioId },
        select: { currency: true },
      }),
      this.navHistory.earliestEventDay(portfolioId),
    ]);
    if (portfolio === null) {
      throw new Error(`Export: portfolio ${portfolioId} not found`);
    }

    // The earliest useful start is the day before the first event: its close
    // is NAV 0, so the first day's P&L counts. An earlier `from` only adds
    // empty days, so it is moved up (this also keeps a "since 1900" request
    // from sweeping a century of empty days). A window that ends before
    // inception (or a portfolio with no events) has no data; it still gets
    // the same checks, on a window clamped into [floor, to].
    const floor = earliest === null ? null : shiftDay(earliest, -1);
    let from =
      floor === null
        ? to
        : askedFrom === null || askedFrom < floor
          ? floor
          : askedFrom;
    if (from > to) from = to;
    const { fromDate, toDate } = this.navHistory.resolveRange(from, to);

    const result = {
      currency: portfolio.currency,
      timezone: 'UTC' as const,
      method: 'TWRR' as const,
      from: fromDate,
      to: toDate,
      generatedAt: generatedAt.toISOString(),
    };
    if (floor === null || toDate < floor) {
      return { ...result, anchorDate: null, today: null, data: [] };
    }

    // The wire values the chart receives (20 decimal places), read back the
    // way the web reads them, so both run the shared maths on the same inputs.
    // Today's live NAV is fetched alongside, only when the window ends today.
    const [wire, live] = await Promise.all([
      this.navHistory.getNavHistory(portfolioId, fromDate, toDate),
      toDate === today ? this.liveValuation(portfolioId) : null,
    ]);
    const points = wire.map((p) => ({
      date: p.date,
      nav: new Decimal(p.nav),
      pnl: new Decimal(p.pnl),
    }));
    const rows = buildPerformanceExportRows(
      points,
      { from: fromDate, to: toDate },
      today,
      live,
    );
    return {
      ...result,
      anchorDate: rows.anchorDate,
      today: rows.today,
      data: rows.rows,
    };
  }

  /**
   * Today's NAV from the same call that feeds the dashboard (`GET
   * /portfolio/nav`). When that call would fail with 503 (a price or FX rate
   * is unavailable), the chart has no live NAV either and keeps the stored
   * row; so does the export. Any other error is a bug and is not hidden.
   *
   * Cost: this runs the whole dashboard computation (XIRRs, TWRR, day P&L)
   * to read only `nav`. Chosen on purpose — it is the only way to fail in
   * exactly the cases the chart does — and bounded by the per-user export
   * rate limit. A lighter "live NAV only" read would need its own copy of
   * those failure rules.
   */
  private async liveValuation(
    portfolioId: string,
  ): Promise<LiveValuation | null> {
    try {
      const metrics = await this.portfolio.getPortfolioMetrics(portfolioId);
      return {
        nav: new Decimal(serializeDecimal(metrics.nav)),
        fxRatesStale: metrics.fxRatesStale,
        fxRatesAsOf: metrics.fxRatesAsOf,
      };
    } catch (err) {
      if (err instanceof ServiceUnavailableException) return null;
      throw err;
    }
  }

  async exportTransactions(
    userId: string,
    filters: TransactionsExportFilters,
  ): Promise<ExportTransactionsResponseDto> {
    return this.loadTransactions(userId, filters);
  }

  /**
   * One CSV file. `merge` puts several kinds in one file; without it a
   * request for more than one kind is refused, because one response is one
   * file (the web page zips several single-kind files instead).
   */
  async exportTransactionsCsv(
    userId: string,
    filters: TransactionsExportFilters,
    merge: boolean,
  ): Promise<CsvFile> {
    if (!merge && filters.types.length > 1) {
      throw new BadRequestException(
        'A CSV response is one file: ask for one kind, or set merge=true',
      );
    }
    const data = await this.loadTransactions(userId, filters);
    return buildTransactionsCsv(data, filters.types, merge, new Date());
  }

  private async loadTransactions(
    userId: string,
    filters: TransactionsExportFilters,
  ): Promise<ExportTransactionsResponseDto> {
    const { types } = filters;
    if (
      types.length === 0 ||
      new Set(types).size !== types.length ||
      !types.every((t) => EXPORT_RECORD_TYPES.includes(t))
    ) {
      throw new BadRequestException(
        `\`types\` must list one or more of: ${EXPORT_RECORD_TYPES.join(', ')}`,
      );
    }
    const from = filters.from === null ? null : checkDay(filters.from, 'from');
    const to = filters.to === null ? null : checkDay(filters.to, 'to');
    if (from !== null && to !== null && from > to) {
      throw new BadRequestException('`from` must be on or before `to`');
    }

    const [portfolioId, timezone] = await Promise.all([
      this.portfolio.getDefaultPortfolioId(userId),
      getUserTimezone(this.prisma, userId),
    ]);

    // The days are the user's JOURNAL days (ADR-30):
    // [start of `from`, start of the day after `to`), where a day starts at
    // its real local midnight (`instantFromZoneParts`, correct on a DST
    // change day too).
    const range = buildDateRangeFilter(
      from === null ? undefined : journalDayStart(from, timezone).toISOString(),
      to === null
        ? undefined
        : journalDayStart(shiftDay(to, 1), timezone).toISOString(),
    );
    const where = {
      portfolioId,
      deletedAt: null,
      ...(range ? { date: range } : {}),
    };
    const want = (t: ExportRecordType) => types.includes(t);
    const tagNames = this.loadTagNames(userId);

    const [transactions, cashflows, fxConversions] = await Promise.all([
      want('transactions')
        ? this.loadTransactionRows(where, portfolioId, tagNames)
        : undefined,
      want('cashflows') ? this.loadCashflowRows(where, tagNames) : undefined,
      want('fxConversions')
        ? this.loadFxConversionRows(where, tagNames)
        : undefined,
    ]);

    return {
      timezone,
      from,
      to,
      ...(transactions ? { transactions } : {}),
      ...(cashflows ? { cashflows } : {}),
      ...(fxConversions ? { fxConversions } : {}),
    };
  }

  /** Records store tag ids; the export shows names. Deleted tags drop out. */
  private async loadTagNames(userId: string): Promise<Map<string, string>> {
    const tags = await this.prisma.tag.findMany({
      where: { userId, deletedAt: null },
      select: { id: true, name: true },
    });
    return new Map(tags.map((t) => [t.id, t.name]));
  }

  private async loadTransactionRows(
    where: Prisma.TransactionWhereInput,
    portfolioId: string,
    tagNamesP: Promise<Map<string, string>>,
  ): Promise<TransactionExportRowDto[]> {
    const [rows, tagNames] = await Promise.all([
      this.prisma.transaction.findMany({ where, orderBy: CHRONOLOGICAL }),
      tagNamesP,
    ]);
    const positionIds = [...new Set(rows.map((t) => t.positionId))];
    const positions =
      positionIds.length > 0
        ? await this.prisma.position.findMany({
            // No `deletedAt: null` here on purpose: the ids come from live
            // transactions, and deleting a position also deletes its
            // transactions, so this only looks up their currency and symbol.
            where: { id: { in: positionIds }, portfolioId },
            select: { id: true, currency: true, canonicalSymbol: true },
          })
        : [];
    const positionById = new Map(positions.map((p) => [p.id, p]));
    return rows.map((t) => {
      const position = owningPosition(positionById, t.positionId);
      // BUY/SELL use quantity + price; DIVIDEND/OTHERS use amount. The
      // field a type does not use holds a stored filler (0, or an old
      // value), so it is exported as null rather than as a made-up number.
      // This also keeps a re-imported DIVIDEND row from turning into a BUY:
      // with no quantity it fails the import's checks instead.
      const isTrade = t.type === 'BUY' || t.type === 'SELL';
      return {
        id: t.id,
        positionId: t.positionId,
        date: t.date.toISOString(),
        transactionType: t.type,
        // The exchange-qualified symbol (`2828.HK`, `1329.T`), so two
        // listings with the same ticker stay apart. Crypto, custom assets
        // and old stock rows have none: their ticker is the symbol.
        symbol: position.canonicalSymbol ?? t.ticker,
        assetType: t.assetType,
        currency: position.currency,
        quantity: isTrade ? (t.quantity?.toFixed() ?? null) : null,
        price: isTrade ? (t.price?.toFixed() ?? null) : null,
        amount: isTrade ? null : t.amount.toFixed(),
        fees: t.fees.toFixed(),
        remarks: t.remarks,
        tags: namesOf(t.tags, tagNames),
      };
    });
  }

  private async loadCashflowRows(
    where: Prisma.CashflowWhereInput,
    tagNamesP: Promise<Map<string, string>>,
  ): Promise<CashflowExportRowDto[]> {
    const [rows, tagNames] = await Promise.all([
      this.prisma.cashflow.findMany({ where, orderBy: CHRONOLOGICAL }),
      tagNamesP,
    ]);
    return rows.map((c) => ({
      id: c.id,
      date: c.date.toISOString(),
      cashflowType: c.type,
      amount: c.amount.toFixed(),
      currency: c.currency,
      remarks: c.remarks,
      tags: namesOf(c.tags, tagNames),
    }));
  }

  private async loadFxConversionRows(
    where: Prisma.FXConversionWhereInput,
    tagNamesP: Promise<Map<string, string>>,
  ): Promise<FxConversionExportRowDto[]> {
    const [rows, tagNames] = await Promise.all([
      this.prisma.fXConversion.findMany({ where, orderBy: CHRONOLOGICAL }),
      tagNamesP,
    ]);
    return rows.map((f) => ({
      id: f.id,
      date: f.date.toISOString(),
      fromCurrency: f.fromCurrency,
      fromAmount: f.fromAmount.toFixed(),
      toCurrency: f.toCurrency,
      toAmount: f.toAmount.toFixed(),
      fee: f.transactionCost.toFixed(),
      feeCurrency: f.transactionCostCurrency,
      remarks: f.remarks,
      tags: namesOf(f.tags, tagNames),
    }));
  }
}

/** Oldest first; `id` last so two rows with the same times keep one order. */
const CHRONOLOGICAL: Array<
  { date: 'asc' } | { createdAt: 'asc' } | { id: 'asc' }
> = [{ date: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }];

/**
 * A transaction always belongs to a position in the same portfolio (foreign
 * key), so a miss is a bug. It fails loudly: an empty currency cell would be
 * read as USD by the CSV import, a made-up value.
 */
function owningPosition<P>(
  positionById: Map<string, P>,
  positionId: string,
): P {
  const position = positionById.get(positionId);
  if (position === undefined) {
    throw new Error(`Export: no position ${positionId} for a transaction`);
  }
  return position;
}

function namesOf(ids: string[], tagNames: Map<string, string>): string[] {
  return ids.flatMap((id) => {
    const name = tagNames.get(id);
    return name === undefined ? [] : [name];
  });
}

function checkDay(value: string, label: string): string {
  const day = parseDayParam(value, label);
  if (day < EARLIEST_DAY || day > LATEST_DAY) {
    throw new BadRequestException(
      `\`${label}\` must be between ${EARLIEST_DAY} and ${LATEST_DAY}`,
    );
  }
  return day;
}

/** Midnight at the start of a `YYYY-MM-DD` day in `tz`, as a UTC instant. */
function journalDayStart(day: string, tz: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return instantFromZoneParts(
    { year, month, day: date, hour: 0, minute: 0, second: 0, ms: 0 },
    tz,
  );
}
