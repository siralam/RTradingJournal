import { ConfigService } from '@nestjs/config';
import { FinnhubProvider } from './finnhub.provider';
import { InvalidStockSymbolError } from '../errors/invalid-stock-symbol.error';

/**
 * getQuote change-figure honesty: Finnhub returns `d` / `dp` as null before the
 * market opens (or when previous close is 0 for a brand-new listing). Those must
 * surface as null, never a fabricated 0 (never-0 rule, CLAUDE.md convention
 * #14). The all-zero payload is Finnhub's invalid-symbol signal.
 */
describe('FinnhubProvider.getQuote change figures', () => {
  let provider: FinnhubProvider;

  beforeEach(() => {
    const config = {
      get: jest.fn().mockReturnValue('test-api-key'),
    } as unknown as ConfigService;
    provider = new FinnhubProvider(config);
  });

  afterEach(() => jest.restoreAllMocks());

  function mockQuote(body: Record<string, number | null>) {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(body),
    } as Response);
  }

  it('passes through the absolute and percent change figures', async () => {
    mockQuote({
      c: 110,
      d: 10,
      dp: 9.5,
      h: 111,
      l: 105,
      o: 106,
      pc: 100,
      t: 1,
    });

    const quote = await provider.getQuote('AAPL');

    expect(quote.change).toBe(10);
    expect(quote.changePercent).toBe(9.5); // percent figure, converted to a fraction downstream
  });

  it('returns null change figures (not 0) when Finnhub omits d/dp', async () => {
    mockQuote({
      c: 110,
      d: null,
      dp: null,
      h: 111,
      l: 105,
      o: 106,
      pc: 0,
      t: 1,
    });

    const quote = await provider.getQuote('NEWLISTING');

    expect(quote.change).toBeNull();
    expect(quote.changePercent).toBeNull();
  });

  it('preserves a genuine 0 change as 0, distinct from unavailable', async () => {
    mockQuote({ c: 100, d: 0, dp: 0, h: 101, l: 99, o: 100, pc: 100, t: 1 });

    const quote = await provider.getQuote('FLAT');

    expect(quote.change).toBe(0);
    expect(quote.changePercent).toBe(0);
  });

  it('throws InvalidStockSymbolError on the all-zero (unknown symbol) payload', async () => {
    mockQuote({ c: 0, d: null, dp: null, h: 0, l: 0, o: 0, pc: 0, t: 0 });

    await expect(provider.getQuote('NOPE')).rejects.toBeInstanceOf(
      InvalidStockSymbolError,
    );
  });
});
