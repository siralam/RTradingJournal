import ExcelJS from 'exceljs';
import {
  detectFileKind,
  fileToPlainText,
  FileConversionError,
  MAX_CONVERT_BYTES,
  DEFAULT_XLSX_LIMITS,
} from './file-to-text';

/** Build a small valid .xlsx in memory (round-trips through exceljs's writer). */
async function makeXlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const trades = wb.addWorksheet('Trades');
  trades.addRow(['Ticker', 'Qty', 'Note']);
  trades.addRow(['AAPL', 10, 'bought, cheap']); // comma → must be quoted
  trades.addRow(['MSFT', 5, '']);
  const notes = wb.addWorksheet('Notes');
  notes.addRow(['hello world']);
  return (await wb.xlsx.writeBuffer()) as unknown as Buffer;
}

describe('detectFileKind', () => {
  it('maps extensions case-insensitively', () => {
    expect(detectFileKind('trades.csv')).toBe('csv');
    expect(detectFileKind('Book1.XLSX')).toBe('xlsx');
    expect(detectFileKind('notes.txt')).toBeNull();
    expect(detectFileKind('noext')).toBeNull();
  });
});

describe('fileToPlainText — csv', () => {
  it('passes csv text through, normalising CRLF and stripping a BOM', async () => {
    const out = await fileToPlainText(
      Buffer.from('﻿Ticker,Qty\r\nAAPL,10\r\n', 'utf8'),
      'csv',
    );
    expect(out).toBe('Ticker,Qty\nAAPL,10');
  });
});

describe('fileToPlainText — xlsx', () => {
  it('renders each sheet as a labelled CSV-like block with RFC-4180 quoting', async () => {
    const out = await fileToPlainText(await makeXlsx(), 'xlsx');
    expect(out).toContain('# Sheet: Trades');
    expect(out).toContain('# Sheet: Notes');
    expect(out).toContain('Ticker,Qty,Note');
    // The comma-bearing cell must be quoted so it stays one field.
    expect(out).toContain('AAPL,10,"bought, cheap"');
    expect(out).toContain('hello world');
  });

  it('writes tiny and huge numbers in plain digits, never exponent form', async () => {
    // JS String(n) would give "1e-8" / "1.5e+21"; the import's decimal check
    // rejects exponent form, so a 1-satoshi row would fail.
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Trades');
    sheet.addRow(['BTC', 0.00000001, 0.0000005, 1.5e21, 12.5]);
    const out = await fileToPlainText(
      (await wb.xlsx.writeBuffer()) as unknown as Buffer,
      'xlsx',
    );
    expect(out).toContain(
      'BTC,0.00000001,0.0000005,1500000000000000000000,12.5',
    );
    expect(out).not.toMatch(/\de[-+]?\d/);
  });

  it('throws MALFORMED_XLSX on a non-spreadsheet buffer', async () => {
    await expect(
      fileToPlainText(Buffer.from('this is not a zip'), 'xlsx'),
    ).rejects.toMatchObject({ code: 'MALFORMED_XLSX' });
  });
});

describe('fileToPlainText — guards', () => {
  it('rejects an empty file', async () => {
    await expect(
      fileToPlainText(Buffer.alloc(0), 'csv'),
    ).rejects.toBeInstanceOf(FileConversionError);
  });

  it('rejects an oversized file', async () => {
    await expect(
      fileToPlainText(Buffer.alloc(MAX_CONVERT_BYTES + 1), 'csv'),
    ).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });
  });
});

describe('fileToPlainText — xlsx hardening', () => {
  // Tests drive the caps to tiny values so a real (small) xlsx trips them,
  // exercising the guard paths without slow many-row fixtures.

  it('rejects when the archive DECLARES more uncompressed bytes than the cap', async () => {
    await expect(
      fileToPlainText(await makeXlsx(), 'xlsx', {
        ...DEFAULT_XLSX_LIMITS,
        maxDeclaredUncompressedBytes: 1,
      }),
    ).rejects.toMatchObject({ code: 'XLSX_TOO_LARGE' });
  });

  it('rejects an archive with more entries than allowed', async () => {
    await expect(
      fileToPlainText(await makeXlsx(), 'xlsx', {
        ...DEFAULT_XLSX_LIMITS,
        maxEntries: 0,
      }),
    ).rejects.toMatchObject({ code: 'XLSX_TOO_LARGE' });
  });

  it('bails out (XLSX_TOO_COMPLEX) when the row cap is exceeded', async () => {
    await expect(
      fileToPlainText(await makeXlsx(), 'xlsx', {
        ...DEFAULT_XLSX_LIMITS,
        maxRows: 1,
      }),
    ).rejects.toMatchObject({ code: 'XLSX_TOO_COMPLEX' });
  });

  it('bails out (XLSX_TOO_COMPLEX) when the cell cap is exceeded', async () => {
    await expect(
      fileToPlainText(await makeXlsx(), 'xlsx', {
        ...DEFAULT_XLSX_LIMITS,
        maxCells: 1,
      }),
    ).rejects.toMatchObject({ code: 'XLSX_TOO_COMPLEX' });
  });

  it('bails out (XLSX_TOO_COMPLEX) when the output-char cap is exceeded', async () => {
    await expect(
      fileToPlainText(await makeXlsx(), 'xlsx', {
        ...DEFAULT_XLSX_LIMITS,
        maxOutputChars: 1,
      }),
    ).rejects.toMatchObject({ code: 'XLSX_TOO_COMPLEX' });
  });

  it('rejects (XLSX_TOO_COMPLEX) when the parse exceeds the timeout', async () => {
    // A 0 ms budget cannot beat exceljs's multi-tick async load, so the timer
    // wins the race deterministically.
    await expect(
      fileToPlainText(await makeXlsx(), 'xlsx', {
        ...DEFAULT_XLSX_LIMITS,
        parseTimeoutMs: 0,
      }),
    ).rejects.toMatchObject({ code: 'XLSX_TOO_COMPLEX' });
  });

  it('still converts a normal xlsx under the default caps', async () => {
    const out = await fileToPlainText(await makeXlsx(), 'xlsx');
    expect(out).toContain('# Sheet: Trades');
    expect(out).toContain('AAPL,10,"bought, cheap"');
  });
});
