import {
  describeFetchError,
  nextFailureRecord,
  parseStockPriceHealth,
  stockPriceHealthKey,
} from './stock-price-health';
import type { StockPriceHealthRecord } from './stock-price-health';

describe('stock-price-health', () => {
  const now = new Date('2026-10-09T15:00:00Z');

  it('keys the record by listing, next to the price key', () => {
    expect(stockPriceHealthKey('0700.HK')).toBe('price_health:STOCK:0700.HK');
  });

  describe('describeFetchError', () => {
    it('keeps only the message of an Error', () => {
      const err = new Error('Finnhub HTTP 500', { cause: new Error('inner') });
      expect(describeFetchError(err)).toBe('Finnhub HTTP 500');
    });

    it.each([
      [
        'GET https://finnhub.io/api/v1/quote?symbol=AAPL&token=abc123 failed',
        'GET https://finnhub.io/api/v1/quote?symbol=AAPL&token=[redacted] failed',
      ],
      ['x?apikey=SECRET', 'x?apikey=[redacted]'],
      ['x?access_key=S&a=1', 'x?access_key=[redacted]&a=1'],
      ['x?x-api-key=S', 'x?x-api-key=[redacted]'],
      ['x%3Ftoken%3DS', 'x%3Ftoken%3D[redacted]'],
      ['Authorization: Bearer abc.def', 'Authorization: Bearer [redacted]'],
    ])('hides a secret in %s', (message, expected) => {
      expect(describeFetchError(new Error(message))).toBe(expected);
    });

    it('cuts a long message to 200 characters', () => {
      const out = describeFetchError(new Error('a'.repeat(500)));
      expect(out).toBe(`${'a'.repeat(200)}…`);
    });

    it('describes a thrown non-Error value', () => {
      expect(describeFetchError('boom')).toBe('boom');
    });
  });

  describe('nextFailureRecord', () => {
    it('starts a new run when there is no record', () => {
      expect(
        nextFailureRecord(null, new Error('timeout'), 'YAHOO', now),
      ).toEqual<StockPriceHealthRecord>({
        firstFailedAt: '2026-10-09T15:00:00.000Z',
        lastFailedAt: '2026-10-09T15:00:00.000Z',
        failCount: 1,
        lastError: 'timeout',
        provider: 'YAHOO',
      });
    });

    it('keeps the run start of the same run', () => {
      const existing: StockPriceHealthRecord = {
        firstFailedAt: '2026-10-08T15:00:00.000Z',
        lastFailedAt: '2026-10-09T14:59:00.000Z',
        failCount: 7,
        lastError: 'old',
        provider: 'YAHOO',
      };
      expect(
        nextFailureRecord(existing, new Error('new'), 'YAHOO', now),
      ).toEqual({
        firstFailedAt: '2026-10-08T15:00:00.000Z',
        lastFailedAt: '2026-10-09T15:00:00.000Z',
        failCount: 8,
        lastError: 'new',
        provider: 'YAHOO',
      });
    });
  });

  describe('parseStockPriceHealth', () => {
    const valid: StockPriceHealthRecord = {
      firstFailedAt: '2026-10-08T15:00:00.000Z',
      lastFailedAt: '2026-10-09T15:00:00.000Z',
      failCount: 2,
      lastError: 'x',
      provider: 'FINNHUB',
    };

    it('round-trips a valid record', () => {
      expect(parseStockPriceHealth(JSON.stringify(valid))).toEqual(valid);
    });

    it.each([
      ['null', null],
      ['not JSON', '{'],
      ['a number', '5'],
      ['an unknown provider', JSON.stringify({ ...valid, provider: 'X' })],
      ['a bad date', JSON.stringify({ ...valid, firstFailedAt: 'nope' })],
      ['a zero failCount', JSON.stringify({ ...valid, failCount: 0 })],
      ['a fractional failCount', JSON.stringify({ ...valid, failCount: 1.5 })],
    ])('treats %s as no record', (_label, raw) => {
      expect(parseStockPriceHealth(raw)).toBeNull();
    });
  });
});
