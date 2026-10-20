import { csvCell, toCsv, type CsvColumn } from './csv';

describe('csvCell', () => {
  it('writes null as an empty cell, never as 0', () => {
    expect(csvCell(null, 'text')).toBe('');
    expect(csvCell(null, 'decimal')).toBe('');
  });

  it.each(['=SUM(A1)', '+1', '-1+2', '@cmd', '\tx', '\rx'])(
    'puts a quote mark before a text cell that a spreadsheet would run: %j',
    (value) => {
      expect(csvCell(value, 'text').replace(/^"|"$/g, '')).toBe(
        `'${value}`.replace(/"/g, '""'),
      );
    },
  );

  it('leaves normal text alone', () => {
    expect(csvCell('AAPL', 'text')).toBe('AAPL');
    expect(csvCell('長期持有', 'text')).toBe('長期持有');
  });

  it('writes a negative decimal as a number, not as escaped text', () => {
    expect(csvCell('-12.5', 'decimal')).toBe('-12.5');
  });

  it('throws when a decimal column gets something else', () => {
    expect(() => csvCell('=1+1', 'decimal')).toThrow();
    expect(() => csvCell('1e-8', 'decimal')).toThrow();
  });

  it('quotes a cell with a comma, a quote or a line break', () => {
    expect(csvCell('a,b', 'text')).toBe('"a,b"');
    expect(csvCell('say "hi"', 'text')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2', 'text')).toBe('"line1\nline2"');
  });
});

describe('toCsv', () => {
  type Row = { name: string; qty: string | null };
  const columns: CsvColumn<Row>[] = [
    { header: 'name', kind: 'text', value: (r) => r.name },
    { header: 'qty', kind: 'decimal', value: (r) => r.qty },
  ];

  it('starts with a UTF-8 BOM and ends every line with CRLF', () => {
    const csv = toCsv(columns, [
      { name: 'A', qty: '1' },
      { name: 'B', qty: null },
    ]);
    expect(csv).toBe('\uFEFFname,qty\r\nA,1\r\nB,\r\n');
  });

  it('writes only the header for no rows', () => {
    expect(toCsv(columns, [])).toBe('\uFEFFname,qty\r\n');
  });
});
