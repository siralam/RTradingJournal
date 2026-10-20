import { isPlainDecimalString } from '../common/decimal';
import { partsInZone } from '../common/utils/timezone';

/**
 * A small CSV writer for the export files (RFC 4180, the format the CSV
 * import reads back).
 *
 * Each column says what kind of value it holds, and the writer treats the
 * two kinds differently:
 *
 * - `text`: anything a user typed or could have typed (remarks, symbols,
 *   tag names). A cell that starts with `=`, `+`, `-`, `@`, a tab or a
 *   carriage return gets a `'` in front. Without it, Excel and Google Sheets
 *   read the cell as a formula and run it when the file is opened ("CSV
 *   injection"). The `'` stays in the text, so a remark like "-5% stop"
 *   comes back as "'-5% stop" if the file is imported again.
 * - `decimal`: a number we produced ourselves. It is written as it is, so a
 *   negative number stays a number. It must be a plain decimal string; any
 *   other value is a bug in our code and throws, because writing it
 *   unescaped would bring the formula risk back.
 *
 * `null` is an empty cell: the value is missing or does not apply to the
 * row. It is never written as 0 (conventions #14).
 */
export type CsvColumnKind = 'text' | 'decimal';

export interface CsvColumn<Row> {
  header: string;
  kind: CsvColumnKind;
  value: (row: Row) => string | null;
}

/** Makes Excel read the file as UTF-8, so Chinese text shows correctly. */
const UTF8_BOM = '\uFEFF';
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;

export function csvCell(value: string | null, kind: CsvColumnKind): string {
  if (value === null) return '';
  let text = value;
  if (kind === 'decimal') {
    if (!isPlainDecimalString(text)) {
      throw new Error(
        `CSV decimal column got a non-decimal value: ${JSON.stringify(value)}`,
      );
    }
  } else if (FORMULA_START.test(text)) {
    text = `'${text}`;
  }
  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The whole file: BOM, a header row, then one row per item, CRLF line ends. */
export function toCsv<Row>(
  columns: readonly CsvColumn<Row>[],
  rows: readonly Row[],
): string {
  const lines = [columns.map((c) => csvCell(c.header, 'text')).join(',')];
  for (const row of rows) {
    lines.push(columns.map((c) => csvCell(c.value(row), c.kind)).join(','));
  }
  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`;
}

/** One file to download. */
export interface CsvFile {
  filename: string;
  body: string;
}

/** Every export file name starts with the app's name. */
export const EXPORT_FILE_PREFIX = 'r_trading_journal_';

/** `r_trading_journal_<name>_<YYYYMMDD>.csv` */
export function exportFileName(name: string, stamp: string): string {
  return `${EXPORT_FILE_PREFIX}${name}_${stamp}.csv`;
}

/** `YYYYMMDD` of `now` in `tz`, for a file name. */
export function zonedStamp(now: Date, tz: string): string {
  const p = partsInZone(now, tz);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(p.year, 4)}${pad(p.month)}${pad(p.day)}`;
}
