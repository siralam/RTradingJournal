import { isPlainDecimalString, Decimal } from '../../common/decimal';
import {
  instantFromZoneParts,
  partsInZone,
  type ZoneParts,
} from '../../common/utils/timezone';
import { SUPPORTED_CURRENCIES } from '../../portfolio/constants';
import {
  DEFAULT_IMPORT_ASSET_TYPE,
  DEFAULT_IMPORT_CURRENCY,
  DEFAULT_IMPORT_FEES,
  ImportRowError,
  type ImportField,
} from '../import.constants';
import type {
  ParsedCsv,
  ParsedCsvRow,
  StagedImportRow,
  StagedRowError,
} from './import-row.types';
import { normalizeNumericTicker } from '../../common/symbol';
import { isPenceQuote, PENCE_PER_POUND } from '../../common/pence-quote';

const SUPPORTED_CURRENCY_SET = new Set<string>(SUPPORTED_CURRENCIES);

// Strict date grammar: YYYY-MM-DD with an optional " HH:mm[:ss]" time.
// Ambiguous locale formats (03/04/2025) deliberately do not match.
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;

// Date-only rows anchor at noon in the import timezone so the local and UTC
// calendar dates stay aligned for every offset within ±12.
const NOON_HOUR = 12;

export interface ValidateRowsOptions {
  timezone: string; // already canonicalised by the caller
  now: Date; // injected for deterministic future-date checks + tests
}

/**
 * Pure validator: parsed CSV rows → canonical staged rows with per-row errors.
 * Framework-free, no DB. Symbol *resolution* (does this ticker exist? merge
 * target?) happens later in the service layer — here we only validate the
 * shape and resolve the date to a UTC instant.
 */
export function validateImportRows(
  parsed: ParsedCsv,
  options: ValidateRowsOptions,
): StagedImportRow[] {
  const effective = parsed.datesAreUtc
    ? { ...options, timezone: 'UTC' }
    : options;
  return parsed.rows.map((row) => validateRow(row, effective));
}

function validateRow(
  row: ParsedCsvRow,
  options: ValidateRowsOptions,
): StagedImportRow {
  const errors: StagedRowError[] = [];
  const get = (field: ImportField): string | undefined => row.cells[field];

  const date = resolveDate(get('date'), options, errors);
  const symbol = resolveSymbol(get('symbol'), errors);
  const assetType = resolveAssetType(get('assetType'), errors);
  const { type, quantity } = resolveTypeAndQuantity(
    get('quantity'),
    get('direction'),
    errors,
  );
  // GBp/GBX (pence sterling) is accepted as an explicit unit token and
  // normalized away at this parse boundary: the currency stages as GBP and
  // the row's money fields (price, fees) divide by 100 exactly once, so the
  // preview and everything downstream only ever see pounds (see
  // common/pence-quote.ts — a second ÷100 anywhere is a silent 100× error).
  const pence = isPenceQuote(get('currency'));
  const price = scalePenceToPounds(resolvePrice(get('price'), errors), pence);
  const fees = scalePenceToPounds(resolveFees(get('fees'), errors), pence);
  const currency = resolveCurrency(get('currency'), errors);
  const remarks = get('remarks') ?? null;

  return {
    rowNumber: row.rowNumber,
    date,
    symbol,
    assetType,
    type,
    quantity,
    price,
    fees,
    currency,
    remarks,
    errors,
  };
}

function resolveDate(
  raw: string | undefined,
  options: ValidateRowsOptions,
  errors: StagedRowError[],
): string | null {
  if (!raw) {
    errors.push({ code: ImportRowError.MISSING_DATE, field: 'date' });
    return null;
  }
  const parts = parseDateParts(raw);
  if (!parts) {
    errors.push({
      code: ImportRowError.INVALID_DATE_FORMAT,
      field: 'date',
      value: raw,
    });
    return null;
  }
  const instant = instantFromZoneParts(parts, options.timezone);
  // A real calendar mismatch (e.g. 2025-02-30) round-trips to a different day;
  // reject rather than silently rolling over.
  if (!isExactCalendarDate(instant, parts, options.timezone)) {
    errors.push({
      code: ImportRowError.INVALID_DATE_FORMAT,
      field: 'date',
      value: raw,
    });
    return null;
  }
  if (instant.getTime() > options.now.getTime()) {
    errors.push({
      code: ImportRowError.FUTURE_DATE,
      field: 'date',
      value: raw,
    });
    return null;
  }
  return instant.toISOString();
}

