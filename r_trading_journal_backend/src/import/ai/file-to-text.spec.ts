import ExcelJS from 'exceljs';
import {
  detectFileKind,
  fileToPlainText,
  FileConversionError,
  MAX_CONVERT_BYTES,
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
