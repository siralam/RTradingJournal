import { describe, it, expect } from 'vitest';
import { exportFileName, exportStamp, exportZipName } from './exportFiles.js';

describe('export file names', () => {
  it('builds the CSV and ZIP names', () => {
    expect(exportFileName('transactions', '20261026')).toBe(
      'r_trading_journal_transactions_positions_20261026.csv',
    );
    expect(exportFileName('merged', '20261026')).toBe(
      'r_trading_journal_transactions_all_types_20261026.csv',
    );
    expect(exportFileName('performance', '20261026')).toBe(
      'r_trading_journal_performance_history_20261026.csv',
    );
    expect(exportZipName('20261026')).toBe(
      'r_trading_journal_export_20261026.zip',
    );
  });

  it("stamps the day in the user's time zone, not in UTC", () => {
    // 20:00 UTC on 25 Oct is already 26 Oct in Hong Kong.
    const now = new Date('2026-10-25T20:00:00.000Z');
    expect(exportStamp(now, 'UTC')).toBe('20261025');
    expect(exportStamp(now, 'Asia/Hong_Kong')).toBe('20261026');
  });
});
