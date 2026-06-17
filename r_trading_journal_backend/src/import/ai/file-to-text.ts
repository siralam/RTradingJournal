import ExcelJS from 'exceljs';

/**
 * Convert a user-supplied csv/xlsx file to plain text suitable for an LLM prompt.
 *
 * Foundation for the (deferred) AI file-import extraction — NOT yet wired to any
 * user-facing endpoint. Today its only caller is the dev CLI
 * (`npm run import:convert`), so the input is owner-provided (trusted). When this
 * is later wired to the untrusted upload path, harden against decompression
 * ("zip bomb") + malformed-XML attacks (see TODO.md) — `MAX_CONVERT_BYTES` bounds
 * the COMPRESSED input only, not an xlsx's decompressed size.
 */

export type ImportFileKind = 'csv' | 'xlsx';

/** Upper bound on accepted input bytes (mirrors the import upload cap). */
export const MAX_CONVERT_BYTES = 10 * 1024 * 1024; // 10 MiB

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
): Promise<string> {
  if (buffer.length === 0) {
    throw new FileConversionError('EMPTY_FILE', 'The file is empty');
  }
  if (buffer.length > MAX_CONVERT_BYTES) {
    throw new FileConversionError('FILE_TOO_LARGE', 'The file is too large');
  }
  return kind === 'csv' ? csvToText(buffer) : xlsxToText(buffer);
}

/** CSV is already text: decode UTF-8, drop a BOM, normalise line endings. */
function csvToText(buffer: Buffer): string {
  let text = buffer.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // strip BOM
  return text.replace(/\r\n?/g, '\n').trimEnd();
}

/** Render each xlsx sheet as a labelled CSV-like block. */
async function xlsxToText(buffer: Buffer): Promise<string> {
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
  workbook.eachSheet((sheet) => {
    const lines: string[] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const fields: string[] = [];
      // includeEmpty fills gaps WITHIN the row's used span (leading blank
      // columns are not emitted — fine for LLM text, not a positional re-parse).
      row.eachCell({ includeEmpty: true }, (cell) => {
        fields.push(csvField(cellToString(cell.value)));
      });
      lines.push(fields.join(','));
    });
    blocks.push(`# Sheet: ${sheet.name}\n${lines.join('\n')}`);
  });

  return blocks.join('\n\n').trimEnd();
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
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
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
