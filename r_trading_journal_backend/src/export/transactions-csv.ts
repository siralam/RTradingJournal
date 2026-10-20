import { partsInZone } from '../common/utils/timezone';
import {
  exportFileName,
  toCsv,
  type CsvColumn,
  type CsvColumnKind,
} from './csv';
import type { ExportRecordType, ExportTransactionsResponseDto } from './dto';

export interface CsvFile {
  filename: string;
  body: string;
}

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
  direction: 'text',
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
  timezone: 'text',
  id: 'text',
  positionId: 'text',
} as const satisfies Record<string, CsvColumnKind>;

type ColumnKey = keyof typeof COLUMN_KINDS;
type FlatRow = Partial<Record<ColumnKey, string | null>>;

// The transactions file starts with the CSV import's own columns
// (IMPORT_DESIGN.md §3), so its BUY/SELL rows can be imported again. The
// import ignores the extra columns after them.
const TRANSACTION_KEYS: ColumnKey[] = [
  'date',
  'symbol',
  'quantity',
  'price',
  'currency',
  'direction',
  'assetType',
  'fees',
  'remarks',
  'transactionType',
  'amount',
  'tags',
  'timezone',
  'id',
  'positionId',
];
const CASHFLOW_KEYS: ColumnKey[] = [
  'date',
  'cashflowType',
  'amount',
  'currency',
  'remarks',
  'tags',
  'timezone',
  'id',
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
  'timezone',
  'id',
];
const MERGED_KEYS: ColumnKey[] = [
  'recordType',
  'date',
  'symbol',
  'quantity',
  'price',
  'currency',
  'direction',
  'assetType',
  'fees',
  'transactionType',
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
  'timezone',
  'id',
  'positionId',
];

const SINGLE_FILE: Record<
  ExportRecordType,
  { keys: ColumnKey[]; name: string }
> = {
  transactions: { keys: TRANSACTION_KEYS, name: 'transactions_positions' },
  cashflows: { keys: CASHFLOW_KEYS, name: 'transactions_cashflows' },
  fxConversions: { keys: FX_KEYS, name: 'transactions_fx_conversions' },
};

/** Joins several tag names in one cell. */
export const TAG_SEPARATOR = '; ';

/**
 * Write the export rows as one CSV file. One kind → that kind's own columns;
 * `merge` → every kind in one file with a `recordType` column, oldest first.
 *
 * Dates are written as `YYYY-MM-DD HH:mm:ss` in the user's journal timezone
 * (the format the CSV import reads), with that timezone in its own column.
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
  const tz = data.timezone;
  const flat: Array<FlatRow & { sortDate: string }> = [];
  for (const t of data.transactions ?? []) {
    flat.push({
      sortDate: t.date,
      recordType: 'transaction',
      date: zonedDateTime(t.date, tz),
      symbol: t.symbol,
      quantity: t.quantity,
      price: t.price,
      currency: t.currency,
      direction:
        t.transactionType === 'BUY'
          ? 'buy'
          : t.transactionType === 'SELL'
            ? 'sell'
            : null,
      assetType: t.assetType,
      fees: t.fees,
      transactionType: t.transactionType,
      amount: t.amount,
      remarks: t.remarks,
      tags: t.tags.join(TAG_SEPARATOR),
      timezone: tz,
      id: t.id,
      positionId: t.positionId,
    });
  }
  for (const c of data.cashflows ?? []) {
    flat.push({
      sortDate: c.date,
      recordType: 'cashflow',
      date: zonedDateTime(c.date, tz),
      cashflowType: c.cashflowType,
      amount: c.amount,
      currency: c.currency,
      remarks: c.remarks,
      tags: c.tags.join(TAG_SEPARATOR),
      timezone: tz,
      id: c.id,
    });
  }
  for (const f of data.fxConversions ?? []) {
    flat.push({
      sortDate: f.date,
      recordType: 'fxConversion',
      date: zonedDateTime(f.date, tz),
      fromCurrency: f.fromCurrency,
      fromAmount: f.fromAmount,
      toCurrency: f.toCurrency,
      toAmount: f.toAmount,
      fee: f.fee,
      feeCurrency: f.feeCurrency,
      remarks: f.remarks,
      tags: f.tags.join(TAG_SEPARATOR),
      timezone: tz,
      id: f.id,
    });
  }

  const stamp = zonedStamp(now, tz);
  if (merge && types.length > 1) {
    // Each kind is already oldest first; a stable sort on the UTC instant
    // interleaves them and keeps the order of equal times.
    flat.sort((a, b) =>
      a.sortDate < b.sortDate ? -1 : a.sortDate > b.sortDate ? 1 : 0,
    );
    return {
      filename: exportFileName('transactions_all_types', stamp),
      body: toCsv(columnsFor(MERGED_KEYS), flat),
    };
  }
  const file = SINGLE_FILE[types[0]];
  const keys = merge ? ['recordType' as const, ...file.keys] : file.keys;
  return {
    filename: exportFileName(file.name, stamp),
    body: toCsv(columnsFor(keys), flat),
  };
}

function columnsFor(keys: readonly ColumnKey[]): CsvColumn<FlatRow>[] {
  return keys.map((key) => ({
    header: key,
    kind: COLUMN_KINDS[key],
    value: (row) => row[key] ?? null,
  }));
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** `YYYY-MM-DD HH:mm:ss` wall-clock time in `tz`. */
function zonedDateTime(iso: string, tz: string): string {
  const p = partsInZone(new Date(iso), tz);
  return (
    `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)} ` +
    `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`
  );
}

/** `YYYYMMDD` of `now` in `tz`, for the file name. */
function zonedStamp(now: Date, tz: string): string {
  const p = partsInZone(now, tz);
  return `${pad(p.year, 4)}${pad(p.month)}${pad(p.day)}`;
}
