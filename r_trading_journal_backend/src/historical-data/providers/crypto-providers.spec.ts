import { ConfigService } from '@nestjs/config';
import { CryptoCompareProvider } from './cryptocompare.provider';
import { BinanceProvider } from './binance.provider';

/**
 * Decimal-contract guarantees at the crypto provider boundary:
 *  - Binance close is a provider STRING — preserved verbatim, no Number();
 *  - CryptoCompare close is a JSON number — normalised to a plain,
 *    non-exponential decimal string; pre-listing 0 closes dropped.
 */
describe('crypto provider decimal handling', () => {
  afterEach(() => jest.restoreAllMocks());

  function mockFetch(body: unknown, ok = true, status = 200) {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok,
      status,
      json: () => Promise.resolve(body),
    } as Response);
  }

  function mockFetchSequence(bodies: unknown[]) {
    const spy = jest.spyOn(global, 'fetch');
    for (const b of bodies) {
      spy.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(b),
      } as Response);
    }
    return spy;
  }

  describe('CryptoCompareProvider', () => {
    const provider = () =>
      new CryptoCompareProvider({
        get: () => undefined,
      } as unknown as ConfigService);

    it('normalises numbers, drops zero/pre-listing closes', async () => {
      mockFetch({
        Response: 'Success',
        Data: {
          Data: [
            { time: 1262304000, close: 0 }, // pre-listing
            { time: 1367107200, close: 135.3 },
            { time: 1367193600, close: 0.00000001 },
          ],
        },
      });

      const out = await provider().getDailyPrices(
        'BTC',
        new Date('2010-01-01'),
        new Date('2013-12-31'),
      );

      expect(out).toEqual([
        { date: '2013-04-28', priceUsd: '135.3' },
        // NOT "1e-8"
        { date: '2013-04-29', priceUsd: '0.00000001' },
      ]);
    });

    it('returns [] on an Error response', async () => {
      mockFetch({ Response: 'Error', Message: 'fsym param invalid' });
      const out = await provider().getDailyPrices(
        'NOPE',
        new Date('2020-01-01'),
        new Date('2020-12-31'),
      );
      expect(out).toEqual([]);
    });

    it('paginates backwards via toTs until the requested from is reached', async () => {
      const from = new Date('2020-06-01T00:00:00.000Z');
      const to = new Date('2020-06-30T00:00:00.000Z');
      const d = (y: number, m: number, day: number) =>
        Math.floor(Date.UTC(y, m, day) / 1000);

      // Page 1 (newest): earliest 2020-06-20 > from → loop continues.
      // Page 2: earliest 2020-06-01 <= from → break after collecting.
      const spy = mockFetchSequence([
        {
          Response: 'Success',
          Data: {
            Data: [
              { time: d(2020, 5, 20), close: 9000 },
              { time: d(2020, 5, 25), close: 9500 },
            ],
          },
        },
        {
          Response: 'Success',
          Data: {
            Data: [
              { time: d(2020, 5, 1), close: 8000 },
              { time: d(2020, 5, 5), close: 8200 },
            ],
          },
        },
      ]);

      const out = await provider().getDailyPrices('BTC', from, to);

      expect(spy).toHaveBeenCalledTimes(2);
      const url2 = spy.mock.calls[1][0] as string;
      // 2nd page toTs = page-1 earliest (2020-06-20) - 1 day.
      expect(url2).toContain(`toTs=${d(2020, 5, 20) - 86_400}`);
      expect(out.map((p) => p.date)).toEqual([
        '2020-06-20',
        '2020-06-25',
        '2020-06-01',
        '2020-06-05',
      ]);
    });
  });

  describe('BinanceProvider', () => {
    it('preserves the provider close string verbatim', async () => {
      const openTime = Date.UTC(2020, 0, 1, 0, 0, 0);
      mockFetch([
        [openTime, '7195.24000000', '7255', '7175', '7200.12345678', '1'],
      ]);

      const out = await new BinanceProvider().getDailyPrices(
        'BTCUSDT',
        new Date('2020-01-01'),
        new Date('2020-01-02'),
      );

      expect(out).toEqual([{ date: '2020-01-01', priceUsd: '7200.12345678' }]);
    });

    it('returns [] when Binance responds with a non-array (invalid symbol)', async () => {
      mockFetch({ code: -1121, msg: 'Invalid symbol.' });
      const out = await new BinanceProvider().getDailyPrices(
        'ZZZUSDT',
        new Date('2020-01-01'),
        new Date('2020-01-02'),
      );
      expect(out).toEqual([]);
    });

    it('paginates forward via startTime when a full page is returned', async () => {
      const DAY = 86_400_000;
      const fromMs = Date.UTC(2018, 0, 1);
      // Page 1: exactly PAGE_LIMIT (1000) klines → loop continues.
      const page1 = Array.from({ length: 1000 }, (_, i) => [
        fromMs + i * DAY,
        '1',
        '2',
        '0.5',
        (100 + i).toString(),
        '1',
      ]);
      const page2 = [[fromMs + 1000 * DAY, '1', '2', '0.5', '1234.5', '1']];
      const spy = mockFetchSequence([page1, page2]);

      const out = await new BinanceProvider().getDailyPrices(
        'BTCUSDT',
        new Date(fromMs),
        new Date('2021-12-31'),
      );

      expect(spy).toHaveBeenCalledTimes(2);
      const url2 = spy.mock.calls[1][0] as string;
      // lastOpen (page1 last) + 1 day.
      expect(url2).toContain(`startTime=${fromMs + 1000 * DAY}`);
      expect(out).toHaveLength(1001);
      expect(out[1000]).toEqual({ date: '2020-09-27', priceUsd: '1234.5' });
    });
  });
});
