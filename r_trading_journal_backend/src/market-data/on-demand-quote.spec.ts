import {
  ON_DEMAND_QUOTE_FRESH_SECONDS,
  isLookupSymbol,
  isQuoteFresh,
  onDemandCryptoQuoteKey,
  onDemandStockQuoteKey,
} from './on-demand-quote';
import { stockPriceCacheKey } from './stock-price-cache';

describe('on-demand quote', () => {
  const now = new Date('2026-10-12T10:00:00.000Z');
  const secondsAgo = (s: number) =>
    new Date(now.getTime() - s * 1000).toISOString();

  describe('isQuoteFresh', () => {
    it('accepts a quote fetched inside the window', () => {
      expect(isQuoteFresh(secondsAgo(1), now)).toBe(true);
      expect(isQuoteFresh(secondsAgo(ON_DEMAND_QUOTE_FRESH_SECONDS), now)).toBe(
        true,
      );
    });

    it('rejects a quote fetched before the window', () => {
      expect(
        isQuoteFresh(secondsAgo(ON_DEMAND_QUOTE_FRESH_SECONDS + 1), now),
      ).toBe(false);
      // The case this exists for: a record left behind by a sold position.
      expect(isQuoteFresh(secondsAgo(3 * 24 * 60 * 60), now)).toBe(false);
    });

    it('treats an unknown age as not fresh, never as recent', () => {
      expect(isQuoteFresh(null, now)).toBe(false);
      expect(isQuoteFresh(undefined, now)).toBe(false);
      expect(isQuoteFresh('', now)).toBe(false);
      expect(isQuoteFresh('not a date', now)).toBe(false);
    });

    it('accepts a time slightly in the future (clock skew)', () => {
      expect(isQuoteFresh(secondsAgo(-30), now)).toBe(true);
    });

    it('rejects a time far in the future (a broken record)', () => {
      // Without a bound, such a record would pass as fresh for its whole TTL.
      expect(isQuoteFresh(secondsAgo(-86400), now)).toBe(false);
    });
  });

  describe('isLookupSymbol', () => {
    it.each(['AAPL', '0700.HK', 'BRK.B', 'BF-B', 'NOVO B.CO', '$PEPE'])(
      'accepts the real symbol %j',
      (symbol) => {
        expect(isLookupSymbol(symbol)).toBe(true);
      },
    );

    it.each([
      ['empty', ''],
      ['a line break (would forge a log line)', 'AAPL\nERROR fake'],
      ['a tab', 'AA\tPL'],
      ['a Unicode line separator', 'AAPL\u2028fake'],
      ['too long', 'A'.repeat(33)],
    ])('refuses %s', (_name, symbol) => {
      expect(isLookupSymbol(symbol)).toBe(false);
    });
  });

  describe('keys', () => {
    it('never share a key with the shared live cache', () => {
      // An on-demand quote written under the shared key would sit there for
      // 7 days with nothing refreshing it.
      expect(onDemandStockQuoteKey('0700.HK')).toBe('quote:STOCK:0700.HK');
      expect(onDemandStockQuoteKey('0700.HK')).not.toBe(
        stockPriceCacheKey('0700.HK'),
      );
      expect(onDemandCryptoQuoteKey('asset-1')).toBe('quote:CRYPTO:asset-1');
    });
  });
});
