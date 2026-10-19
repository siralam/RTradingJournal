import { normalizeNumericTicker } from '../../common/symbol';

/**
 * Pure parser + mapper for HKEX's `ListOfSecurities.xlsx` sheet XML.
 *
 * The workbook's `xl/worksheets/sheet1.xml` (already extracted by `hkex-zip.ts`)
 * is parsed HERE with plain string/regex scanning — NOT exceljs, which cannot
 * read this file (see hkex-zip.ts). Cells are matched by the HEADER ROW's label
 * text (located by the literal "Stock Code"), NOT by a fixed row/column index,
 * so a reordered/inserted column does not silently mis-map. If the header row or
 * any required column is missing the parser THROWS — a format change surfaces
 * loudly (never a silent empty result).
 *
 * The file uses an `x:` element-name prefix throughout, and inline strings
 * (`<x:is><x:t>…`) for the header + data text cells; both are handled (all runs
 * of a rich-text cell are concatenated). It also uses SHARED strings (`t="s"`,
 * whose `<x:v>` holds an index, not text) — but ONLY for the junk title/date rows
 * ABOVE the header. If a `t="s"` cell ever appears in one of the four columns we
 * READ, the parser THROWS (scoped guard) rather than silently emit the numeric
 * shared-string index as if it were a stock code / name / category / currency.
 */

/** HKEX "Category" values we keep. Everything else (warrants, CBBCs, debt) is dropped. */
export const HKEX_IN_SCOPE_CATEGORIES: ReadonlySet<string> = new Set([
  'Equity',
  'Exchange Traded Products',
  'Real Estate Investment Trusts',
]);

/** HKEX "Trading Currency" labels that are not ISO 4217 codes → canonical ISO. */
const CURRENCY_LABEL_TO_ISO: Readonly<Record<string, string>> = { RMB: 'CNY' };

/** The exchange suffix for every HKEX-listed canonical symbol. */
const HK_SUFFIX = '.HK';

/** Header labels we require; absence of any one throws. */
const HEADER_STOCK_CODE = 'Stock Code';
const HEADER_NAME = 'Name of Securities';
const HEADER_CATEGORY = 'Category';
const HEADER_CURRENCY = 'Trading Currency';

/** A raw, un-filtered HKEX row (numeric stock code only), values as-in-file. */
export interface HkexRawRow {
  code: string; // zero-padded, e.g. "00700"
  name: string; // English, uppercase, may be ""
  category: string; // e.g. "Equity"
  tradingCurrency: string; // file label, e.g. "HKD" / "USD" / "RMB"
}

/** One in-scope, massaged HKEX security ready for the `stock_assets` master. */
export interface HkexStockAssetSeed {
  canonicalSymbol: string; // e.g. "700.HK", "80700.HK" (leading zeros stripped)
  name: string | null; // null when the file's name is blank (ADR-27 pending marker)
  currency: string; // ISO: "HKD" / "USD" / "CNY"
}

/** Result of the filter+massage step: the seeds plus the count of visible drops. */
export interface HkexSeedResult {
  seeds: HkexStockAssetSeed[];
  /** In-scope rows dropped because they carry no trading currency (should be 0). */
  skippedNoCurrency: number;
}

/** A controlled parse failure (format drift) — surfaces loudly, never silent. */
export class HkexParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HkexParseError';
  }
}

const ROW_RE = /<x:row [^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/x:row>/g;
// Matches EITHER a self-closing `<x:c r="D4"/>` (group 2 undefined) OR a full
// `<x:c …>…</x:c>` (group 2 = body). The `(?:\/>|>…)` alternation is essential:
// a plain `<x:c …>([\s\S]*?)</x:c>` would let a self-closing cell swallow the
// NEXT cell (its `/>` is not a close tag), mis-mapping columns AND hiding a
// following shared-string cell from the scoped guard.
const CELL_RE = /<x:c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/x:c>)/g;
const CELL_REF_RE = /\br="([A-Z]+)\d+"/;
const SHARED_STRING_ATTR_RE = /\bt="s"/;
const INLINE_TEXT_RE = /<x:t[^>]*>([\s\S]*?)<\/x:t>/g;
const VALUE_RE = /<x:v[^>]*>([\s\S]*?)<\/x:v>/;

/** One parsed cell: its display text plus whether it was a shared-string cell. */
interface CellVal {
  text: string;
  shared: boolean;
}

/** Decode the XML entities HKEX names can contain (named + decimal numeric refs). */
function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&'); // must be last so "&amp;lt;" → "&lt;", not "<"
}

