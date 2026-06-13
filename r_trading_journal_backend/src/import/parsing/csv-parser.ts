import { parse } from 'csv-parse/sync';
import {
  HEADER_ALIASES,
  ImportFileError,
  MAX_IMPORT_ROWS,
  REQUIRED_IMPORT_FIELDS,
  type ImportField,
} from '../import.constants';
import {
  ImportFileException,
  type ParsedCsv,
  type ParsedCsvRow,
} from './import-row.types';

/**
 * Pure CSV-text → canonical rows parser. Framework-free; no DB, no I/O. Maps
 * the header to canonical fields (aliases + required-column + unknown-column +
 * duplicate-column checks), then emits one `ParsedCsvRow` per data row with
 * trimmed cell strings keyed by canonical field. File-level problems throw
 * `ImportFileException` (no session is created); per-cell *validation* is the
 * row-validator's job, not the parser's.
 */
export function parseImportCsv(csvText: string): ParsedCsv {
  const normalizedText = stripBom(csvText);
  if (normalizedText.trim().length === 0) {
    throw new ImportFileException(ImportFileError.EMPTY_FILE);
  }

  let records: string[][];
  try {
    records = parse(normalizedText, {
      columns: false, // we map the header ourselves (alias support)
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true, // ragged rows handled per-row below
      bom: true,
    }) as string[][];
  } catch {
    // csv-parse throws on structurally broken input (e.g. an unterminated
    // quoted field). Surface as a single file-level error rather than leaking
    // the library's message.
    throw new ImportFileException(ImportFileError.MALFORMED_CSV);
  }

  if (records.length === 0) {
    throw new ImportFileException(ImportFileError.EMPTY_FILE);
  }

  const [headerRow, ...dataRows] = records;
  const fieldByColumn = mapHeader(headerRow);

  if (dataRows.length > MAX_IMPORT_ROWS) {
    throw new ImportFileException(
      ImportFileError.TOO_MANY_ROWS,
      String(dataRows.length),
    );
  }

  const fields = [
    ...new Set(fieldByColumn.filter((f): f is ImportField => !!f)),
  ];
  const rows: ParsedCsvRow[] = dataRows.map((columns, index) => {
    const cells: Partial<Record<ImportField, string>> = {};
    fieldByColumn.forEach((field, colIdx) => {
      if (!field) return;
      const raw = columns[colIdx];
      if (raw === undefined) return;
      const value = raw.trim();
      // First non-empty wins if a field somehow maps twice (mapHeader already
      // rejects duplicates, so this is just defensive).
      if (value.length > 0 && cells[field] === undefined) {
        cells[field] = value;
      }
    });
    return { rowNumber: index + 1, cells };
  });

  return { fields, rows };
}

/**
 * Map each header column to a canonical field (or null for an ignored empty
 * column). Throws on unknown columns, duplicate canonical mappings, or a
 * missing required column.
 */
function mapHeader(headerRow: string[]): (ImportField | null)[] {
  const seen = new Set<ImportField>();
  const mapped = headerRow.map((rawHeader) => {
    const key = rawHeader.trim().toLowerCase().replace(/\s+/g, '');
    if (key.length === 0) return null; // tolerate a trailing empty header cell
    const field = HEADER_ALIASES[key];
    if (!field) {
      throw new ImportFileException(
        ImportFileError.UNKNOWN_COLUMN,
        rawHeader.trim(),
      );
    }
    if (seen.has(field)) {
      throw new ImportFileException(ImportFileError.DUPLICATE_COLUMN, field);
    }
    seen.add(field);
    return field;
  });

  for (const required of REQUIRED_IMPORT_FIELDS) {
    if (!seen.has(required)) {
      throw new ImportFileException(
        ImportFileError.MISSING_REQUIRED_COLUMN,
        required,
      );
    }
  }
  return mapped;
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
