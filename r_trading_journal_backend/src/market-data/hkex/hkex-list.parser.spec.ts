import {
  parseHkexSheetRows,
  toHkexStockAssetSeeds,
  HkexParseError,
  type HkexStockAssetSeed,
} from './hkex-list.parser';

// --- fixture builders in the `x:`-prefixed shape HKEX uses ---
const inlineCell = (ref: string, text: string) =>
  `<x:c r="${ref}" t="inlineStr"><x:is><x:t>${text}</x:t></x:is></x:c>`;
const richCell = (ref: string, ...parts: string[]) =>
  `<x:c r="${ref}" t="inlineStr"><x:is>${parts
    .map((p) => `<x:r><x:t>${p}</x:t></x:r>`)
    .join('')}</x:is></x:c>`;
const sharedCell = (ref: string, index: number) =>
  `<x:c r="${ref}" t="s"><x:v>${index}</x:v></x:c>`;
const numCell = (ref: string, n: string) =>
  `<x:c r="${ref}"><x:v>${n}</x:v></x:c>`;
const selfClosingCell = (ref: string) => `<x:c r="${ref}"/>`;
const row = (n: number, cells: string) => `<x:row r="${n}">${cells}</x:row>`;
const sheet = (rows: string) =>
  `<?xml version="1.0"?><x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<x:sheetData>${rows}</x:sheetData></x:worksheet>`;

// Header columns A,B,C,E with a decoy Sub-Category at D — currency at E proves
// mapping is header-driven, not positional.
const HEADER = row(
  3,
  inlineCell('A3', 'Stock Code') +
    inlineCell('B3', 'Name of Securities') +
    inlineCell('C3', 'Category') +
    inlineCell('D3', 'Sub-Category') +
    inlineCell('E3', 'Trading Currency'),
);

const dataRow = (
  r: number,
  code: string,
  name: string | null,
  category: string,
  currency: string,
) =>
  row(
    r,
    inlineCell(`A${r}`, code) +
      (name === null ? '' : inlineCell(`B${r}`, name)) +
      inlineCell(`C${r}`, category) +
      inlineCell(`D${r}`, 'sub') +
      inlineCell(`E${r}`, currency),
  );

const FIXTURE = sheet(
  row(1, sharedCell('A1', 2)) + // shared-string JUNK row ABOVE the header → tolerated
    row(2, inlineCell('A2', 'Updated as at 02/07/2026')) +
    HEADER +
    dataRow(4, '00700', 'TENCENT', 'Equity', 'HKD') +
    dataRow(5, '80700', 'TENCENT-R', 'Equity', 'RMB') + // RMB counter → CNY
    dataRow(6, '00001', 'CKH HOLDINGS', 'Equity', 'HKD') +
    dataRow(7, '03032', 'XTRACKERS ETF', 'Exchange Traded Products', 'USD') +
    dataRow(8, '00823', 'LINK REIT', 'Real Estate Investment Trusts', 'HKD') +
    dataRow(9, '90000', 'A WARRANT', 'Derivative Warrants', 'HKD') + // out of scope
    dataRow(
      10,
      '02840',
      'GOLD &amp; SILVER',
      'Exchange Traded Products',
      'USD',
    ) + // named entity
    dataRow(11, '09999', null, 'Equity', 'HKD') + // blank name → null
    dataRow(12, 'HELLO', 'NOT A CODE', 'Equity', 'HKD') + // non-numeric code → skipped
    row(13, inlineCell('C13', 'Equity')) + // no stock-code cell → skipped
    // rich-text multi-run name
    row(
      14,
      inlineCell('A14', '01024') +
        richCell('B14', 'KUAI', 'SHOU') +
        inlineCell('C14', 'Equity') +
        inlineCell('E14', 'HKD'),
    ) +
    // numeric <x:v> code cell (no inline string) → VALUE_RE fallback
    row(
      15,
      numCell('A15', '3690') +
        inlineCell('B15', 'MEITUAN') +
        inlineCell('C15', 'Equity') +
        inlineCell('E15', 'HKD'),
    ) +
    // decimal numeric entity ref in the name
    dataRow(16, '00002', 'A &#38; B', 'Equity', 'HKD') +
    // in-scope row with a self-closing (empty) currency cell → skippedNoCurrency
    row(
      17,
      inlineCell('A17', '00003') +
        inlineCell('B17', 'NOCCY') +
        inlineCell('C17', 'Equity') +
        selfClosingCell('E17'),
    ),
);

const bysymbol = (seeds: HkexStockAssetSeed[]) =>
  new Map(seeds.map((s) => [s.canonicalSymbol, s]));