/** Column letter → {text, shared} for one row body. */
function cellsOf(rowBody: string): Map<string, CellVal> {
  const cells = new Map<string, CellVal>();
  for (const m of rowBody.matchAll(CELL_RE)) {
    const attrs = m[1];
    const body = m[2] ?? ''; // undefined for a self-closing <x:c/> → empty cell
    const ref = CELL_REF_RE.exec(attrs);
    if (!ref) continue; // no A1-style ref → implicit position, unsupported → skip
    const col = ref[1];
    const shared = SHARED_STRING_ATTR_RE.test(attrs);
    // Concatenate ALL inline text runs (rich text); else fall back to a raw <x:v>.
    const runs = [...body.matchAll(INLINE_TEXT_RE)].map((t) => t[1]);
    const raw =
      runs.length > 0 ? runs.join('') : (VALUE_RE.exec(body)?.[1] ?? '');
    cells.set(col, { text: decodeXmlEntities(raw).trim(), shared });
  }
  return cells;
}

/**
 * Parse the sheet XML into raw rows keyed by header label. Every row with a
 * purely-numeric stock code is returned (no category filter yet).
 *
 * @throws HkexParseError if the header row / a required column is missing, or a
 *   shared-string cell appears in a column we read (would be silent-wrong).
 */
export function parseHkexSheetRows(sheetXml: string): HkexRawRow[] {
  const rows = [...sheetXml.matchAll(ROW_RE)];

  // Locate the header row (the one whose cells include "Stock Code") and build a
  // label → column-letter map from it. Shared-string junk cells above the header
  // carry their numeric index as text, which cannot match a header label, so
  // they are harmlessly ignored here.
  let headerIndex = -1;
  let colByLabel: Map<string, string> | null = null;
  for (let i = 0; i < rows.length; i++) {
    const cells = cellsOf(rows[i][2]);
    const byLabel = new Map<string, string>();
    for (const [col, cell] of cells) if (cell.text) byLabel.set(cell.text, col);
    if (byLabel.has(HEADER_STOCK_CODE)) {
      headerIndex = i;
      colByLabel = byLabel;
      break;
    }
  }
  if (!colByLabel) {
    throw new HkexParseError(
      `HKEX sheet has no header row (no "${HEADER_STOCK_CODE}" cell) — format may have changed`,
    );
  }

  const mapped: [label: string, col: string | undefined][] = [
    [HEADER_STOCK_CODE, colByLabel.get(HEADER_STOCK_CODE)],
    [HEADER_NAME, colByLabel.get(HEADER_NAME)],
    [HEADER_CATEGORY, colByLabel.get(HEADER_CATEGORY)],
    [HEADER_CURRENCY, colByLabel.get(HEADER_CURRENCY)],
  ];
  const missing = mapped.filter(([, col]) => !col).map(([label]) => label);
  if (missing.length > 0) {
    throw new HkexParseError(
      `HKEX sheet is missing required column(s): ${missing.join(', ')} — format may have changed`,
    );
  }
  const [codeCol, nameCol, catCol, ccyCol] = mapped.map(([, col]) => col!);

  const out: HkexRawRow[] = [];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const cells = cellsOf(rows[i][2]);
    // Scoped shared-string guard: a t="s" cell in a column we READ holds the
    // shared-string INDEX, not text → it would fabricate/misclassify a row.
    for (const [label, col] of mapped) {
      if (cells.get(col!)?.shared) {
        throw new HkexParseError(
          `HKEX sheet uses a shared-string cell in the "${label}" column — the parser expects inline strings; format may have changed`,
        );
      }
    }
    const code = cells.get(codeCol)?.text ?? '';
    if (!/^\d+$/.test(code)) continue; // skip blank / non-security rows
    out.push({
      code,
      name: cells.get(nameCol)?.text ?? '',
      category: cells.get(catCol)?.text ?? '',
      tradingCurrency: cells.get(ccyCol)?.text ?? '',
    });
  }
  return out;
}

/**
 * Filter raw rows to the in-scope categories and massage each into a
 * `stock_assets` seed: leading-zero-stripped `.HK` canonical symbol (via the
 * shared `normalizeNumericTicker`, so it matches import / manual-entry forms),
 * ISO currency (RMB → CNY), and null-for-blank name. Rows with a blank trading
 * currency are dropped and counted (`skippedNoCurrency`) so the caller can log a
 * non-zero — a stock asset with no currency is unusable downstream.
 */
export function toHkexStockAssetSeeds(
  rows: readonly HkexRawRow[],
): HkexSeedResult {
  const seeds: HkexStockAssetSeed[] = [];
  let skippedNoCurrency = 0;
  for (const row of rows) {
    if (!HKEX_IN_SCOPE_CATEGORIES.has(row.category)) continue;

    const label = row.tradingCurrency.toUpperCase();
    const currency = CURRENCY_LABEL_TO_ISO[label] ?? label;
    if (!currency) {
      skippedNoCurrency += 1;
      continue;
    }

    const name = row.name.trim();
    seeds.push({
      canonicalSymbol: normalizeNumericTicker(row.code + HK_SUFFIX),
      name: name.length > 0 ? name : null,
      currency,
    });
  }
  return { seeds, skippedNoCurrency };
}