function parseDateParts(raw: string): ZoneParts | null {
  const timeMatch = DATE_TIME.exec(raw);
  if (timeMatch) {
    const [, y, mo, d, h, mi, s] = timeMatch;
    return {
      year: Number(y),
      month: Number(mo),
      day: Number(d),
      hour: Number(h),
      minute: Number(mi),
      second: s ? Number(s) : 0,
      ms: 0,
    };
  }
  const dateMatch = DATE_ONLY.exec(raw);
  if (dateMatch) {
    const [, y, mo, d] = dateMatch;
    return {
      year: Number(y),
      month: Number(mo),
      day: Number(d),
      hour: NOON_HOUR,
      minute: 0,
      second: 0,
      ms: 0,
    };
  }
  return null;
}

/**
 * Guard against out-of-range components the regex admits (month 13, day 31 in
 * February, hour 25): the instant produced for those rolls into another
 * calendar slot. Re-derive the wall-clock components in the same zone and
 * require an exact match.
 */
function isExactCalendarDate(
  instant: Date,
  parts: ZoneParts,
  tz: string,
): boolean {
  const actual = partsInZone(instant, tz);
  return (
    actual.year === parts.year &&
    actual.month === parts.month &&
    actual.day === parts.day &&
    actual.hour === parts.hour &&
    actual.minute === parts.minute &&
    actual.second === parts.second
  );
}

function resolveSymbol(
  raw: string | undefined,
  errors: StagedRowError[],
): string | null {
  if (!raw) {
    errors.push({ code: ImportRowError.MISSING_SYMBOL, field: 'symbol' });
    return null;
  }
  // Uppercase + leading-zero-normalise numeric exchange codes (0700.HK → 700.HK)
  // so the canonical form is what the preview shows AND what resolution/commit use.
  return normalizeNumericTicker(raw.toUpperCase());
}

function resolveAssetType(
  raw: string | undefined,
  errors: StagedRowError[],
): 'STOCK' | 'CRYPTO' | null {
  if (!raw) return DEFAULT_IMPORT_ASSET_TYPE;
  const upper = raw.toUpperCase();
  if (upper === 'STOCK' || upper === 'CRYPTO') return upper;
  if (upper === 'CUSTOM') {
    // A real asset type (ADR-51) that import doesn't support yet — reject
    // loudly with its own code rather than defaulting to STOCK (which would
    // run symbol resolution against a free-text ticker) or the generic
    // invalid-type error (which would wrongly tell the user the type doesn't
    // exist). Import support is deferred indefinitely — manual holdings are
    // added via the add-position dialog.
    errors.push({
      code: ImportRowError.CUSTOM_ASSET_IMPORT_UNSUPPORTED,
      field: 'assetType',
      value: raw,
    });
    return null;
  }
  errors.push({
    code: ImportRowError.INVALID_ASSET_TYPE,
    field: 'assetType',
    value: raw,
  });
  return null;
}

/**
 * Resolve transaction direction + magnitude (§3): a `direction` column, when
 * present, decides the type — `buy`/`long` → BUY, `sell`/`short` → SELL
 * (case-insensitive). A SELL/SHORT row may carry a negative quantity (the sign
 * agrees with the direction); a BUY/LONG row with a negative quantity is a
 * genuine contradiction → DIRECTION_SIGN_CONFLICT. With no direction column the
 * quantity sign decides (negative = SELL). Stored quantity is always the
 * positive magnitude — the sign lives in `type`, matching the Transaction write
 * model.
 */
