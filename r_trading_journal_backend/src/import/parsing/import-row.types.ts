import type {
  ImportField,
  ImportRowErrorCode,
  ImportResolutionErrorCode,
  ImportFileErrorCode,
} from '../import.constants';

/**
 * Canonical staged-row shape (IMPORT_DESIGN.md §4) — the convergence point both
 * the CSV route and the (later) AI route produce. Decimal/quantity/price/fees
 * cross the wire as decimal strings (convention #9). Fields that failed to
 * parse are `null` and carry a matching entry in `errors` (never a fabricated
 * default — convention #14). A row with a non-empty `errors` blocks commit.
 */
export interface StagedImportRow {
  rowNumber: number; // 1-based DATA row (header excluded)
  date: string | null; // resolved ISO-8601 UTC instant
  symbol: string | null; // uppercased
  assetType: 'STOCK' | 'CRYPTO' | null;
  type: 'BUY' | 'SELL' | null;
  quantity: string | null; // positive decimal string (magnitude; sign is in `type`)
  price: string | null; // decimal string (≥ 0)
  fees: string | null; // decimal string (≥ 0); defaults to "0"
  currency: string | null;
  remarks: string | null;
  errors: StagedRowError[];
}

export interface StagedRowError {
  // Validation codes come from the pure validator; resolution codes
  // (INVALID_STOCK_SYMBOL, …) are added later by the symbol resolver.
  code: ImportRowErrorCode | ImportResolutionErrorCode;
  // Which field the error is about (omitted for whole-row errors).
  field?: ImportField;
  // The offending raw input, so the preview can show the user what to fix
  // without re-storing every clean cell.
  value?: string;
}

/**
 * Per-symbol resolution outcome shown in the preview (IMPORT_DESIGN.md §6):
 * one entry per distinct (symbol, assetType, currency) group. `action` is the
 * commit intent (merge into an existing position, or create a new one); `null`
 * when the symbol could not be resolved (`error` is then set and every row in
 * the group also carries that error).
 */
export interface StagedImportSymbol {
  symbol: string;
  assetType: 'STOCK' | 'CRYPTO';
  currency: string;
  rowCount: number;
  action: 'MERGE' | 'CREATE' | null;
  error?: ImportResolutionErrorCode;
  // STOCK resolution
  canonicalSymbol?: string;
  exchangeId?: string;
  exchangeName?: string;
  // The instrument's actual trading currency — set ONLY on a
  // STOCK_CURRENCY_MISMATCH, so the UI can say "listed in {actual}, not
  // {currency}". Distinct from `currency` (what the row declared).
  actualCurrency?: string;
  // CRYPTO resolution
  cryptoAssetId?: string;
  // MERGE target (an existing live position)
  positionId?: string;
}

/** Group key used to dedupe rows for resolution. */
export interface ImportSymbolGroupKey {
  symbol: string;
  assetType: 'STOCK' | 'CRYPTO';
  currency: string;
}

/**
 * A parsed-but-not-yet-validated CSV row: original cell strings keyed by
 * canonical field, plus the 1-based data row number. Produced by the parser,
 * consumed by the validator.
 */
export interface ParsedCsvRow {
  rowNumber: number;
  cells: Partial<Record<ImportField, string>>;
}

export interface ParsedCsv {
  // Canonical fields present in the header, in file order.
  fields: ImportField[];
  rows: ParsedCsvRow[];
  // Display names of header columns that matched no canonical field/alias and
  // were dropped (deduped). Shown as a non-fatal "ignored columns" note in the
  // preview — an unrecognised column never fails the upload.
  ignoredColumns: string[];
}

/**
 * Thrown by the parser for file-level failures (bad header, malformed CSV,
 * too many rows). The caller maps `code` to an HTTP 4xx and creates NO session.
 */
export class ImportFileException extends Error {
  constructor(
    public readonly code: ImportFileErrorCode,
    // Optional machine detail (e.g. the offending/missing column name) for the
    // frontend to interpolate. Not user-facing prose.
    public readonly detail?: string,
  ) {
    super(code);
    this.name = 'ImportFileException';
  }
}
