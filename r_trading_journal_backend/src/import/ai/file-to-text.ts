import ExcelJS from 'exceljs';
import { inspectZip, ZipInspectError } from './zip-inspect';
import { Decimal } from '../../common/decimal';

/**
 * Convert a user-supplied csv/xlsx file to plain text suitable for an LLM prompt.
 *
 * The input is UNTRUSTED (the AI import upload path). xlsx parsing is hardened
 * against a malicious workbook in three layers:
 *  1. A pre-parse ZIP central-directory scan (`inspectZip`) rejects a zip-bomb by
 *     its DECLARED uncompressed size BEFORE exceljs decompresses anything.
 *  2. Row / cell / output-char caps enforced DURING iteration bail early on a
 *     complexity explosion (and bound the materialised text).
 *  3. A wall-clock timeout around the whole parse so a pathological file cannot
 *     make the caller wait indefinitely.
 * Accepted RESIDUAL (documented, not fixed here): conversion runs on the request
 * thread and a Promise.race timeout cannot CANCEL exceljs's in-flight `load`, and
 * a lying-metadata bomb (declares small, inflates huge) slips past layer 1 — it
 * is bounded only by layers 2–3 + the upstream ≤2 MiB compressed cap. A hard
 * decompressed-byte cap at the inflate layer (custom unzip / streaming reader)
 * stays a deeper follow-up if the compressed cap is ever raised.
 *
 * Rejected: the `xlsx` (SheetJS) npm package — stale on npm, with CVE-2023-30533
 * and CVE-2024-22363. Also rejected: ExcelJS's streaming `WorkbookReader` for
 * the zip-bomb problem — `styles:'ignore'` returns date cells as serial numbers
 * (it silently changes the text the model reads) and `styles:'cache'` brings the
 * memory cost back. A zip library (yauzl) was rejected in favour of the small
 * hand-written central-directory scan; the during-parse caps and the timeout are
 * the backstop if that scan ever mis-parses. Think again before "fixing" the
 * lying-metadata residual with a streaming reader.
 */

export type ImportFileKind = 'csv' | 'xlsx';

/** Upper bound on accepted input bytes (mirrors the import upload cap). */
export const MAX_CONVERT_BYTES = 10 * 1024 * 1024; // 10 MiB

/** Caps applied while reading an xlsx — defaulted in prod, overridable in tests. */
export interface XlsxLimits {
  /** Reject when the archive's entries DECLARE more than this decompressed (bytes). */
  maxDeclaredUncompressedBytes: number;
  /** Reject when the archive declares more than this many entries. */
  maxEntries: number;
  /** Reject when more than this many rows are read across the workbook. */
  maxRows: number;
  /** Reject when more than this many cells are read across the workbook. */
  maxCells: number;
  /** Reject when the converted text would exceed this many characters. */
  maxOutputChars: number;
  /** Abort a single xlsx parse that runs longer than this (ms). */
  parseTimeoutMs: number;
}

export const DEFAULT_XLSX_LIMITS: XlsxLimits = {
  maxDeclaredUncompressedBytes: 50 * 1024 * 1024, // 50 MiB
  maxEntries: 1024, // a real xlsx has a few dozen zip entries
  maxRows: 20_000, // same ceiling as the CSV route's MAX_IMPORT_ROWS
  maxCells: 1_000_000,
  maxOutputChars: 4_000_000, // ≈ the caller-side AI_IMPORT_MAX_CONVERTED_CHARS
  parseTimeoutMs: 10_000,
};

/** A controlled conversion failure carrying a machine code. */
export class FileConversionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'FileConversionError';
  }
}

/** Detect the supported kind from a filename extension (`null` = unsupported). */
export function detectFileKind(filename: string): ImportFileKind | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.xlsx')) return 'xlsx';
  return null;
}

/** Convert a file buffer of the given kind to plain text. */
export async function fileToPlainText(
  buffer: Buffer,
  kind: ImportFileKind,
  limits: XlsxLimits = DEFAULT_XLSX_LIMITS,
): Promise<string> {
  if (buffer.length === 0) {
    throw new FileConversionError('EMPTY_FILE', 'The file is empty');
  }
  if (buffer.length > MAX_CONVERT_BYTES) {
    throw new FileConversionError('FILE_TOO_LARGE', 'The file is too large');
  }
  return kind === 'csv' ? csvToText(buffer) : xlsxToText(buffer, limits);
}

/** CSV is already text: decode UTF-8, drop a BOM, normalise line endings. */
function csvToText(buffer: Buffer): string {
  let text = buffer.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // strip BOM
  return text.replace(/\r\n?/g, '\n').trimEnd();
}