function resolveTypeAndQuantity(
  rawQuantity: string | undefined,
  rawDirection: string | undefined,
  errors: StagedRowError[],
): { type: 'BUY' | 'SELL' | null; quantity: string | null } {
  let direction: 'BUY' | 'SELL' | null = null;
  if (rawDirection) {
    const lower = rawDirection.toLowerCase();
    if (lower === 'buy' || lower === 'long') direction = 'BUY';
    else if (lower === 'sell' || lower === 'short') direction = 'SELL';
    else {
      errors.push({
        code: ImportRowError.INVALID_DIRECTION,
        field: 'direction',
        value: rawDirection,
      });
    }
  }

  if (!rawQuantity) {
    errors.push({ code: ImportRowError.MISSING_QUANTITY, field: 'quantity' });
    return { type: direction, quantity: null };
  }
  if (!isPlainDecimalString(rawQuantity)) {
    errors.push({
      code: ImportRowError.INVALID_QUANTITY,
      field: 'quantity',
      value: rawQuantity,
    });
    return { type: direction, quantity: null };
  }

  const qty = new Decimal(rawQuantity);
  if (qty.isZero()) {
    errors.push({
      code: ImportRowError.ZERO_QUANTITY,
      field: 'quantity',
      value: rawQuantity,
    });
    return { type: direction, quantity: null };
  }

  const signFromQuantity: 'BUY' | 'SELL' = qty.isNegative() ? 'SELL' : 'BUY';

  if (rawDirection && direction) {
    // Explicit direction decides the type. A negative quantity only conflicts
    // with a BUY/LONG (the word says buy, the sign says sell); a SELL/SHORT
    // agrees with a negative sign, so it is accepted as the magnitude.
    if (direction === 'BUY' && qty.isNegative()) {
      errors.push({
        code: ImportRowError.DIRECTION_SIGN_CONFLICT,
        field: 'quantity',
        value: rawQuantity,
      });
      return { type: direction, quantity: null };
    }
    return { type: direction, quantity: qty.abs().toFixed() };
  }
  if (rawDirection && !direction) {
    // direction column present but unparseable — already flagged; still surface
    // the magnitude so the preview can show it.
    return { type: null, quantity: qty.abs().toFixed() };
  }
  return { type: signFromQuantity, quantity: qty.abs().toFixed() };
}

function resolvePrice(
  raw: string | undefined,
  errors: StagedRowError[],
): string | null {
  if (!raw) {
    errors.push({ code: ImportRowError.MISSING_PRICE, field: 'price' });
    return null;
  }
  if (!isPlainDecimalString(raw)) {
    errors.push({
      code: ImportRowError.INVALID_PRICE,
      field: 'price',
      value: raw,
    });
    return null;
  }
  if (new Decimal(raw).isNegative()) {
    errors.push({
      code: ImportRowError.NEGATIVE_PRICE,
      field: 'price',
      value: raw,
    });
    return null;
  }
  return raw;
}

function resolveFees(
  raw: string | undefined,
  errors: StagedRowError[],
): string | null {
  if (!raw) return DEFAULT_IMPORT_FEES;
  if (!isPlainDecimalString(raw)) {
    errors.push({
      code: ImportRowError.INVALID_FEES,
      field: 'fees',
      value: raw,
    });
    return null;
  }
  if (new Decimal(raw).isNegative()) {
    errors.push({
      code: ImportRowError.NEGATIVE_FEES,
      field: 'fees',
      value: raw,
    });
    return null;
  }
  return raw;
}

/** Exact pence→pounds division (Decimal, never float) for a pence-token row. */
function scalePenceToPounds(
  value: string | null,
  pence: boolean,
): string | null {
  if (!pence || value === null) return value;
  return new Decimal(value).div(PENCE_PER_POUND).toFixed();
}

function resolveCurrency(
  raw: string | undefined,
  errors: StagedRowError[],
): string | null {
  if (!raw) return DEFAULT_IMPORT_CURRENCY;
  // A pence token (GBp/GBX) declares a quotation unit, not a currency: the
  // row stages as real pounds (validateRow scales the money fields). Checked
  // BEFORE the uppercase below — uppercased, 'GBp' is indistinguishable from
  // genuine pounds.
  if (isPenceQuote(raw)) return 'GBP';
  const upper = raw.toUpperCase();
  if (!SUPPORTED_CURRENCY_SET.has(upper)) {
    errors.push({
      code: ImportRowError.INVALID_CURRENCY,
      field: 'currency',
      value: raw,
    });
    return null;
  }
  return upper;
}
