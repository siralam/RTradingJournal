import { parseImportCsv } from './csv-parser';
import { ImportFileException } from './import-row.types';
import { ImportFileError, MAX_IMPORT_ROWS } from '../import.constants';

describe('parseImportCsv', () => {
  it('maps a minimal valid header + row to canonical fields', () => {
    const csv = 'date,symbol,quantity,price\n2024-01-15,AAPL,10,150.5\n';
    const parsed = parseImportCsv(csv);
    expect(parsed.fields).toEqual(['date', 'symbol', 'quantity', 'price']);
    expect(parsed.ignoredColumns).toEqual([]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toEqual({
      rowNumber: 1,
      cells: {
        date: '2024-01-15',
        symbol: 'AAPL',
        quantity: '10',
        price: '150.5',
      },
    });
  });

  it('resolves header aliases (ticker, qty, transaction_cost, side, note)', () => {
    const csv =
      'date,ticker,qty,price,transaction_cost,side,note\n2024-01-15,AAPL,10,150,1.5,buy,hello\n';
    const parsed = parseImportCsv(csv);
    expect(parsed.rows[0].cells).toEqual({
      date: '2024-01-15',
      symbol: 'AAPL',
      quantity: '10',
      price: '150',
      fees: '1.5',
      direction: 'buy',
      remarks: 'hello',
    });
  });

  it("reads the export's `date (UTC)` and `transactionType` headers", () => {
    const csv =
      'date (UTC),symbol,quantity,price,transactionType\n' +
      '2024-01-15 08:00:00,2828.HK,10,150,SELL\n';
    const parsed = parseImportCsv(csv);
    expect(parsed.datesAreUtc).toBe(true);
    expect(parsed.rows[0].cells).toMatchObject({
      date: '2024-01-15 08:00:00',
      direction: 'SELL',
    });
    expect(parsed.ignoredColumns).toEqual([]);
    // A plain `date` header keeps the import's own timezone.
    expect(
      parseImportCsv('date,symbol,quantity,price\n2024-01-15,A,1,1\n')
        .datesAreUtc,
    ).toBe(false);
  });

  it('leaves a broker\'s "Transaction Type" column alone in a plain file', () => {
    // Only the app's own export (a `date (UTC)` file) reads transactionType
    // as the direction; a broker's column can say "Bought" or "Dividend".
    const parsed = parseImportCsv(
      'date,symbol,quantity,price,Side,Transaction Type\n' +
        '2024-01-15,A,1,1,buy,Bought\n',
    );
    expect(parsed.rows[0].cells.direction).toBe('buy');
    expect(parsed.ignoredColumns).toEqual(['Transaction Type']);
  });

  it.each([
    ['direction', 'date (UTC),symbol,quantity,price,direction,transactionType'],
    ['date', 'date,date (UTC),symbol,quantity,price'],
  ])('refuses an export file with two %s columns', (field, header) => {
    let error: unknown;
    try {
      parseImportCsv(`${header}\n2024-01-15,A,1,1,buy,BUY\n`);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ImportFileException);
    expect(error).toMatchObject({
      code: ImportFileError.DUPLICATE_COLUMN,
      detail: field,
    });
  });

  it('is case-insensitive and whitespace-insensitive on headers', () => {
    const csv = ' Date , SYMBOL , Quantity , Price \n2024-01-15,AAPL,10,150\n';
    const parsed = parseImportCsv(csv);
    expect(parsed.fields).toContain('date');
    expect(parsed.rows[0].cells.symbol).toBe('AAPL');
  });

  it('strips a UTF-8 BOM before the first header', () => {
    const csv = '﻿date,symbol,quantity,price\n2024-01-15,AAPL,10,150\n';
    const parsed = parseImportCsv(csv);
    expect(parsed.fields[0]).toBe('date');
  });

  it('trims cell whitespace and omits empty cells', () => {
    const csv =
      'date,symbol,quantity,price,remarks\n2024-01-15, AAPL , 10 ,150,\n';
    const parsed = parseImportCsv(csv);
    expect(parsed.rows[0].cells.symbol).toBe('AAPL');
    expect(parsed.rows[0].cells.quantity).toBe('10');
    expect(parsed.rows[0].cells.remarks).toBeUndefined();
  });

  it('throws EMPTY_FILE for blank / whitespace-only input', () => {
    expect(() => parseImportCsv('')).toThrow(ImportFileException);
    expect(() => parseImportCsv('   \n  ')).toThrow(ImportFileError.EMPTY_FILE);
  });

  it('throws MISSING_REQUIRED_COLUMN when a required column is absent', () => {
    const csv = 'date,symbol,quantity\n2024-01-15,AAPL,10\n';
    expect(() => parseImportCsv(csv)).toThrow(
      ImportFileError.MISSING_REQUIRED_COLUMN,
    );
    try {
      parseImportCsv(csv);
    } catch (e) {
      expect((e as ImportFileException).detail).toBe('price');
    }
  });

  it('drops unrecognised columns and reports them in ignoredColumns', () => {
    const csv =
      'date,symbol,quantity,price,wat,broker\n2024-01-15,AAPL,10,150,x,Schwab\n';
    const parsed = parseImportCsv(csv);
    // Unknown columns do NOT fail the file; they are dropped + surfaced.
    expect(parsed.ignoredColumns).toEqual(['wat', 'broker']);
    // The recognised columns still map; the dropped columns' cells are absent.
    expect(parsed.rows[0].cells).toEqual({
      date: '2024-01-15',
      symbol: 'AAPL',
      quantity: '10',
      price: '150',
    });
  });

  it('dedupes repeated unrecognised column names', () => {
    const csv =
      'date,symbol,quantity,price,wat,wat\n2024-01-15,AAPL,10,150,x,y\n';
    expect(parseImportCsv(csv).ignoredColumns).toEqual(['wat']);
  });

  it('throws DUPLICATE_COLUMN when two headers map to the same field', () => {
    const csv =
      'date,symbol,ticker,quantity,price\n2024-01-15,AAPL,AAPL,10,150\n';
    try {
      parseImportCsv(csv);
      fail('expected throw');
    } catch (e) {
      expect((e as ImportFileException).code).toBe(
        ImportFileError.DUPLICATE_COLUMN,
      );
      expect((e as ImportFileException).detail).toBe('symbol');
    }
  });

  it('throws TOO_MANY_ROWS past the row cap', () => {
    const header = 'date,symbol,quantity,price\n';
    const body = Array.from(
      { length: MAX_IMPORT_ROWS + 1 },
      () => '2024-01-15,AAPL,10,150',
    ).join('\n');
    try {
      parseImportCsv(header + body);
      fail('expected throw');
    } catch (e) {
      expect((e as ImportFileException).code).toBe(
        ImportFileError.TOO_MANY_ROWS,
      );
      expect((e as ImportFileException).detail).toBe(
        String(MAX_IMPORT_ROWS + 1),
      );
    }
  });

  it('accepts exactly the row cap', () => {
    const header = 'date,symbol,quantity,price\n';
    const body = Array.from(
      { length: MAX_IMPORT_ROWS },
      () => '2024-01-15,AAPL,10,150',
    ).join('\n');
    expect(parseImportCsv(header + body).rows).toHaveLength(MAX_IMPORT_ROWS);
  });

  it('throws MALFORMED_CSV on an unterminated quoted field', () => {
    const csv = 'date,symbol,quantity,price\n2024-01-15,"AAPL,10,150\n';
    try {
      parseImportCsv(csv);
      fail('expected throw');
    } catch (e) {
      expect((e as ImportFileException).code).toBe(
        ImportFileError.MALFORMED_CSV,
      );
    }
  });

  it('preserves embedded commas inside a quoted field', () => {
    const csv =
      'date,symbol,quantity,price,remarks\n2024-01-15,AAPL,10,150,"bought, then held"\n';
    const parsed = parseImportCsv(csv);
    expect(parsed.rows[0].cells.remarks).toBe('bought, then held');
  });
});
