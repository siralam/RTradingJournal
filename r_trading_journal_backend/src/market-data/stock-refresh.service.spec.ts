import { Test, TestingModule } from '@nestjs/testing';
import {
  StockRefreshService,
  PrimeCacheOutcome,
} from './stock-refresh.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { FinnhubProvider } from './providers/finnhub.provider';
import { YahooProvider } from './providers/yahoo.provider';
import {
  FinnhubRateLimiterService,
  SLOT_FREES_WITHIN_MS,
} from './finnhub-rate-limiter.service';
import { InvalidStockSymbolError } from './errors/invalid-stock-symbol.error';
import { STOCK_PRICE_CACHE_TTL_SECONDS } from './stock-price-cache';
import { stockPriceHealthKey } from './stock-price-health';

const mockPrisma = {
  position: {
    findMany: jest.fn(),
  },
  // Venue lookups for dotted symbols (see symbol-venue.ts). Default: no StockAsset row →
  // the string heuristic routes.
  stockAsset: {
    findUnique: jest.fn().mockResolvedValue(null),
    findMany: jest.fn().mockResolvedValue([]),
  },
};

const mockRedis = {
  get: jest.fn(),
  set: jest.fn(),
  setMany: jest.fn(),
  mget: jest.fn(),
  del: jest.fn(),
  isAvailable: true,
};

const mockFinnhub = {
  isConfigured: true,
  getQuote: jest.fn(),
};

const mockYahoo = {
  isConfigured: true,
  getQuote: jest.fn(),
};

// A taken rate-limit slot. `jest.clearAllMocks()` resets its `release` calls.
const SLOT = { release: jest.fn(), cancel: jest.fn() };

const mockRateLimiter = {
  tryConsume: jest.fn(),
  acquire: jest.fn(),
};

function makeQuote(overrides: Record<string, any> = {}) {
  return {
    ticker: 'AAPL',
    price: 185.5,
    open: 184.0,
    high: 186.0,
    low: 183.5,
    previousClose: 184.5,
    change: 1.0,
    changePercent: 0.54,
    timestamp: 1234567890,
    ...overrides,
  };
}

