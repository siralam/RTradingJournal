import { exportFileName, exportStamp } from '@rtj/shared';
import { UTC_DATE_HEADER } from '../common/utc-date-header';
import { toCsv, type CsvColumn, type CsvColumnKind, type CsvFile } from './csv';
import type { ExportRecordType, ExportTransactionsResponseDto } from './dto';

/**
 * Every column any transactions CSV can have, with its kind (see `csv.ts`).
 * One flat row type keeps the merged file simple: a column that does not
 * apply to a row is just `null`, which is an empty cell.
 */
const COLUMN_KINDS = {
  recordType: 'text',
  date: 'text',
  symbol: 'text',
  quantity: 'decimal',
  price: 'decimal',
  currency: 'text',
  assetType: 'text',
  fees: 'decimal',
  transactionType: 'text',
  cashflowType: 'text',
  amount: 'decimal',
  fromCurrency: 'text',
  fromAmount: 'decimal',
  toCurrency: 'text',
  toAmount: 'decimal',
  fee: 'decimal',
  feeCurrency: 'text',
  remarks: 'text',
  tags: 'text',
  positionId: 'text',
} as const satisfies Record<string, CsvColumnKind>;

type ColumnKey = keyof typeof COLUMN_KINDS;
type FlatRow = Partial<Record<ColumnKey, string | null>>;

/** Header text where it is not the key itself. */
const HEADERS: Partial<Record<ColumnKey, string>> = {
  // Every date is a UTC time; the header says so, and the CSV import reads
  // a file with this header in UTC.
  date: UTC_DATE_HEADER,
};

// The transactions file starts with the CSV import's own columns
// (IMPORT_DESIGN.md §3), so its BUY/SELL rows can be imported again;
// `transactionType` is the import's direction column. The import ignores the
// columns after them. `positionId` tells apart two positions in the same
// symbol (the app keeps each one separately).
const TRANSACTION_KEYS: ColumnKey[] = [
  'date',
  'symbol',
  'quantity',
  'price',
  'currency',
  'transactionType',
  'assetType',
  'fees',
  'remarks',
  'amount',
  'tags',
  'positionId',
];
const CASHFLOW_KEYS: ColumnKey[] = [
  'date',
  'cashflowType',
  'amount',
  'currency',
  'remarks',
  'tags',
];
const FX_KEYS: ColumnKey[] = [
  'date',
  'fromCurrency',
  'fromAmount',
  'toCurrency',
  'toAmount',
  'fee',
  'feeCurrency',
  'remarks',
  'tags',
];
const MERGED_KEYS: ColumnKey[] = [
  'recordType',
  'date',
  'symbol',
  'quantity',
  'price',
  'currency',
  'transactionType',
  'assetType',
  'fees',
  'cashflowType',
  'amount',
  'fromCurrency',
  'fromAmount',
  'toCurrency',
  'toAmount',
  'fee',
  'feeCurrency',
  'remarks',
  'tags',
  'positionId',
];

const SINGLE_FILE_KEYS: Record<ExportRecordType, ColumnKey[]> = {
  transactions: TRANSACTION_KEYS,
  cashflows: CASHFLOW_KEYS,
  fxConversions: FX_KEYS,
};

/** Joins several tag names in one cell. */
export const TAG_SEPARATOR = '; ';

/**
 * Write the export rows as one CSV file. One kind → that kind's own columns;
 * `merge` → every kind in one file with a `recordType` column, oldest first.
 *
 * Dates are UTC times, `YYYY-MM-DD HH:mm:ss` (the format the CSV import
 * reads), under the `date (UTC)` header. The file name's date is the user's
 * own day (journal timezone).
 */
export function buildTransactionsCsv(
  data: ExportTransactionsResponseDto,
  types: readonly ExportRecordType[],
  merge: boolean,
  now: Date,
): CsvFile {
  // One file has one set of columns: several kinds only fit the merged
  // layout. Checked here too, since this is where a wrong file would be made.
  if (types.length === 0 || (!merge && types.length > 1)) {
    throw new Error('buildTransactionsCsv: one kind per file unless merged');
  }
  const flat: Array<FlatRow & { sortDate: string }> = [];
  for (const t of data.transactions ?? []) {
    flat.push({
      sortDate: t.date,
      recordType: 'transaction',
      date: utcDateTime(t.date),
      symbol: t.symbol,
      quantity: t.quantity,
      price: t.price,
      currency: t.currency,
      assetType: t.assetType,
      fees: t.fees,
      transactionType: t.transactionType,
      amount: t.amount,
      remarks: t.remarks,
      tags: t.tags.join(TAG_SEPARATOR),
      positionId: t.positionId,
    });
  }
  for (const c of data.cashflows ?? []) {
    flat.push({
      sortDate: c.date,
      recordType: 'cashflow',
      date: utcDateTime(c.date),
      cashflowType: c.cashflowType,
      amount: c.amount,
      currency: c.currency,
      remarks: c.remarks,
      tags: c.tags.join(TAG_SEPARATOR),
    });
  }
  for (const f of data.fxConversions ?? []) {
    flat.push({
      sortDate: f.date,
      recordType: 'fxConversion',
      date: utcDateTime(f.date),
      fromCurrency: f.fromCurrency,
      fromAmount: f.fromAmount,
      toCurrency: f.toCurrency,
      toAmount: f.toAmount,
      fee: f.fee,
      feeCurrency: f.feeCurrency,
      remarks: f.remarks,
      tags: f.tags.join(TAG_SEPARATOR),
    });
  }

  const stamp = exportStamp(now, data.timezone);
  if (merge && types.length > 1) {
    // Each kind is already oldest first; a stable sort on the UTC instant
    // interleaves them and keeps the order of equal times.
    flat.sort((a, b) =>
      a.sortDate < b.sortDate ? -1 : a.sortDate > b.sortDate ? 1 : 0,
    );
    return {
      filename: exportFileName('merged', stamp),
      body: toCsv(columnsFor(MERGED_KEYS), flat),
    };
  }
  const fileKeys = SINGLE_FILE_KEYS[types[0]];
  const keys = merge ? ['recordType' as const, ...fileKeys] : fileKeys;
  return {
    filename: exportFileName(types[0], stamp),
    body: toCsv(columnsFor(keys), flat),
  };
}

function columnsFor(keys: readonly ColumnKey[]): CsvColumn<FlatRow>[] {
  return keys.map((key) => ({
    header: HEADERS[key] ?? key,
    kind: COLUMN_KINDS[key],
    value: (row) => row[key] ?? null,
  }));
}

/** `YYYY-MM-DD HH:mm:ss` in UTC, from an ISO instant (to the second). */
function utcDateTime(iso: string): string {
  return new Date(iso).toISOString().slice(0, 19).replace('T', ' ');
}
