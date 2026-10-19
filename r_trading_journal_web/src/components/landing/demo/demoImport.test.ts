import { describe, it, expect } from 'vitest';
import i18n from '../../../i18n';
import { DEMO_IMPORT_SESSION_ID, demoImportSession } from './demoImport';
import { buildDemoAccount } from './demoLedger';

describe('the demo AI import', () => {
  const account = buildDemoAccount('2026-09-28');
  const translate = (key: string, options?: Record<string, unknown>) =>
    i18n.t(key, { ...options, lng: 'en' });
  const session = demoImportSession(account, translate);

  it('holds every trade of the account, row by row, with no errors', () => {
    expect(session.id).toBe(DEMO_IMPORT_SESSION_ID);
    expect(session.status).toBe('AWAITING_CONFIRMATION');
    expect(session.totalRows).toBe(account.trades.length);
    expect(session.errorCount).toBe(0);
    session.rows.forEach((row, i) => {
      const trade = account.trades[i];
      expect(row.rowNumber).toBe(i + 1);
      expect(row).toMatchObject({
        date: trade.time,
        symbol: trade.ticker,
        type: trade.side,
        currency: trade.currency,
        errors: [],
      });
      expect(row.quantity!.eq(trade.quantity)).toBe(true);
      expect(row.price!.eq(trade.price)).toBe(true);
    });
  });

  it('groups the rows by ticker, each group a new position', () => {
    const counts = session.symbols.map((s) => s.rowCount);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(session.rows.length);
    expect(session.symbols.find((s) => s.symbol === 'NVDA')).toMatchObject({
      rowCount: 3,
      validRowCount: 3,
      action: 'CREATE',
    });
    expect(session.symbols.every((s) => s.action === 'CREATE')).toBe(true);
    expect(new Set(session.symbols.map((s) => s.symbol)).size).toBe(
      session.symbols.length,
    );
  });

  it('tells the chat with the real counts and currencies', () => {
    expect(session.messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    const found = session.messages[1].content;
    expect(found).toContain(`${session.rows.length} buys and sells`);
    expect(found).toContain(`${session.symbols.length} tickers`);
    expect(found).toContain('USD, HKD, JPY, and EUR');
    expect(session.files).toHaveLength(1);
  });
});
