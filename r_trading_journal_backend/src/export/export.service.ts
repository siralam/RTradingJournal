import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { shiftDay } from '@rtj/shared';
import { buildDateRangeFilter } from '../common/date-range-filter';
import { parseDayParam } from '../common/day-param';
import { instantFromZoneParts } from '../common/utils/timezone';
import { getUserTimezone } from '../common/utils/user-timezone';
import { PortfolioService } from '../portfolio/portfolio.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  EXPORT_RECORD_TYPES,
  type CashflowExportRowDto,
  type ExportRecordType,
  type ExportTransactionsResponseDto,
  type FxConversionExportRowDto,
  type TransactionExportRowDto,
} from './dto';
import { buildTransactionsCsv, type CsvFile } from './transactions-csv';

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
  ) {}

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
            // transactions, so this only looks up their currency.
            where: { id: { in: positionIds }, portfolioId },
            select: { id: true, currency: true },
          })
        : [];
    const currencyByPosition = new Map(
      positions.map((p) => [p.id, p.currency]),
    );
    return rows.map((t) => {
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
        symbol: t.ticker,
        assetType: t.assetType,
        currency: positionCurrency(currencyByPosition, t.positionId),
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
function positionCurrency(
  currencyByPosition: Map<string, string>,
  positionId: string,
): string {
  const currency = currencyByPosition.get(positionId);
  if (currency === undefined) {
    throw new Error(`Export: no position ${positionId} for a transaction`);
  }
  return currency;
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
