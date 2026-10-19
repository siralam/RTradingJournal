import { ConfigService } from '@nestjs/config';
import { FrankfurterProvider } from './frankfurter.provider';
import { AlphaVantageProvider } from './alpha-vantage.provider';

/**
 * Decimal-contract guarantees at the FX provider boundary:
 *  - string-emitting providers (Alpha Vantage) pass the value through
 *    VERBATIM with no Number() round-trip (full precision preserved);
 *  - number-emitting providers (Frankfurter) normalise to a plain,
 *    non-exponential decimal string.
 */
describe('FX provider decimal handling', () => {
  afterEach(() => jest.restoreAllMocks());

  function mockFetch(body: unknown, ok = true, status = 200) {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok,
      status,
      json: () => Promise.resolve(body),
    } as Response);
  }

  describe('AlphaVantageProvider', () => {
    function provider(key?: string) {
      return new AlphaVantageProvider({
        get: () => key,
      } as unknown as ConfigService);
    }

    it('preserves a high-precision string close verbatim (no float round-trip)', async () => {
      const precise = '12.3456789012345678';
      mockFetch({
        'Time Series FX (Daily)': {
          '2020-01-02': { '4. close': precise },
        },
      });

      const out = await provider('K').getDailyRates('TWD');

      expect(out).toEqual([{ date: '2020-01-02', rate: precise }]);
    });

    it('skips non-numeric / non-positive closes, keeps valid ones', async () => {
      mockFetch({
        'Time Series FX (Daily)': {
          '2020-01-02': { '4. close': 'N/A' },
          '2020-01-03': { '4. close': '0' },
          '2020-01-04': { '4. close': '1.5' },
        },
      });

      const out = await provider('K').getDailyRates('TWD');

      expect(out).toEqual([{ date: '2020-01-04', rate: '1.5' }]);
    });

    it('returns [] and never fetches when no key is configured', async () => {
      const spy = jest.spyOn(global, 'fetch');
      const out = await provider(undefined).getDailyRates('TWD');
      expect(out).toEqual([]);
      expect(spy).not.toHaveBeenCalled();
    });

    it('returns [] on a rate-limit Note payload', async () => {
      mockFetch({ Note: 'Thank you for using Alpha Vantage' });
      const out = await provider('K').getDailyRates('TWD');
      expect(out).toEqual([]);
    });
  });

  describe('FrankfurterProvider', () => {
    it('normalises JSON numbers to plain non-exponential decimal strings', async () => {
      mockFetch({
        rates: {
          '2000-01-03': { EUR: 0.98 },
          '2000-01-04': { EUR: 0.00000001 },
        },
      });

      const out = await new FrankfurterProvider().getDailyRates(
        'EUR',
        new Date('2000-01-01'),
        new Date('2000-12-31'),
      );

      expect(out).toEqual([
        { date: '2000-01-03', rate: '0.98' },
        // crucially NOT "1e-8"
        { date: '2000-01-04', rate: '0.00000001' },
      ]);
    });

    it('drops zero / missing quote entries', async () => {
      mockFetch({
        rates: {
          '2000-01-03': { EUR: 0 },
          '2000-01-04': {},
          '2000-01-05': { EUR: 1.1 },
        },
      });

      const out = await new FrankfurterProvider().getDailyRates(
        'EUR',
        new Date('2000-01-01'),
        new Date('2000-12-31'),
      );

      expect(out).toEqual([{ date: '2000-01-05', rate: '1.1' }]);
    });
  });
});