/** Render each xlsx sheet as a labelled CSV-like block (hardened, see header). */
async function xlsxToText(buffer: Buffer, limits: XlsxLimits): Promise<string> {
  // Layer 1: reject a zip-bomb by its declared uncompressed size before exceljs
  // decompresses a single byte.
  try {
    inspectZip(buffer, {
      maxEntries: limits.maxEntries,
      maxDeclaredUncompressedBytes: limits.maxDeclaredUncompressedBytes,
    });
  } catch (err) {
    if (err instanceof ZipInspectError) {
      // A non-zip buffer is just an unreadable xlsx; the size/structure rejects
      // are surfaced as "too large" so the user knows to shrink/split the file.
      throw err.code === 'NOT_A_ZIP'
        ? new FileConversionError(
            'MALFORMED_XLSX',
            'Could not read the spreadsheet file',
          )
        : new FileConversionError(
            'XLSX_TOO_LARGE',
            'The spreadsheet is too large to read safely',
          );
    }
    throw err;
  }

  // Layer 3: bound the wall-clock of the parse (layer 2 caps live inside).
  return withTimeout(
    parseXlsx(buffer, limits),
    limits.parseTimeoutMs,
    () =>
      new FileConversionError(
        'XLSX_TOO_COMPLEX',
        'Reading the spreadsheet timed out',
      ),
  );
}

/** Load + render an xlsx, enforcing row/cell/char caps during iteration (layer 2). */
async function parseXlsx(buffer: Buffer, limits: XlsxLimits): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  try {
    // exceljs accepts a Node Buffer here despite the ArrayBuffer-ish type.
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new FileConversionError(
      'MALFORMED_XLSX',
      'Could not read the spreadsheet file',
    );
  }

  const blocks: string[] = [];
  let rows = 0;
  let cells = 0;
  let chars = 0;
  workbook.eachSheet((sheet) => {
    const lines: string[] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      if (++rows > limits.maxRows) {
        throw new FileConversionError(
          'XLSX_TOO_COMPLEX',
          'The spreadsheet has too many rows',
        );
      }
      const fields: string[] = [];
      // includeEmpty fills gaps WITHIN the row's used span (leading blank
      // columns are not emitted — fine for LLM text, not a positional re-parse).
      row.eachCell({ includeEmpty: true }, (cell) => {
        if (++cells > limits.maxCells) {
          throw new FileConversionError(
            'XLSX_TOO_COMPLEX',
            'The spreadsheet has too many cells',
          );
        }
        const field = csvField(cellToString(cell.value));
        chars += field.length + 1; // +1 for the joining separator/newline
        if (chars > limits.maxOutputChars) {
          throw new FileConversionError(
            'XLSX_TOO_COMPLEX',
            'The spreadsheet is too large to read',
          );
        }
        fields.push(field);
      });
      lines.push(fields.join(','));
    });
    blocks.push(`# Sheet: ${sheet.name}\n${lines.join('\n')}`);
  });

  return blocks.join('\n\n').trimEnd();
}

/**
 * Race `work` against a timeout, returning `onTimeout()`'s error if it wins.
 * NOTE: this bounds how long we WAIT — it cannot cancel `work`, which keeps
 * running in the background (an accepted residual; see the file header).
 */
function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  onTimeout: () => Error,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** Flatten an exceljs cell value to a string (never fabricates — empty stays ""). */
function cellToString(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text;
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((r) => r.text ?? '').join('');
    }
    // Formula cell: the cached `result` may itself be a Date / error object.
    if ('result' in value) return scalarToString(value.result);
    if ('error' in value) return scalarToString(value.error);
    return '';
  }
  return scalarToString(value);
}

/** Stringify a scalar cell-ish value, narrowing away non-stringifiable objects. */
function scalarToString(v: unknown): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string') return v;
  // A number goes through Decimal so it is written in plain digits: JS
  // `String(n)` turns anything below 1e-6 into exponent form (1 satoshi →
  // "1e-8"), which the import's decimal check then rejects. Decimal reads the
  // number's shortest exact form, so no digit is added or lost.
  if (typeof v === 'number') {
    return Number.isFinite(v) ? new Decimal(v).toFixed() : String(v);
  }
  if (typeof v === 'boolean') return String(v);
  // A formula error result is { error: '#REF!' }-shaped; surface the code.
  if (typeof v === 'object' && 'error' in v) {
    const code = (v as { error: unknown }).error;
    return typeof code === 'string' ? code : '';
  }
  return '';
}

/** RFC-4180 quoting so a cell containing a comma/quote/newline stays one field. */
function csvField(s: string): string {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