describe('parseHkexSheetRows', () => {
  it('locates the header row (not fixed at row 1) and returns numeric-code rows only', () => {
    const rows = parseHkexSheetRows(FIXTURE);
    expect(rows.map((r) => r.code)).toEqual([
      '00700',
      '80700',
      '00001',
      '03032',
      '00823',
      '90000',
      '02840',
      '09999',
      '01024',
      '3690',
      '00002',
      '00003',
    ]);
  });

  it('tolerates shared-string cells in the junk rows above the header', () => {
    // FIXTURE row 1 is a shared-string cell; parsing must not throw for it.
    expect(() => parseHkexSheetRows(FIXTURE)).not.toThrow();
  });

  it('reads each field by header label regardless of column position', () => {
    const rows = parseHkexSheetRows(FIXTURE);
    expect(rows[0]).toEqual({
      code: '00700',
      name: 'TENCENT',
      category: 'Equity',
      tradingCurrency: 'HKD',
    });
    expect(rows[1].tradingCurrency).toBe('RMB');
  });

  it('reads a numeric <x:v> code cell (no inline string)', () => {
    const rows = parseHkexSheetRows(FIXTURE);
    expect(rows.find((r) => r.code === '3690')?.name).toBe('MEITUAN');
  });

  it('throws when no header row is present (format drift)', () => {
    const noHeader = sheet(row(1, inlineCell('A1', 'Nothing useful here')));
    expect(() => parseHkexSheetRows(noHeader)).toThrow(HkexParseError);
  });

  it('throws when a required column is missing (e.g. Trading Currency)', () => {
    const missingCcy = sheet(
      row(
        1,
        inlineCell('A1', 'Stock Code') +
          inlineCell('B1', 'Name of Securities') +
          inlineCell('C1', 'Category'),
      ),
    );
    expect(() => parseHkexSheetRows(missingCcy)).toThrow(/Trading Currency/);
  });

  it('THROWS (never silent-wrong) on a shared-string cell in a column we read', () => {
    const sharedInData = sheet(
      HEADER +
        row(
          4,
          sharedCell('A4', 7) + // shared-string in the Stock Code column
            inlineCell('B4', 'X') +
            inlineCell('C4', 'Equity') +
            inlineCell('E4', 'HKD'),
        ),
    );
    expect(() => parseHkexSheetRows(sharedInData)).toThrow(/shared-string/);
  });

  it('does NOT let a mid-row self-closing cell swallow the following cell', () => {
    // D4 is self-closing; the currency at E4 must still be read (not consumed).
    const midSelfClose = sheet(
      HEADER +
        row(
          4,
          inlineCell('A4', '00700') +
            inlineCell('B4', 'TENCENT') +
            inlineCell('C4', 'Equity') +
            selfClosingCell('D4') +
            inlineCell('E4', 'HKD'),
        ),
    );
    const rows = parseHkexSheetRows(midSelfClose);
    expect(rows).toHaveLength(1);
    expect(rows[0].tradingCurrency).toBe('HKD');
  });

  it('shared-string guard is NOT bypassed by a preceding self-closing cell', () => {
    // Before the CELL_RE fix, A4 (self-closing) swallowed B4, hiding its t="s"
    // from the guard and emitting the shared index "5" as a stock code.
    const bypass = sheet(
      HEADER +
        row(
          4,
          selfClosingCell('A4') +
            sharedCell('B4', 5) + // shared-string in the Name column
            inlineCell('C4', 'Equity') +
            inlineCell('E4', 'HKD'),
        ),
    );
    expect(() => parseHkexSheetRows(bypass)).toThrow(/shared-string/);
  });
});

describe('toHkexStockAssetSeeds', () => {
  const { seeds, skippedNoCurrency } = toHkexStockAssetSeeds(
    parseHkexSheetRows(FIXTURE),
  );
  const map = bysymbol(seeds);

  it('drops out-of-scope categories (warrants/CBBCs/debt)', () => {
    expect(map.has('90000.HK')).toBe(false);
  });

  it('strips leading zeros into the shared canonical form', () => {
    expect(map.has('700.HK')).toBe(true); // 00700 → 700.HK
    expect(map.has('1.HK')).toBe(true); // 00001 → 1.HK
    expect(map.has('823.HK')).toBe(true); // 00823 → 823.HK
    expect(map.has('3032.HK')).toBe(true);
  });

  it('keeps a 5-digit RMB counter intact and maps RMB → CNY', () => {
    const rmb = map.get('80700.HK');
    expect(rmb).toBeDefined();
    expect(rmb!.currency).toBe('CNY');
    expect(rmb!.name).toBe('TENCENT-R');
  });

  it('carries HKD / USD currencies through unchanged', () => {
    expect(map.get('700.HK')!.currency).toBe('HKD');
    expect(map.get('3032.HK')!.currency).toBe('USD');
  });

  it('decodes named and decimal-numeric XML entities in names', () => {
    expect(map.get('2840.HK')!.name).toBe('GOLD & SILVER'); // &amp;
    expect(map.get('2.HK')!.name).toBe('A & B'); // &#38;
  });

  it('concatenates rich-text (multi-run) names', () => {
    expect(map.get('1024.HK')!.name).toBe('KUAISHOU');
  });

  it('maps a blank name to null (never an empty string)', () => {
    expect(map.get('9999.HK')!.name).toBeNull();
  });

  it('includes REITs and ETPs', () => {
    expect(map.get('823.HK')!.currency).toBe('HKD'); // REIT
    expect(map.get('3690.HK')).toBeDefined(); // Equity via numeric code
  });

  it('drops and COUNTS an in-scope row with no trading currency', () => {
    expect(skippedNoCurrency).toBe(1); // 00003 (self-closing currency cell)
    expect(map.has('3.HK')).toBe(false);
  });

  it('produces exactly the in-scope, currency-bearing seeds', () => {
    expect(seeds).toHaveLength(10);
  });
});
