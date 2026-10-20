import { parseImportCsv } from '../import/parsing/csv-parser';
import { validateImportRows } from '../import/parsing/row-validator';
import type { ExportTransactionsResponseDto } from './dto';
import { buildTransactionsCsv } from './transactions-csv';

const NOW = new Date('2026-10-19T20:00:00.000Z'); // 20 Oct in Hong Kong

const data: ExportTransactionsResponseDto = {
  timezone: 'Asia/Hong_Kong',
  from: null,
  to: null,
  transactions: [
    {
      id: 't1',
      positionId: 'pos1',
      date: '2026-02-03T04:05:06.000Z',
      transactionType: 'SELL',
      symbol: 'AAPL',
      assetType: 'STOCK',
      currency: 'USD',
      quantity: '10',
      price: '150.5',
      amount: null,
      fees: '1',
      remarks: '=HYPERLINK("x")',
      tags: ['Long term', '科技'],
    },
    {
      id: 't2',
      positionId: 'pos1',
      date: '2026-02-05T00:00:00.000Z',
      transactionType: 'DIVIDEND',
      symbol: 'AAPL',
      assetType: 'STOCK',
      currency: 'USD',
      quantity: null,
      price: null,
      amount: '12.34',
      fees: '0',
      remarks: null,
      tags: [],
    },
  ],
  cashflows: [
    {
      id: 'c1',
      date: '2026-02-04T00:00:00.000Z',
      cashflowType: 'DEPOSIT',
      amount: '1000',
      currency: 'HKD',
      remarks: null,
      tags: [],
    },
  ],
};

const lines = (body: string) => body.replace(/^\uFEFF/, '').split('\r\n');

describe('buildTransactionsCsv', () => {
  it('starts the transactions file with the CSV import columns', () => {
    const { body } = buildTransactionsCsv(data, ['transactions'], false, NOW);
    expect(lines(body)[0]).toBe(
      'date,symbol,quantity,price,currency,direction,assetType,fees,remarks,' +
        'transactionType,amount,tags,timezone,id,positionId',
    );
  });

  it('writes the date in the journal timezone, escapes a formula, joins tags', () => {
    const { body } = buildTransactionsCsv(data, ['transactions'], false, NOW);
    expect(lines(body)[1]).toBe(
      '2026-02-03 12:05:06,AAPL,10,150.5,USD,sell,STOCK,1,' +
        `"'=HYPERLINK(""x"")",SELL,,Long term; 科技,Asia/Hong_Kong,t1,pos1`,
    );
  });

  it('leaves direction, quantity and price empty on a dividend', () => {
    const { body } = buildTransactionsCsv(data, ['transactions'], false, NOW);
    expect(lines(body)[2]).toBe(
      '2026-02-05 08:00:00,AAPL,,,USD,,STOCK,0,,DIVIDEND,12.34,,Asia/Hong_Kong,t2,pos1',
    );
  });

  it('names the file after the kind and the journal-timezone date', () => {
    expect(
      buildTransactionsCsv(data, ['transactions'], false, NOW).filename,
    ).toBe('r_trading_journal_transactions_positions_20261020.csv');
    expect(
      buildTransactionsCsv(
        { ...data, transactions: undefined },
        ['cashflows'],
        false,
        NOW,
      ).filename,
    ).toBe('r_trading_journal_transactions_cashflows_20261020.csv');
  });

  it('refuses to put several kinds in one file unless merged', () => {
    expect(() =>
      buildTransactionsCsv(data, ['transactions', 'cashflows'], false, NOW),
    ).toThrow();
  });

  it('merges kinds into one file, oldest first, with a recordType column', () => {
    const { body, filename } = buildTransactionsCsv(
      data,
      ['transactions', 'cashflows'],
      true,
      NOW,
    );
    expect(filename).toBe(
      'r_trading_journal_transactions_all_types_20261020.csv',
    );
    const rows = lines(body);
    expect(rows[0].startsWith('recordType,date,symbol,')).toBe(true);
    expect(rows.slice(1, 4).map((r) => r.split(',')[0])).toEqual([
      'transaction',
      'cashflow',
      'transaction',
    ]);
  });
});

// The transactions file is meant to be imported again (IMPORT_DESIGN.md §3).
// This runs it through the import's own parser + row checks, so a change on
// either side that breaks the round trip fails here.
describe('buildTransactionsCsv → CSV import', () => {
  const { body } = buildTransactionsCsv(data, ['transactions'], false, NOW);
  const rows = validateImportRows(parseImportCsv(body), {
    timezone: 'Asia/Hong_Kong',
    now: NOW,
  });

  it('reads a BUY/SELL row back exactly, at the same moment', () => {
    expect(rows[0]).toMatchObject({
      date: '2026-02-03T04:05:06.000Z',
      symbol: 'AAPL',
      assetType: 'STOCK',
      type: 'SELL',
      quantity: '10',
      price: '150.5',
      fees: '1',
      currency: 'USD',
      errors: [],
    });
  });

  it('rejects a DIVIDEND row instead of turning it into a BUY', () => {
    expect(rows[1].errors.length).toBeGreaterThan(0);
  });
});
