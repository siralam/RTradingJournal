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

/**
 * listSymbols (`/stock/symbol?exchange=US`) — the bulk universe enumeration
 * source (ADR-49). It must carry currency + mic (unlike /search), drop
 * malformed rows, and surface an omitted currency/mic as null (never "").
 */
describe('FinnhubProvider.listSymbols', () => {
  let provider: FinnhubProvider;

  beforeEach(() => {
    const config = {
      get: jest.fn().mockReturnValue('test-api-key'),
    } as unknown as ConfigService;
    provider = new FinnhubProvider(config);
  });

  afterEach(() => jest.restoreAllMocks());

  function mockList(body: unknown) {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(body),
    } as Response);
  }

  it('parses rows with symbol / name / currency / mic / type', async () => {
    mockList([
      {
        symbol: 'AAPL',
        displaySymbol: 'AAPL',
        description: 'APPLE INC',
        type: 'Common Stock',
        currency: 'USD',
        mic: 'XNGS',
        figi: 'BBG000B9Y5X2',
      },
    ]);

    const rows = await provider.listSymbols('US');

    expect(rows).toEqual([
      {
        symbol: 'AAPL',
        displaySymbol: 'AAPL',
        description: 'APPLE INC',
        type: 'Common Stock',
        currency: 'USD',
        mic: 'XNGS',
      },
    ]);
  });

  it('drops ONLY rows missing the identity symbol — keeps nameless/typeless rows (the caller filters + name is a pending marker, ADR-27)', async () => {
    mockList([
      { displaySymbol: 'X', description: 'No symbol', type: 'Common Stock' }, // dropped: no identity
      {
        symbol: 'NOTYPE',
        displaySymbol: 'NOTYPE',
        description: 'Missing type',
      }, // kept, type=''
      { symbol: 'NONAME', type: 'ETP' }, // kept, description=null
      {
        symbol: 'GOOD',
        displaySymbol: 'GOOD',
        description: 'Valid',
        type: 'ETP',
        currency: 'USD',
        mic: 'ARCX',
      },
    ]);

    const rows = await provider.listSymbols('US');

    expect(rows.map((r) => r.symbol)).toEqual(['NOTYPE', 'NONAME', 'GOOD']);
    expect(rows.find((r) => r.symbol === 'NOTYPE')?.type).toBe(''); // omitted type → ""
    expect(rows.find((r) => r.symbol === 'NONAME')?.description).toBeNull(); // omitted name → null
  });

  it('drops rows whose symbol is an empty string', async () => {
    mockList([
      {
        symbol: '',
        displaySymbol: '',
        description: 'blank',
        type: 'Common Stock',
      },
      {
        symbol: '   ',
        displaySymbol: '',
        description: 'whitespace',
        type: 'ETP',
      },
    ]);

    await expect(provider.listSymbols('US')).resolves.toEqual([]);
  });

  it('normalizes omitted AND empty-string currency/mic to null (never a fabricated "")', async () => {
    mockList([
      {
        symbol: 'ZZZ',
        displaySymbol: 'ZZZ',
        description: 'Omitted currency/mic',
        type: 'Common Stock',
      },
      {
        symbol: 'OTC1',
        displaySymbol: 'OTC1',
        description: 'Empty-string currency/mic (OTC row)',
        type: 'Common Stock',
        currency: '',
        mic: '',
      },
    ]);

    const rows = await provider.listSymbols('US');

    expect(rows[0].currency).toBeNull(); // omitted
    expect(rows[0].mic).toBeNull();
    expect(rows[1].currency).toBeNull(); // "" normalized, not passed through
    expect(rows[1].mic).toBeNull();
  });

  it('returns [] when the response is not an array', async () => {
    mockList({ error: 'nope' });
    await expect(provider.listSymbols('US')).resolves.toEqual([]);
  });

  it('throws on a non-ok HTTP response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 429,
      json: () => Promise.resolve([]),
    } as Response);

    await expect(provider.listSymbols('US')).rejects.toThrow(
      'Finnhub API error: 429',
    );
  });

  it('throws when the API key is not configured', async () => {
    const config = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;
    const unconfigured = new FinnhubProvider(config);

    await expect(unconfigured.listSymbols('US')).rejects.toThrow(
      'Finnhub API key not configured',
    );
  });
});

/**
 * getSymbolInfo currency-label hygiene: a pence label (GBp/GBX) from the
 * profile2 endpoint must collapse to GBP before it can reach the symbol-info
 * Redis cache or the StockAsset master — GBp never leaves a provider.
 */
describe('FinnhubProvider.getSymbolInfo pence label', () => {
  afterEach(() => jest.restoreAllMocks());

  function makeProvider(): FinnhubProvider {
    const config = {
      get: jest.fn().mockReturnValue('test-api-key'),
    } as unknown as ConfigService;
    return new FinnhubProvider(config);
  }

  it('normalizes a GBp profile currency to GBP', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          currency: 'GBp',
          exchange: 'LONDON STOCK EXCHANGE',
          name: 'Vodafone Group Plc',
        }),
    } as Response);

    const info = await makeProvider().getSymbolInfo('VOD.L');

    expect(info.currency).toBe('GBP');
    expect(info.exchange).toBe('LONDON STOCK EXCHANGE');
  });

  it('leaves a real ISO currency untouched', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ currency: 'USD', exchange: 'NASDAQ' }),
    } as Response);

    const info = await makeProvider().getSymbolInfo('AAPL');

    expect(info.currency).toBe('USD');
  });
});

/**
 * Quote vintage (`QuoteData.timestamp`) — the provider's "printed at" epoch,
 * or `null`. Finnhub answers `t: 0` for a symbol it holds no trade record
 * for; 0 is not a usable vintage (it dates a bar to 1970), and the
 * provisional-close writer (ADR-76) files a stored bar under the session this
 * value falls in.
 */
describe('FinnhubProvider.getQuote quote vintage', () => {
  let provider: FinnhubProvider;

  beforeEach(() => {
    const config = {
      get: jest.fn().mockReturnValue('test-api-key'),
    } as unknown as ConfigService;
    provider = new FinnhubProvider(config);
  });

  afterEach(() => jest.restoreAllMocks());

  const mockQuote = (t: number) => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          c: 110,
          d: 10,
          dp: 9.5,
          h: 111,
          l: 105,
          o: 106,
          pc: 100,
          t,
        }),
    } as Response);
  };

  it('passes through a real trade timestamp', async () => {
    const printedAt = Math.floor(Date.UTC(2026, 8, 11, 20, 0, 0) / 1000);
    mockQuote(printedAt);

    const quote = await provider.getQuote('AAPL');

    expect(quote.timestamp).toBe(printedAt);
  });

  it('returns null for Finnhub’s t: 0 "no trade record" answer', async () => {
    mockQuote(0);

    const quote = await provider.getQuote('AAPL');

    // Not 0 — an epoch-0 vintage would date a provisional bar to 1970-01-01.
    expect(quote.timestamp).toBeNull();
  });

  it('returns null when Finnhub omits t entirely', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          c: 110,
          d: 10,
          dp: 9.5,
          h: 111,
          l: 105,
          o: 106,
          pc: 100,
        }),
    } as Response);

    const quote = await provider.getQuote('AAPL');

    expect(quote.timestamp).toBeNull();
  });

  it('returns null for a millisecond-scale t rather than mis-dating it', async () => {
    mockQuote(Date.now());

    const quote = await provider.getQuote('AAPL');

    expect(quote.timestamp).toBeNull();
  });
});
