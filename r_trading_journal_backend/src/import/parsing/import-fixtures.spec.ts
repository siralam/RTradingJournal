import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseImportCsv } from './csv-parser';
import { validateImportRows } from './row-validator';
import { ImportRowError, type ImportRowErrorCode } from '../import.constants';

/**
 * Corpus integration spec over the real CSV fixtures in `__fixtures__/` — the
 * same files used for manual QA (`~/Downloads/rtj-import-tests/`), mirrored here
 * byte-for-byte so manual and CI testing stay in lock-step.
 *
 * WHAT THIS SPEC OWNS (and the per-rule specs do NOT): the `parseImportCsv` →
 * `validateImportRows` SEAM and the whole-file AGGREGATE. `row-validator.spec.ts`
 * hand-builds `cells` and bypasses the parser, asserting one rule per row;
 * `csv-parser.spec.ts` stops at the parsed shape. Nothing runs a real CSV string
 * through BOTH stages and asserts the file-level outcome (row counts across an
 * embedded newline, ragged-row defaulting, the clean/error split of a realistic
 * mixed file). That integration contract is this spec's job.
 *
 * Scope is deliberately COARSE — `{ totalRows, cleanCount, errorCodes multiset }`
 * — never per-row positional detail (that stays the inline specs' responsibility,
 * so the two layers don't duplicate). Fixtures whose outcome is ALREADY fully
 * pinned inline (every file-level reject, the single-rule row errors, the happy
 * paths) are intentionally excluded — see the task note for the full analysis.
 * Resolution-dependent fixtures (crypto/regional/ad-hoc-search) need a DB +
 * market-data and cannot be asserted by this pure pipeline — those are a
 * deferred Tier-2 e2e (TODO.md), not here.
 *
 * The expected outcomes below are a HAND-AUTHORED oracle (the fixture README +
 * direct verification), never a generated snapshot — a snapshot would silently
 * bless whatever the code does today, defeating the point of an expectation.
 */

// Fixed clock: every fixture date is in the past relative to this, so the corpus
// is wall-clock independent (none of the 7 selected fixtures exercises
// FUTURE_DATE — that code is pinned in row-validator.spec.ts). Never `new Date()`.
const NOW = new Date('2026-06-16T00:00:00Z');

interface FixtureExpectation {
  /** Filename under `__fixtures__/` (kept identical to the manual QA set). */
  file: string;
  /** Why this fixture earns a place here — the coverage no inline spec gives. */
  why: string;
  /** Data rows the parser yields (header excluded). */
  totalRows: number;
  /** Rows with zero validation errors (committable, pre-resolution). */
  cleanCount: number;
  /**
   * Multiset of row-error codes across all rows, order-independent (asserted as a
   * sorted set vs a sorted set). Listed in file-row order purely as a reading aid
   * — the inline `// abc` / `// 1e3` annotations name the input behind each code,
   * they are NOT a positional claim.
   */
  errorCodes: ImportRowErrorCode[];
}

const FIXTURES: FixtureExpectation[] = [
  {
    file: '09_happy_quoted_fields_rfc4180.csv',
    why: 'RFC-4180 quoting: a remarks field spans an embedded newline + doubled "" quotes — the parser must keep 4 logical rows (not 5) across the physical line break.',
    totalRows: 4,
    cleanCount: 4,
    errorCodes: [],
  },
  {
    file: '12_edge_header_only.csv',
    why: 'A valid header with no data rows yields a 0-row session (not a file-level reject, not a phantom empty row).',
    totalRows: 0,
    cleanCount: 0,
    errorCodes: [],
  },
  {
    file: '18_rowfail_quantity.csv',
    why: 'Scientific notation (1e3) + alpha (abc) + thousands-separator ("1,000") all reject as INVALID_QUANTITY — 1e3 matters because decimal.js WOULD parse it as 1000, so the rejection is a deliberate guard pinned nowhere else.',
    totalRows: 6,
    cleanCount: 1,
    errorCodes: [
      ImportRowError.MISSING_QUANTITY,
      ImportRowError.INVALID_QUANTITY, // abc
      ImportRowError.ZERO_QUANTITY,
      ImportRowError.INVALID_QUANTITY, // "1,000"
      ImportRowError.INVALID_QUANTITY, // 1e3
    ],
  },
  {
    file: '19_rowfail_price_fees.csv',
    why: 'INVALID_PRICE and INVALID_FEES (non-numeric) are asserted nowhere in the inline specs — this is their only coverage.',
    totalRows: 6,
    cleanCount: 1,
    errorCodes: [
      ImportRowError.MISSING_PRICE,
      ImportRowError.NEGATIVE_PRICE,
      ImportRowError.INVALID_PRICE, // abc
      ImportRowError.NEGATIVE_FEES,
      ImportRowError.INVALID_FEES, // xyz
    ],
  },
  {
    file: '24_mixed_valid_and_invalid.csv',
    why: 'A realistic mixed file: the whole-file clean/error split (5 valid incl. a crypto row, 3 skipped) through the full pipeline — the aggregate no single-row test captures.',
    totalRows: 8,
    cleanCount: 5,
    errorCodes: [
      ImportRowError.MISSING_QUANTITY,
      ImportRowError.NEGATIVE_PRICE,
      ImportRowError.INVALID_DIRECTION,
    ],
  },
  {
    file: '25_edge_all_invalid.csv',
    why: 'The 0-clean boundary — the exact precondition the commit path rejects with IMPORT_NO_VALID_ROWS.',
    totalRows: 4,
    cleanCount: 0,
    errorCodes: [
      ImportRowError.MISSING_DATE,
      ImportRowError.MISSING_SYMBOL,
      ImportRowError.ZERO_QUANTITY,
      ImportRowError.NEGATIVE_PRICE,
    ],
  },
  {
    file: '26_edge_ragged_rows.csv',
    why: 'Ragged rows: a short row (missing trailing cells → defaults) and a row with an extra trailing cell (ignored) both stay clean — the parser must relax column count without erroring.',
    totalRows: 3,
    cleanCount: 3,
    errorCodes: [],
  },
];

describe('import CSV fixtures — parse + validate aggregate (corpus)', () => {
  it.each(FIXTURES)(
    '$file → $why',
    ({ file, totalRows, cleanCount, errorCodes }) => {
      const csv = readFileSync(join(__dirname, '__fixtures__', file), 'utf8');

      const parsed = parseImportCsv(csv);
      const rows = validateImportRows(parsed, { timezone: 'UTC', now: NOW });

      const clean = rows.filter((r) => r.errors.length === 0).length;
      const codes = rows.flatMap((r) => r.errors.map((e) => e.code)).sort();

      expect(rows).toHaveLength(totalRows);
      // Row numbers stay contiguous 1..N through the parse seam — this is what
      // pins fixture 09's embedded newline (must NOT split into a phantom 5th
      // row) and fixture 26's ragged rows (must NOT shift the numbering).
      expect(rows.map((r) => r.rowNumber)).toEqual(
        Array.from({ length: totalRows }, (_, i) => i + 1),
      );
      expect(clean).toBe(cleanCount);
      expect(codes).toEqual([...errorCodes].sort());
    },
  );
});