describe('StockRefreshService', () => {
  let service: StockRefreshService;

  beforeEach(async () => {
    jest.clearAllMocks();

    // Safe defaults
    mockFinnhub.isConfigured = true;
    mockYahoo.isConfigured = true;
    mockRateLimiter.tryConsume.mockReturnValue(SLOT);
    mockRateLimiter.acquire.mockResolvedValue(null);
    mockRedis.get.mockResolvedValue(null);
    mockRedis.set.mockResolvedValue(undefined);
    mockRedis.setMany.mockResolvedValue(undefined);
    mockRedis.mget.mockImplementation((keys: string[]) =>
      Promise.resolve(keys.map(() => null)),
    );
    mockRedis.del.mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StockRefreshService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: RedisService, useValue: mockRedis },
        { provide: FinnhubProvider, useValue: mockFinnhub },
        { provide: YahooProvider, useValue: mockYahoo },
        { provide: FinnhubRateLimiterService, useValue: mockRateLimiter },
      ],
    }).compile();

    service = module.get<StockRefreshService>(StockRefreshService);
  });

  // ─── primeCacheIfMissing (Finnhub / US path) ─────────────────────────────────

  describe('primeCacheIfMissing — US ticker (Finnhub path)', () => {
    describe('NOT_CONFIGURED', () => {
      it('returns NOT_CONFIGURED when Finnhub is not configured and ticker is US', async () => {
        mockFinnhub.isConfigured = false;

        const result = await service.primeCacheIfMissing(
          'AAPL',
          null,
          'priority',
        );

        expect(result).toBe<PrimeCacheOutcome>('NOT_CONFIGURED');
      });

      it('does not consume a rate limit token or call Finnhub when not configured', async () => {
        mockFinnhub.isConfigured = false;

        await service.primeCacheIfMissing('AAPL', null, 'priority');

        expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
        expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
        expect(mockYahoo.getQuote).not.toHaveBeenCalled();
      });
    });

    describe('ALREADY_CACHED', () => {
      it('returns ALREADY_CACHED when ticker is already in Redis', async () => {
        mockRedis.get.mockResolvedValue(
          JSON.stringify({ ticker: 'AAPL', assetType: 'STOCK', price: 185.5 }),
        );

        const result = await service.primeCacheIfMissing(
          'AAPL',
          null,
          'priority',
        );

        expect(result).toBe<PrimeCacheOutcome>('ALREADY_CACHED');
      });

      it('does not consume a rate limit token when ticker is already cached', async () => {
        mockRedis.get.mockResolvedValue(
          JSON.stringify({ ticker: 'AAPL', assetType: 'STOCK', price: 185.5 }),
        );

        await service.primeCacheIfMissing('AAPL', null, 'priority');

        expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
        expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
      });

      it('checks the correct Redis key for the ticker', async () => {
        mockRedis.get.mockResolvedValue(
          JSON.stringify({ ticker: 'MSFT', assetType: 'STOCK', price: 185.5 }),
        );

        await service.primeCacheIfMissing('MSFT', null, 'priority');

        expect(mockRedis.get).toHaveBeenCalledWith('price:STOCK:MSFT');
      });
    });

    describe('corrupt record (the repair edge)', () => {
      it('re-primes a record the readers cannot parse, instead of calling it ALREADY_CACHED', async () => {
        // Without this, the readers and this gate disagree about what "present"
        // means: readers treat an unparseable record as a miss and fall through
        // to a billed provider call on EVERY request, while this gate refuses
        // to repair it — and the record survives the full 7-day TTL because the
        // TTL is re-applied on every write.
        mockRedis.get.mockResolvedValue('{not json');
        mockRateLimiter.tryConsume.mockReturnValue(SLOT);
        mockFinnhub.getQuote.mockResolvedValue(makeQuote({ ticker: 'AAPL' }));

        const result = await service.primeCacheIfMissing(
          'AAPL',
          null,
          'priority',
        );

        expect(result).toBe<PrimeCacheOutcome>('CACHED');
        expect(mockRedis.set).toHaveBeenCalledTimes(1);
      });

      it('still short-circuits on a parseable record', async () => {
        mockRedis.get.mockResolvedValue(
          JSON.stringify({ ticker: 'AAPL', assetType: 'STOCK', price: 185.5 }),
        );

        const result = await service.primeCacheIfMissing(
          'AAPL',
          null,
          'priority',
        );

        expect(result).toBe<PrimeCacheOutcome>('ALREADY_CACHED');
        expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
      });
    });

    describe('RATE_LIMITED', () => {
      it('returns RATE_LIMITED when rate limiter rejects the call', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockRateLimiter.tryConsume.mockReturnValue(null);

        const result = await service.primeCacheIfMissing(
          'AAPL',
          null,
          'priority',
        );

        expect(result).toBe<PrimeCacheOutcome>('RATE_LIMITED');
      });

      it('does not call Finnhub when rate limited', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockRateLimiter.tryConsume.mockReturnValue(null);

        await service.primeCacheIfMissing('AAPL', null, 'priority');

        expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
      });

      it('asks the rate limiter on the lane the caller chose', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockFinnhub.getQuote.mockResolvedValue(makeQuote());

        await service.primeCacheIfMissing('AAPL', null, 'interactive');

        expect(mockRateLimiter.tryConsume).toHaveBeenCalledWith('interactive');
      });

      it('does not write to Redis when rate limited', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockRateLimiter.tryConsume.mockReturnValue(null);

        await service.primeCacheIfMissing('AAPL', null, 'priority');

        expect(mockRedis.set).not.toHaveBeenCalled();
      });
    });

    describe('CACHED (happy path)', () => {
      it('returns CACHED after successfully fetching and writing to Redis', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockRateLimiter.tryConsume.mockReturnValue(SLOT);
        mockFinnhub.getQuote.mockResolvedValue(makeQuote({ ticker: 'AAPL' }));

        const result = await service.primeCacheIfMissing(
          'AAPL',
          null,
          'priority',
        );

        expect(result).toBe<PrimeCacheOutcome>('CACHED');
      });

      it('writes the fetched price to the correct Redis key with the 7-day safety TTL', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockRateLimiter.tryConsume.mockReturnValue(SLOT);
        mockFinnhub.getQuote.mockResolvedValue(
          makeQuote({ ticker: 'AAPL', price: 185.5 }),
        );

        await service.primeCacheIfMissing('AAPL', null, 'priority');

        expect(mockRedis.set).toHaveBeenCalledWith(
          'price:STOCK:AAPL',
          expect.stringContaining('"price":185.5'),
          604800, // 7 days — orphan-reap safety TTL, re-applied every write
        );
      });

      it('caches the provider quote vintage as providerAsOf, distinct from the fetch time', async () => {
        jest
          .useFakeTimers()
          .setSystemTime(new Date('2026-09-12T09:00:00.000Z'));
        mockRedis.get.mockResolvedValue(null);
        mockRateLimiter.tryConsume.mockReturnValue(SLOT);
        // 2026-09-11 20:00:00 UTC — the closing print.
        const printedAt = Math.floor(Date.UTC(2026, 8, 11, 20, 0, 0) / 1000);
        mockFinnhub.getQuote.mockResolvedValue(
          makeQuote({ ticker: 'AAPL', timestamp: printedAt }),
        );

        await service.primeCacheIfMissing('AAPL', null, 'priority');

        const [, payload] = mockRedis.set.mock.calls[0] as [string, string];
        const cached = JSON.parse(payload) as {
          providerAsOf: string | null;
          updatedAt: string;
        };
        // The vintage is the provider's print time...
        expect(cached.providerAsOf).toBe('2026-09-11T20:00:00.000Z');
        // ...while `updatedAt` is OUR fetch time. Asserted as an equality
        // against the pinned clock rather than as `not.toBe(providerAsOf)`,
        // which would pass for the wrong reason (any two differing strings).
        // The distinction is the whole point: a provider frozen on a stale
        // print still advances `updatedAt` every 60s.
        expect(cached.updatedAt).toBe('2026-09-12T09:00:00.000Z');
        jest.useRealTimers();
      });

      it('caches providerAsOf as null when the provider supplied no vintage', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockRateLimiter.tryConsume.mockReturnValue(SLOT);
        mockFinnhub.getQuote.mockResolvedValue(
          makeQuote({ ticker: 'AAPL', timestamp: null }),
        );

        await service.primeCacheIfMissing('AAPL', null, 'priority');

        const [, payload] = mockRedis.set.mock.calls[0] as [string, string];
        const cached = JSON.parse(payload) as { providerAsOf: string | null };
        // Never back-filled with "now" — an unattributable price must stay
        // unattributable so the provisional-close writer skips it (ADR-76).
        expect(cached.providerAsOf).toBeNull();
      });

      it('calls Finnhub with the correct ticker for US symbols', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockRateLimiter.tryConsume.mockReturnValue(SLOT);
        mockFinnhub.getQuote.mockResolvedValue(makeQuote({ ticker: 'TSLA' }));

        await service.primeCacheIfMissing('TSLA', null, 'priority');

        expect(mockFinnhub.getQuote).toHaveBeenCalledWith('TSLA');
        expect(mockYahoo.getQuote).not.toHaveBeenCalled();
      });
    });

    describe('InvalidStockSymbolError', () => {
      it('rethrows InvalidStockSymbolError so the caller can reject position creation', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockRateLimiter.tryConsume.mockReturnValue(SLOT);
        mockFinnhub.getQuote.mockRejectedValue(
          new InvalidStockSymbolError('FAKEXYZ'),
        );

        await expect(
          service.primeCacheIfMissing('FAKEXYZ', null, 'priority'),
        ).rejects.toThrow(InvalidStockSymbolError);
      });

      it('does not write anything to Redis when symbol is invalid', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockRateLimiter.tryConsume.mockReturnValue(SLOT);
        mockFinnhub.getQuote.mockRejectedValue(
          new InvalidStockSymbolError('FAKEXYZ'),
        );

        await expect(
          service.primeCacheIfMissing('FAKEXYZ', null, 'priority'),
        ).rejects.toThrow();
        expect(mockRedis.set).not.toHaveBeenCalled();
      });

      it('still gives the rate-limit slot back when the call fails', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockFinnhub.getQuote.mockRejectedValue(
          new InvalidStockSymbolError('FAKEXYZ'),
        );

        await expect(
          service.primeCacheIfMissing('FAKEXYZ', null, 'priority'),
        ).rejects.toThrow();
        expect(SLOT.release).toHaveBeenCalledTimes(1);
      });
    });

    describe('FETCH_ERROR', () => {
      it('returns FETCH_ERROR on transient network errors without rethrowing', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockRateLimiter.tryConsume.mockReturnValue(SLOT);
        mockFinnhub.getQuote.mockRejectedValue(new Error('Network timeout'));

        const result = await service.primeCacheIfMissing(
          'AAPL',
          null,
          'priority',
        );

        expect(result).toBe<PrimeCacheOutcome>('FETCH_ERROR');
      });

      it('does not write to Redis on a fetch error', async () => {
        mockRedis.get.mockResolvedValue(null);
        mockRateLimiter.tryConsume.mockReturnValue(SLOT);
        mockFinnhub.getQuote.mockRejectedValue(new Error('Network timeout'));

        await service.primeCacheIfMissing('AAPL', null, 'priority');

        expect(mockRedis.set).not.toHaveBeenCalled();
      });
    });
  });

  // ─── primeCacheIfMissing (Yahoo / non-US path) ───────────────────────────────

  describe('primeCacheIfMissing — non-US ticker (Yahoo path)', () => {
    it('routes symbols with a dot suffix to Yahoo and bypasses the Finnhub rate limiter', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockYahoo.getQuote.mockResolvedValue(
        makeQuote({ ticker: '2828.HK', price: 90.5 }),
      );

      const result = await service.primeCacheIfMissing(
        '2828',
        '2828.HK',
        'priority',
      );

      expect(result).toBe<PrimeCacheOutcome>('CACHED');
      expect(mockYahoo.getQuote).toHaveBeenCalledWith('2828.HK');
      expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
      expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
    });

    it('succeeds via Yahoo even when Finnhub is not configured', async () => {
      mockFinnhub.isConfigured = false;
      mockRedis.get.mockResolvedValue(null);
      mockYahoo.getQuote.mockResolvedValue(
        makeQuote({ ticker: 'VOD.L', price: 75.2 }),
      );

      const result = await service.primeCacheIfMissing(
        'VOD',
        'VOD.L',
        'priority',
      );

      expect(result).toBe<PrimeCacheOutcome>('CACHED');
      expect(mockYahoo.getQuote).toHaveBeenCalledWith('VOD.L');
    });

    it('writes the Yahoo-fetched price under the LISTING key, not the typed ticker (ADR-76 amendment)', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockYahoo.getQuote.mockResolvedValue(
        makeQuote({ ticker: '2828.HK', price: 90.5 }),
      );

      await service.primeCacheIfMissing('2828', '2828.HK', 'priority');

      // The "is it already cached?" read uses the same key as the write.
      expect(mockRedis.get).toHaveBeenCalledWith('price:STOCK:2828.HK');
      expect(mockRedis.set).toHaveBeenCalledWith(
        'price:STOCK:2828.HK',
        expect.stringContaining('"price":90.5'),
        604800,
      );
      // The record states its listing, so a consumer can tell it apart from
      // a pre-amendment record keyed on the typed ticker.
      expect(mockRedis.set).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining('"listing":"2828.HK"'),
        expect.any(Number),
      );
    });

    it('rethrows InvalidStockSymbolError from Yahoo', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockYahoo.getQuote.mockRejectedValue(
        new InvalidStockSymbolError('BOGUS.HK'),
      );

      await expect(
        service.primeCacheIfMissing('BOGUS', 'BOGUS.HK', 'priority'),
      ).rejects.toThrow(InvalidStockSymbolError);
    });

    it('returns FETCH_ERROR on transient Yahoo errors', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockYahoo.getQuote.mockRejectedValue(new Error('Network timeout'));

      const result = await service.primeCacheIfMissing(
        '2828',
        '2828.HK',
        'priority',
      );

      expect(result).toBe<PrimeCacheOutcome>('FETCH_ERROR');
    });
  });

  describe('primeCacheIfMissing — dotted US class shares (see symbol-venue.ts)', () => {
    it('routes a string-provable class share (BRK.B, no asset row) to Finnhub', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockRateLimiter.tryConsume.mockReturnValue(SLOT);
      mockFinnhub.getQuote.mockResolvedValue(
        makeQuote({ ticker: 'BRK.B', price: 412.3 }),
      );

      const result = await service.primeCacheIfMissing(
        'BRK.B',
        'BRK.B',
        'priority',
      );

      expect(result).toBe<PrimeCacheOutcome>('CACHED');
      expect(mockFinnhub.getQuote).toHaveBeenCalledWith('BRK.B');
      expect(mockYahoo.getQuote).not.toHaveBeenCalled();
    });

    it('routes a venue-suffix-colliding class share (MKC.V) to Finnhub via the STORED venue', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockRateLimiter.tryConsume.mockReturnValue(SLOT);
      // The string reads as TSX Venture; only the stored venue reveals NYSE.
      mockPrisma.stockAsset.findUnique.mockResolvedValueOnce({
        exchange: { exchangeCode: 'US' },
      });
      mockFinnhub.getQuote.mockResolvedValue(
        makeQuote({ ticker: 'MKC.V', price: 71.9 }),
      );

      const result = await service.primeCacheIfMissing(
        'MKC.V',
        'MKC.V',
        'priority',
      );

      expect(result).toBe<PrimeCacheOutcome>('CACHED');
      expect(mockFinnhub.getQuote).toHaveBeenCalledWith('MKC.V');
      expect(mockYahoo.getQuote).not.toHaveBeenCalled();
    });

    it('a dotted symbol with a stored NON-US venue still routes to Yahoo', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockPrisma.stockAsset.findUnique.mockResolvedValueOnce({
        exchange: { exchangeCode: 'V' },
      });
      mockYahoo.getQuote.mockResolvedValue(
        makeQuote({ ticker: 'ABC.V', price: 3.1 }),
      );

      const result = await service.primeCacheIfMissing(
        'ABC.V',
        'ABC.V',
        'priority',
      );

      expect(result).toBe<PrimeCacheOutcome>('CACHED');
      expect(mockYahoo.getQuote).toHaveBeenCalledWith('ABC.V');
      expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
    });
  });

  // ─── primeCacheIfMissing (waiting in line: the import commit) ─────────────

  describe("primeCacheIfMissing — 'priority-wait' lane", () => {
    it('waits for a priority slot, bounded and stoppable, then fetches', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockRateLimiter.acquire.mockResolvedValueOnce(SLOT);
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());

      await expect(
        service.primeCacheIfMissing('AAPL', null, 'priority-wait'),
      ).resolves.toBe<PrimeCacheOutcome>('CACHED');
      expect(mockRateLimiter.acquire).toHaveBeenCalledWith(
        'priority',
        SLOT_FREES_WITHIN_MS,
        expect.any(AbortSignal),
      );
      expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
      expect(SLOT.release).toHaveBeenCalledTimes(1);
    });

    it('gives the unsent slot back when the price arrived while it waited', async () => {
      mockRedis.get
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(
          JSON.stringify({ ticker: 'AAPL', assetType: 'STOCK', price: 185.5 }),
        );
      mockRateLimiter.acquire.mockResolvedValueOnce(SLOT);

      await expect(
        service.primeCacheIfMissing('AAPL', null, 'priority-wait'),
      ).resolves.toBe<PrimeCacheOutcome>('ALREADY_CACHED');
      expect(SLOT.cancel).toHaveBeenCalledTimes(1);
      expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
    });

    it('returns RATE_LIMITED when no slot came in time', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockRateLimiter.acquire.mockResolvedValueOnce(null);

      await expect(
        service.primeCacheIfMissing('AAPL', null, 'priority-wait'),
      ).resolves.toBe<PrimeCacheOutcome>('RATE_LIMITED');
      expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
    });
  });

  // ─── primeCacheIfMissing (concurrent dedupe) ──────────────────────────────

  describe('primeCacheIfMissing — concurrent calls for the same ticker', () => {
    it('coalesces in-flight calls so only one rate-limit token and upstream fetch are spent', async () => {
      mockRedis.get.mockResolvedValue(null);
      let resolveQuote!: (value: ReturnType<typeof makeQuote>) => void;
      mockFinnhub.getQuote.mockReturnValue(
        new Promise((resolve) => {
          resolveQuote = resolve;
        }),
      );

      const p1 = service.primeCacheIfMissing('AAPL', null, 'priority');
      const p2 = service.primeCacheIfMissing('AAPL', null, 'priority');

      resolveQuote(makeQuote());
      const [r1, r2] = await Promise.all([p1, p2]);

      expect(r1).toBe<PrimeCacheOutcome>('CACHED');
      expect(r2).toBe<PrimeCacheOutcome>('CACHED');
      expect(mockRateLimiter.tryConsume).toHaveBeenCalledTimes(1);
      expect(mockFinnhub.getQuote).toHaveBeenCalledTimes(1);
      expect(mockRedis.set).toHaveBeenCalledTimes(1);
    });

    it('shares an InvalidStockSymbolError rejection with all concurrent callers', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockFinnhub.getQuote.mockRejectedValue(
        new InvalidStockSymbolError('FAKEXYZ'),
      );

      const p1 = service.primeCacheIfMissing('FAKEXYZ', null, 'priority');
      const p2 = service.primeCacheIfMissing('FAKEXYZ', null, 'priority');

      await expect(p1).rejects.toThrow(InvalidStockSymbolError);
      await expect(p2).rejects.toThrow(InvalidStockSymbolError);
      expect(mockFinnhub.getQuote).toHaveBeenCalledTimes(1);
    });

    it('does NOT coalesce two listings typed with the same ticker', async () => {
      // `SHOP` → SHOP.TO and `SHOP` → SHOP are two instruments with two keys;
      // sharing one in-flight fetch would write one listing's price only.
      mockRedis.get.mockResolvedValue(null);
      mockFinnhub.getQuote.mockResolvedValue(makeQuote({ price: 110 }));
      mockYahoo.getQuote.mockResolvedValue(makeQuote({ price: 150 }));

      await Promise.all([
        service.primeCacheIfMissing('SHOP', 'SHOP.TO', 'priority'),
        service.primeCacheIfMissing('SHOP', 'SHOP', 'priority'),
      ]);

      expect(mockYahoo.getQuote).toHaveBeenCalledWith('SHOP.TO');
      expect(mockFinnhub.getQuote).toHaveBeenCalledWith('SHOP');
      expect(mockRedis.set).toHaveBeenCalledWith(
        'price:STOCK:SHOP.TO',
        expect.stringContaining('"price":150'),
        604800,
      );
      expect(mockRedis.set).toHaveBeenCalledWith(
        'price:STOCK:SHOP',
        expect.stringContaining('"price":110'),
        604800,
      );
    });

    it('does not make a user wait behind an import prime waiting in line', async () => {
      // The import's prime waits for a slot; the user's POST /positions check
      // for the same listing must take its own interactive slot at once.
      mockRedis.get.mockResolvedValue(null);
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());
      let freeSlot!: (slot: typeof SLOT | null) => void;
      mockRateLimiter.acquire.mockReturnValueOnce(
        new Promise((resolve) => {
          freeSlot = resolve;
        }),
      );

      const importPrime = service.primeCacheIfMissing(
        'AAPL',
        null,
        'priority-wait',
      );
      await expect(
        service.primeCacheIfMissing('AAPL', null, 'interactive'),
      ).resolves.toBe<PrimeCacheOutcome>('CACHED');
      expect(mockRateLimiter.tryConsume).toHaveBeenCalledWith('interactive');

      freeSlot(null);
      await expect(importPrime).resolves.toBe<PrimeCacheOutcome>(
        'RATE_LIMITED',
      );
    });

    it('lets a dashboard self-heal join an import prime, but never the other way round', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());
      let freeSlot!: (slot: typeof SLOT | null) => void;
      mockRateLimiter.acquire.mockReturnValueOnce(
        new Promise((resolve) => {
          freeSlot = resolve;
        }),
      );

      const importPrime = service.primeCacheIfMissing(
        'AAPL',
        null,
        'priority-wait',
      );
      const selfHeal = service.primeCacheIfMissing('AAPL', null, 'priority');
      freeSlot(SLOT);

      await expect(importPrime).resolves.toBe<PrimeCacheOutcome>('CACHED');
      await expect(selfHeal).resolves.toBe<PrimeCacheOutcome>('CACHED');
      expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
      expect(mockFinnhub.getQuote).toHaveBeenCalledTimes(1);
    });

    it('does not let an import prime join a self-heal that found no slot', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());
      mockRateLimiter.tryConsume.mockReturnValueOnce(null);
      mockRateLimiter.acquire.mockResolvedValueOnce(SLOT);

      const selfHeal = service.primeCacheIfMissing('AAPL', null, 'priority');
      const importPrime = service.primeCacheIfMissing(
        'AAPL',
        null,
        'priority-wait',
      );

      await expect(selfHeal).resolves.toBe<PrimeCacheOutcome>('RATE_LIMITED');
      await expect(importPrime).resolves.toBe<PrimeCacheOutcome>('CACHED');
    });

    it('starts a fresh fetch after the previous in-flight call settles', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());

      await service.primeCacheIfMissing('AAPL', null, 'priority');
      await service.primeCacheIfMissing('AAPL', null, 'priority');

      expect(mockFinnhub.getQuote).toHaveBeenCalledTimes(2);
    });
  });

  // ─── non-blocking boot (deferred first run) ──────────────────────────────────

  describe('onModuleInit — deferred fire-and-forget first run', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('does not run the initial tick synchronously during bootstrap', () => {
      jest.useFakeTimers();
      const tickSpy = jest.spyOn(service, 'tick').mockResolvedValue();

      service.onModuleInit();

      expect(tickSpy).not.toHaveBeenCalled();
    });

    it('runs the initial tick after the first-run delay elapses', () => {
      jest.useFakeTimers();
      const tickSpy = jest.spyOn(service, 'tick').mockResolvedValue();

      service.onModuleInit();
      jest.advanceTimersByTime(30_000);

      expect(tickSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('tick — internal error handling', () => {
    it('swallows a transient DB error from the queue rebuild instead of rejecting', async () => {
      mockPrisma.position.findMany.mockRejectedValue(new Error('db not ready'));

      await expect(service.tick()).resolves.toBeUndefined();
    });

    it('releases the isProcessing lock after an error so the next tick runs', async () => {
      mockPrisma.position.findMany
        .mockRejectedValueOnce(new Error('db not ready'))
        .mockResolvedValue([]);

      await service.tick();
      await service.tick();

      expect(mockPrisma.position.findMany).toHaveBeenCalledTimes(2);
    });
  });

  describe('tick — a full Finnhub window', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    const usOpen = () =>
      // Wed 16:00 UTC — NYSE in session.
      jest.useFakeTimers({
        now: new Date('2026-09-23T16:00:00Z'),
        doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
      });

    it('waits for the next free slot and finishes the round in the same run', async () => {
      usOpen();
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'AAPL', canonicalSymbol: 'AAPL', currency: 'USD' },
        { ticker: 'MSFT', canonicalSymbol: 'MSFT', currency: 'USD' },
      ]);
      mockFinnhub.getQuote.mockImplementation((s: string) =>
        Promise.resolve(makeQuote({ ticker: s })),
      );
      // The window is full for the first ticker only; a slot frees while it waits.
      mockRateLimiter.tryConsume.mockReturnValueOnce(null);
      mockRateLimiter.acquire.mockResolvedValueOnce(SLOT);

      await service.tick();

      expect(mockRateLimiter.acquire).toHaveBeenCalledTimes(1);
      expect(mockRateLimiter.acquire).toHaveBeenCalledWith(
        'live',
        SLOT_FREES_WITHIN_MS,
        expect.any(AbortSignal),
      );
      expect(mockFinnhub.getQuote).toHaveBeenCalledWith('AAPL');
      expect(mockFinnhub.getQuote).toHaveBeenCalledWith('MSFT');
      expect(service.getHeartbeat().queueLength).toBe(0);
      expect(service.getHeartbeat().lastCycleCompletedAt).not.toBeNull();
    });

    it('skips a second run that starts while the first is still waiting', async () => {
      usOpen();
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'AAPL', canonicalSymbol: 'AAPL', currency: 'USD' },
      ]);
      mockFinnhub.getQuote.mockImplementation((s: string) =>
        Promise.resolve(makeQuote({ ticker: s })),
      );
      mockRateLimiter.tryConsume.mockReturnValueOnce(null);
      let freeSlot!: () => void;
      mockRateLimiter.acquire.mockReturnValueOnce(
        new Promise((resolve) => {
          freeSlot = () => resolve(SLOT);
        }),
      );

      const first = service.tick();
      // Let the first run reach its wait (real `setImmediate`, not faked).
      while (mockRateLimiter.acquire.mock.calls.length === 0)
        await new Promise((resolve) => setImmediate(resolve));
      const queueWhileWaiting = service.getHeartbeat().queueLength;

      await service.tick(); // the next interval fires while the first waits

      expect(service.getHeartbeat().queueLength).toBe(queueWhileWaiting);
      expect(mockPrisma.position.findMany).toHaveBeenCalledTimes(1);
      expect(mockRateLimiter.acquire).toHaveBeenCalledTimes(1);

      freeSlot();
      await first;
      expect(service.getHeartbeat().queueLength).toBe(0);
    });

    it('stops the round when the app shuts down while it waits', async () => {
      usOpen();
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'AAPL', canonicalSymbol: 'AAPL', currency: 'USD' },
      ]);
      mockRateLimiter.tryConsume.mockReturnValue(null);
      mockRateLimiter.acquire.mockImplementation(
        (_lane: string, _ms: number, signal: AbortSignal) =>
          new Promise((resolve) =>
            signal.addEventListener('abort', () => resolve(null)),
          ),
      );

      const running = service.tick();
      while (mockRateLimiter.acquire.mock.calls.length === 0)
        await new Promise((resolve) => setImmediate(resolve));
      service.onModuleDestroy();
      await running;

      expect(mockRateLimiter.acquire).toHaveBeenCalledTimes(1);

      expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
      expect(service.getHeartbeat().tickStartedAt).toBeNull();
    });

    it('leaves the rest for the next run when no slot frees in time', async () => {
      usOpen();
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'AAPL', canonicalSymbol: 'AAPL', currency: 'USD' },
      ]);
      mockRateLimiter.tryConsume.mockReturnValue(null);
      mockRateLimiter.acquire.mockResolvedValue(null);

      await service.tick();

      expect(mockRateLimiter.acquire).toHaveBeenCalledTimes(1);
      expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
      expect(service.getHeartbeat().queueLength).toBeGreaterThan(0);
    });

    it('releases each slot only after its call is over, also when the call fails', async () => {
      usOpen();
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'AAPL', canonicalSymbol: 'AAPL', currency: 'USD' },
      ]);
      const slots: { release: jest.Mock }[] = [];
      mockRateLimiter.tryConsume.mockImplementation(() => {
        const slot = { release: jest.fn() };
        slots.push(slot);
        return slot;
      });
      let failAapl!: (error: Error) => void;
      mockFinnhub.getQuote.mockImplementation((s: string) =>
        s === 'AAPL'
          ? new Promise((_resolve, reject) => {
              failAapl = reject;
            })
          : Promise.resolve(makeQuote({ ticker: s })),
      );

      const running = service.tick();
      // Let the loop send every call; AAPL's call is still waiting.
      for (let i = 0; i < 20 && !failAapl; i++) await Promise.resolve();
      const aaplSlot =
        slots[mockFinnhub.getQuote.mock.calls.findIndex(([s]) => s === 'AAPL')];
      expect(aaplSlot.release).not.toHaveBeenCalled();

      failAapl(new Error('Finnhub HTTP 500'));
      await running;

      expect(slots.length).toBe(mockFinnhub.getQuote.mock.calls.length);
      for (const slot of slots) expect(slot.release).toHaveBeenCalledTimes(1);
    });
  });

  describe('tick — one refresh per LISTING (ADR-76 amendment)', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('refreshes two listings typed with the same ticker, each under its own key', async () => {
      // Wed 16:00 UTC — NYSE and TSX both in session.
      jest.useFakeTimers({
        now: new Date('2026-09-23T16:00:00Z'),
        doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
      });
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'SHOP', canonicalSymbol: 'SHOP.TO', currency: 'CAD' },
        { ticker: 'SHOP', canonicalSymbol: 'SHOP', currency: 'USD' },
      ]);
      mockFinnhub.getQuote.mockResolvedValue(makeQuote({ price: 110 }));
      mockYahoo.getQuote.mockResolvedValue(makeQuote({ price: 150 }));

      await service.tick();

      expect(mockRedis.set).toHaveBeenCalledWith(
        'price:STOCK:SHOP.TO',
        expect.stringContaining('"price":150'),
        604800,
      );
      expect(mockRedis.set).toHaveBeenCalledWith(
        'price:STOCK:SHOP',
        expect.stringContaining('"price":110'),
        604800,
      );
    });

    it('refreshes a typed ticker and its listing once when they name the same listing', async () => {
      jest.useFakeTimers({
        now: new Date('2026-09-23T16:00:00Z'),
        doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
      });
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'RY', canonicalSymbol: 'RY.TO', currency: 'CAD' },
        { ticker: 'RY.TO', canonicalSymbol: 'RY.TO', currency: 'CAD' },
      ]);
      mockYahoo.getQuote.mockResolvedValue(makeQuote({ price: 170 }));

      await service.tick();

      expect(mockYahoo.getQuote).toHaveBeenCalledTimes(1);
      expect(mockYahoo.getQuote).toHaveBeenCalledWith('RY.TO');
    });
  });

  describe('tick — old records under a typed-ticker key (ADR-76 amendment)', () => {
    // Only PRICE-key deletes matter here: a successful fetch also deletes the
    // listing's failure record, whenever the real clock is in session.
    const priceKeyDeletes = () =>
      (mockRedis.del.mock.calls as [string[]][])
        .flatMap(([keys]) => keys)
        .filter((k) => k.startsWith('price:'));

    const legacy = JSON.stringify({
      ticker: 'SHOP',
      assetType: 'STOCK',
      price: 150, // SHOP.TO's CAD price, written under the typed ticker
    });
    const current = JSON.stringify({
      ticker: 'SHOP',
      listing: 'SHOP',
      assetType: 'STOCK',
      price: 110,
    });

    it('deletes an OLD record under a typed ticker that differs from its listing', async () => {
      // `price:STOCK:SHOP` is now the US listing's key, but the old refresh
      // filled it with SHOP.TO's price. It parses, so the read self-heal would
      // never replace it.
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'SHOP', canonicalSymbol: 'SHOP.TO', currency: 'CAD' },
        { ticker: 'SHOP', canonicalSymbol: 'SHOP', currency: 'USD' },
      ]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) => (k === 'price:STOCK:SHOP' ? legacy : null)),
        ),
      );

      await service.tick();

      expect(mockRedis.mget).toHaveBeenCalledWith(['price:STOCK:SHOP']);
      expect(mockRedis.del).toHaveBeenCalledWith(['price:STOCK:SHOP']);
    });

    it('never deletes a current-format record, so running every rebuild is safe', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'SHOP', canonicalSymbol: 'SHOP.TO', currency: 'CAD' },
        { ticker: 'SHOP', canonicalSymbol: 'SHOP', currency: 'USD' },
      ]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) => (k === 'price:STOCK:SHOP' ? current : null)),
        ),
      );

      await service.tick();

      expect(priceKeyDeletes()).toEqual([]);
    });

    it('does not look at keys whose typed ticker IS the listing', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'AAPL', canonicalSymbol: 'AAPL', currency: 'USD' },
        { ticker: 'OLD', canonicalSymbol: null, currency: 'USD' },
      ]);

      await service.tick();

      expect(mockRedis.mget).not.toHaveBeenCalled();
      expect(priceKeyDeletes()).toEqual([]);
    });
  });

  describe('failure record', () => {
    // Wed 16:00 UTC — NYSE and TSX both in session.
    beforeEach(() => {
      jest.useFakeTimers({
        now: new Date('2026-09-23T16:00:00Z'),
        doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
      });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    const healthWrites = () =>
      (mockRedis.set.mock.calls as [string, string, number][]).filter(([k]) =>
        k.startsWith('price_health:'),
      );

    it('writes a failure record when the loop fails to fetch a listing', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'RY', canonicalSymbol: 'RY.TO', currency: 'CAD' },
      ]);
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());
      mockYahoo.getQuote.mockRejectedValue(new Error('Yahoo HTTP 502'));

      await service.tick();

      const writes = healthWrites();
      expect(writes).toHaveLength(1);
      const [key, value, ttl] = writes[0];
      expect(key).toBe('price_health:STOCK:RY.TO');
      expect(ttl).toBe(7 * 24 * 60 * 60);
      expect(JSON.parse(value)).toEqual({
        firstFailedAt: '2026-09-23T16:00:00.000Z',
        lastFailedAt: '2026-09-23T16:00:00.000Z',
        failCount: 1,
        lastError: 'Yahoo HTTP 502',
        provider: 'YAHOO',
      });
    });

    it('continues the run of an existing record, keeping its start', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'RY', canonicalSymbol: 'RY.TO', currency: 'CAD' },
      ]);
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());
      mockYahoo.getQuote.mockRejectedValue(
        new InvalidStockSymbolError('RY.TO'),
      );
      mockRedis.get.mockImplementation((k: string) =>
        Promise.resolve(
          k === 'price_health:STOCK:RY.TO'
            ? JSON.stringify({
                firstFailedAt: '2026-09-21T14:00:00.000Z',
                lastFailedAt: '2026-09-23T15:59:00.000Z',
                failCount: 4,
                lastError: 'old',
                provider: 'YAHOO',
              })
            : null,
        ),
      );

      await service.tick();

      const record = JSON.parse(healthWrites()[0][1]) as Record<
        string,
        unknown
      >;
      expect(record).toMatchObject({
        firstFailedAt: '2026-09-21T14:00:00.000Z',
        failCount: 5,
      });
    });

    it('records the Finnhub provider for a US listing', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'AAPL', canonicalSymbol: 'AAPL', currency: 'USD' },
      ]);
      mockFinnhub.getQuote.mockImplementation((s: string) =>
        s === 'AAPL'
          ? Promise.reject(new Error('Finnhub HTTP 500'))
          : Promise.resolve(makeQuote({ ticker: s })),
      );

      await service.tick();

      const writes = healthWrites();
      expect(writes.map(([k]) => k)).toEqual(['price_health:STOCK:AAPL']);
      expect(JSON.parse(writes[0][1])).toMatchObject({ provider: 'FINNHUB' });
    });

    it('deletes the failure record when a fetch succeeds', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'RY', canonicalSymbol: 'RY.TO', currency: 'CAD' },
      ]);
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());
      mockYahoo.getQuote.mockResolvedValue(makeQuote({ price: 170 }));

      await service.tick();

      expect(mockRedis.del).toHaveBeenCalledWith(['price_health:STOCK:RY.TO']);
    });

    it('writes no record for a listing the rate limit kept the loop from trying', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'AAPL', canonicalSymbol: 'AAPL', currency: 'USD' },
      ]);
      mockRateLimiter.tryConsume.mockReturnValue(null);

      await service.tick();

      expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
      expect(healthWrites()).toHaveLength(0);
      expect(service.getHeartbeat().queueLength).toBeGreaterThan(0);
    });

    it('keeps the tick going when the failure record cannot be written', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'RY', canonicalSymbol: 'RY.TO', currency: 'CAD' },
      ]);
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());
      mockYahoo.getQuote.mockRejectedValue(new Error('Yahoo HTTP 502'));
      mockRedis.get.mockRejectedValue(new Error('redis gone'));

      await expect(service.tick()).resolves.toBeUndefined();

      // The other listings (the benchmarks) were still refreshed.
      expect(mockRedis.set).toHaveBeenCalledWith(
        'price:STOCK:SPY',
        expect.any(String),
        604800,
      );
      expect(service.getHeartbeat().tickStartedAt).toBeNull();
    });

    it('deletes the failure record when an on-demand prime succeeds', async () => {
      mockYahoo.getQuote.mockResolvedValue(makeQuote({ price: 170 }));

      await service.primeCacheIfMissing('RY.TO', 'RY.TO', 'priority');

      expect(mockRedis.del).toHaveBeenCalledWith(['price_health:STOCK:RY.TO']);
    });

    it('does not write a failure record when the on-demand prime fails', async () => {
      mockYahoo.getQuote.mockRejectedValue(new Error('timeout'));

      await expect(
        service.primeCacheIfMissing('RY.TO', 'RY.TO', 'priority'),
      ).resolves.toBe('FETCH_ERROR');

      expect(healthWrites()).toHaveLength(0);
    });
  });

  describe('getHeartbeat', () => {
    it('reports no cycle and no running tick before the first tick', () => {
      expect(service.getHeartbeat()).toEqual({
        lastCycleCompletedAt: null,
        tickStartedAt: null,
        queueLength: 0,
        cycleSize: 0,
        finnhubConfigured: true,
      });
    });

    it('stamps the end of a full cycle and clears the running tick', async () => {
      jest.useFakeTimers({
        now: new Date('2026-09-23T16:00:00Z'),
        doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
      });
      try {
        mockPrisma.position.findMany.mockResolvedValue([]);
        mockFinnhub.getQuote.mockResolvedValue(makeQuote());

        await service.tick();

        const hb = service.getHeartbeat();
        expect(hb.lastCycleCompletedAt).toEqual(
          new Date('2026-09-23T16:00:00Z'),
        );
        expect(hb.tickStartedAt).toBeNull();
        expect(hb.queueLength).toBe(0);
      } finally {
        jest.useRealTimers();
      }
    });

    it('stamps a finished cycle when every market is closed (empty queue)', async () => {
      jest.useFakeTimers({
        // Saturday — every market closed, so the rebuilt queue is empty.
        now: new Date('2026-09-26T12:00:00Z'),
        doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
      });
      try {
        mockPrisma.position.findMany.mockResolvedValue([]);

        await service.tick();

        expect(service.getHeartbeat().lastCycleCompletedAt).toEqual(
          new Date('2026-09-26T12:00:00Z'),
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('reports a missing Finnhub key', () => {
      mockFinnhub.isConfigured = false;
      expect(service.getHeartbeat().finnhubConfigured).toBe(false);
    });
  });

  describe('collectTrackedListings', () => {
    it('returns held listings and the benchmarks, whatever the market hours', async () => {
      jest.useFakeTimers({
        // Saturday — every market closed; the list must not be filtered.
        now: new Date('2026-09-26T12:00:00Z'),
        doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
      });
      try {
        mockPrisma.position.findMany.mockResolvedValue([
          { ticker: 'RY', canonicalSymbol: 'RY.TO', currency: 'CAD' },
          { ticker: 'RY.TO', canonicalSymbol: 'RY.TO', currency: 'CAD' },
        ]);

        const listings = await service.collectTrackedListings();

        const symbols = listings.map((l) => l.canonicalSymbol);
        expect(symbols).toContain('RY.TO');
        expect(symbols).toContain('SPY');
        expect(symbols.filter((s) => s === 'RY.TO')).toHaveLength(1);
        // Read-only: no old-record cleanup, no price writes.
        expect(mockRedis.del).not.toHaveBeenCalled();
        expect(mockRedis.set).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('tick — queue rebuild discovery query', () => {
    it('excludes soft-deleted positions from ticker discovery (convention 13)', async () => {
      mockPrisma.position.findMany.mockResolvedValue([]);
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());

      await service.tick();

      expect(mockPrisma.position.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { assetType: 'STOCK', deletedAt: null },
        }),
      );
    });
  });

  // ─── fetchQuoteOnDemand ──────────────────────────────────────────

  describe('fetchQuoteOnDemand', () => {
    it('fetches a US listing from Finnhub and returns the record', async () => {
      mockFinnhub.getQuote.mockResolvedValue(makeQuote({ price: 185.5 }));

      const result = await service.fetchQuoteOnDemand('AAPL');

      expect(result.status).toBe('OK');
      if (result.status !== 'OK') return;
      expect(result.record).toMatchObject({
        ticker: 'AAPL',
        listing: 'AAPL',
        price: 185.5,
      });
      expect(result.record.updatedAt).not.toBeNull();
      expect(mockRateLimiter.tryConsume).toHaveBeenCalledTimes(1);
      expect(SLOT.release).toHaveBeenCalledTimes(1);
    });

    it('gives the rate-limit slot back when the provider call fails', async () => {
      mockFinnhub.getQuote.mockRejectedValue(new Error('Finnhub HTTP 500'));

      expect((await service.fetchQuoteOnDemand('AAPL')).status).toBe(
        'FETCH_ERROR',
      );
      expect(SLOT.release).toHaveBeenCalledTimes(1);
    });

    it('fetches a non-US listing from Yahoo, without the Finnhub limiter', async () => {
      // The case the endpoint used to fail: Finnhub answers 403 for non-US.
      mockYahoo.getQuote.mockResolvedValue(
        makeQuote({ ticker: '0700.HK', price: 512 }),
      );

      const result = await service.fetchQuoteOnDemand('0700.HK');

      expect(result.status).toBe('OK');
      expect(mockYahoo.getQuote).toHaveBeenCalledWith('0700.HK');
      expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
      expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
    });

    it('routes a class share by its STORED venue (see symbol-venue.ts)', async () => {
      mockPrisma.stockAsset.findUnique.mockResolvedValueOnce({
        exchange: { exchangeCode: 'US' },
      });
      mockFinnhub.getQuote.mockResolvedValue(makeQuote({ ticker: 'MKC.V' }));

      await service.fetchQuoteOnDemand('MKC.V');

      expect(mockFinnhub.getQuote).toHaveBeenCalledWith('MKC.V');
      expect(mockYahoo.getQuote).not.toHaveBeenCalled();
    });

    it('never writes the shared live cache', async () => {
      // Nothing refreshes a listing nobody holds, so a record written there
      // would be served as a live price for up to 7 days.
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());

      await service.fetchQuoteOnDemand('AAPL');

      expect(mockRedis.set).not.toHaveBeenCalled();
      expect(mockRedis.del).not.toHaveBeenCalled();
    });

    it('asks the provider even when the shared cache holds a record', async () => {
      // The caller already found its cached copies too old to serve.
      mockRedis.get.mockResolvedValue(JSON.stringify(makeQuote()));
      mockFinnhub.getQuote.mockResolvedValue(makeQuote({ price: 190 }));

      const result = await service.fetchQuoteOnDemand('AAPL');

      expect(result).toMatchObject({ status: 'OK', record: { price: 190 } });
    });

    it('returns RATE_LIMITED without calling Finnhub', async () => {
      mockRateLimiter.tryConsume.mockReturnValue(null);

      const result = await service.fetchQuoteOnDemand('AAPL');

      expect(result).toEqual({ status: 'RATE_LIMITED' });
      expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
    });

    it('returns NOT_CONFIGURED for a US listing without a Finnhub key', async () => {
      mockFinnhub.isConfigured = false;

      const result = await service.fetchQuoteOnDemand('AAPL');

      expect(result).toEqual({ status: 'NOT_CONFIGURED' });
      expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
    });

    it('returns FETCH_ERROR on a provider error', async () => {
      mockYahoo.getQuote.mockRejectedValue(new Error('socket hang up'));

      const result = await service.fetchQuoteOnDemand('0700.HK');

      expect(result).toEqual({ status: 'FETCH_ERROR' });
    });

    it('returns FETCH_ERROR when the venue lookup itself fails', async () => {
      mockPrisma.stockAsset.findUnique.mockRejectedValueOnce(
        new Error('db down'),
      );

      const result = await service.fetchQuoteOnDemand('0700.HK');

      expect(result).toEqual({ status: 'FETCH_ERROR' });
      expect(mockYahoo.getQuote).not.toHaveBeenCalled();
    });

    it('rethrows InvalidStockSymbolError', async () => {
      mockFinnhub.getQuote.mockRejectedValue(
        new InvalidStockSymbolError('NOPE'),
      );

      await expect(service.fetchQuoteOnDemand('NOPE')).rejects.toBeInstanceOf(
        InvalidStockSymbolError,
      );
    });

    it('gives every concurrent lookup the same "unknown symbol" error, then forgets it', async () => {
      mockFinnhub.getQuote.mockRejectedValueOnce(
        new InvalidStockSymbolError('NOPE'),
      );

      const results = await Promise.allSettled([
        service.fetchQuoteOnDemand('NOPE'),
        service.fetchQuoteOnDemand('NOPE'),
      ]);

      expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
      expect(mockFinnhub.getQuote).toHaveBeenCalledTimes(1);

      // The failed call is not kept: the next lookup asks again.
      mockFinnhub.getQuote.mockResolvedValue(makeQuote({ ticker: 'NOPE' }));
      expect((await service.fetchQuoteOnDemand('NOPE')).status).toBe('OK');
    });

    it('shares one provider call between concurrent lookups of a listing', async () => {
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());

      const [a, b] = await Promise.all([
        service.fetchQuoteOnDemand('AAPL'),
        service.fetchQuoteOnDemand('AAPL'),
      ]);

      expect(a).toBe(b);
      expect(mockFinnhub.getQuote).toHaveBeenCalledTimes(1);
      expect(mockRateLimiter.tryConsume).toHaveBeenCalledTimes(1);

      // Not a cache: the next lookup fetches again.
      await service.fetchQuoteOnDemand('AAPL');
      expect(mockFinnhub.getQuote).toHaveBeenCalledTimes(2);
    });

    it('uses the interactive lane — a user is waiting for this price', async () => {
      mockFinnhub.getQuote.mockResolvedValue(makeQuote());

      await service.fetchQuoteOnDemand('AAPL');

      expect(mockRateLimiter.tryConsume).toHaveBeenCalledWith('interactive');
    });
  });

  // ─── checkListingForNewPosition / cacheQuoteForNewPosition ─────────

  describe('checkListingForNewPosition', () => {
    const freshQuote = (overrides: Record<string, unknown> = {}) =>
      JSON.stringify({
        ticker: 'CRWD',
        listing: 'CRWD',
        assetType: 'STOCK',
        price: 400.5,
        open: null,
        high: null,
        low: null,
        volume: null,
        previousClose: null,
        change: null,
        changePercent: null,
        latestTradingDay: null,
        updatedAt: new Date().toISOString(),
        providerAsOf: null,
        ...overrides,
      });

    // Redis holds only what `keys` says; every other key is a miss.
    const redisWith = (keys: Record<string, string>) =>
      mockRedis.get.mockImplementation((key: string) =>
        Promise.resolve(keys[key] ?? null),
      );

    it('reuses a fresh on-demand quote: no provider call, nothing written yet', async () => {
      redisWith({ 'quote:STOCK:CRWD': freshQuote() });

      const result = await service.checkListingForNewPosition('CRWD', 'CRWD');

      expect(result.outcome).toBe('QUOTE_REUSED');
      expect(result).toMatchObject({
        listing: 'CRWD',
        record: { listing: 'CRWD', price: 400.5 },
      });
      expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
      expect(mockFinnhub.getQuote).not.toHaveBeenCalled();
      // The shared cache is written only after the position is saved.
      expect(mockRedis.set).not.toHaveBeenCalled();
      expect(mockRedis.setMany).not.toHaveBeenCalled();
    });

    it('primes on the interactive lane when the quote is too old', async () => {
      redisWith({
        'quote:STOCK:CRWD': freshQuote({
          updatedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
        }),
      });
      mockFinnhub.getQuote.mockResolvedValue(makeQuote({ ticker: 'CRWD' }));

      const result = await service.checkListingForNewPosition('CRWD', 'CRWD');

      expect(result).toEqual({ outcome: 'CACHED' });
      expect(mockRateLimiter.tryConsume).toHaveBeenCalledWith('interactive');
    });

    it('primes on the interactive lane when there is no quote', async () => {
      mockFinnhub.getQuote.mockResolvedValue(makeQuote({ ticker: 'CRWD' }));

      const result = await service.checkListingForNewPosition('CRWD', 'CRWD');

      expect(result).toEqual({ outcome: 'CACHED' });
      expect(mockRateLimiter.tryConsume).toHaveBeenCalledWith('interactive');
    });

    it('returns RATE_LIMITED when the interactive lane is full too', async () => {
      mockRateLimiter.tryConsume.mockReturnValue(null);

      const result = await service.checkListingForNewPosition('CRWD', 'CRWD');

      expect(result).toEqual({ outcome: 'RATE_LIMITED' });
    });

    it('primes when the quote record cannot be read', async () => {
      redisWith({ 'quote:STOCK:CRWD': '{not json' });
      mockFinnhub.getQuote.mockResolvedValue(makeQuote({ ticker: 'CRWD' }));

      const result = await service.checkListingForNewPosition('CRWD', 'CRWD');

      expect(result).toEqual({ outcome: 'CACHED' });
    });

    it('primes when the quote claims a time far in the future (broken record)', async () => {
      redisWith({
        'quote:STOCK:CRWD': freshQuote({
          updatedAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
      });
      mockFinnhub.getQuote.mockResolvedValue(makeQuote({ ticker: 'CRWD' }));

      const result = await service.checkListingForNewPosition('CRWD', 'CRWD');

      expect(result).toEqual({ outcome: 'CACHED' });
    });

    it('does not reuse a quote for another listing', async () => {
      redisWith({ 'quote:STOCK:CRWD': freshQuote({ listing: 'CRWD.TO' }) });
      mockFinnhub.getQuote.mockResolvedValue(makeQuote({ ticker: 'CRWD' }));

      const result = await service.checkListingForNewPosition('CRWD', 'CRWD');

      expect(result).toEqual({ outcome: 'CACHED' });
    });

    it('keys the quote by the listing, not the typed ticker', async () => {
      redisWith({
        'quote:STOCK:SHOP.TO': freshQuote({
          ticker: 'SHOP.TO',
          listing: 'SHOP.TO',
        }),
      });

      const result = await service.checkListingForNewPosition(
        'SHOP',
        'SHOP.TO',
      );

      expect(result.outcome).toBe('QUOTE_REUSED');
    });

    it('re-primes (repairs) an unreadable shared record instead of reusing the quote', async () => {
      // "Only if absent" could never replace this record, so the prime must.
      redisWith({
        'price:STOCK:CRWD': '{not json',
        'quote:STOCK:CRWD': freshQuote(),
      });
      mockFinnhub.getQuote.mockResolvedValue(makeQuote({ ticker: 'CRWD' }));

      const result = await service.checkListingForNewPosition('CRWD', 'CRWD');

      expect(result).toEqual({ outcome: 'CACHED' });
      expect(mockRedis.set).toHaveBeenCalledTimes(1);
    });

    it('answers ALREADY_CACHED without a provider call when the shared record exists', async () => {
      redisWith({
        'price:STOCK:CRWD': freshQuote(),
        'quote:STOCK:CRWD': freshQuote(),
      });

      const result = await service.checkListingForNewPosition('CRWD', 'CRWD');

      expect(result).toEqual({ outcome: 'ALREADY_CACHED' });
      expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
    });
  });

  describe('cacheQuoteForNewPosition', () => {
    it('writes the shared price key only if absent, with the shared TTL, and clears the failure record', async () => {
      const record = {
        ticker: 'CRWD',
        listing: 'CRWD',
        assetType: 'STOCK' as const,
        price: 400.5,
        open: null,
        high: null,
        low: null,
        volume: null,
        previousClose: null,
        change: null,
        changePercent: null,
        latestTradingDay: null,
        updatedAt: '2026-10-26T14:33:41.000Z',
        providerAsOf: null,
      };

      await service.cacheQuoteForNewPosition('CRWD', record);

      expect(mockRedis.setMany).toHaveBeenCalledWith(
        [
          {
            key: 'price:STOCK:CRWD',
            value: JSON.stringify(record),
            ttlSeconds: STOCK_PRICE_CACHE_TTL_SECONDS,
          },
        ],
        { onlyIfAbsent: true },
      );
      expect(mockRedis.del).toHaveBeenCalledWith([stockPriceHealthKey('CRWD')]);
    });
  });
});
