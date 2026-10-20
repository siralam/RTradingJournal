import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { ProvisionalCloseService } from './provisional-close.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CLOSE_INGESTED_EVENT } from './events';

const mockPrisma = {
  position: { groupBy: jest.fn() },
  $executeRaw: jest.fn(),
  $queryRaw: jest.fn(),
};

const mockRedis = { mget: jest.fn() };
const mockEvents = {
  emit: jest.fn(),
  emitAsync: jest.fn().mockResolvedValue([]),
};

/** A cached live record in the shape `StockRefreshService` writes. */
const cached = (p: {
  ticker: string;
  /** Defaults to `ticker` (the current writer states it); pass `null` for a
   * record written before the ADR-76 amendment. */
  listing?: string | null;
  price?: number | null;
  providerAsOf?: string | null;
}) =>
  JSON.stringify({
    ticker: p.ticker,
    ...(p.listing === null ? {} : { listing: p.listing ?? p.ticker }),
    assetType: 'STOCK',
    price: p.price === undefined ? 148.31 : p.price,
    updatedAt: '2026-09-12T09:00:00.000Z',
    ...(p.providerAsOf === undefined
      ? { providerAsOf: '2026-09-11T20:00:00.000Z' }
      : { providerAsOf: p.providerAsOf }),
  });

/** The SQL + bindings of every insert the sweep attempted. */
const insertCalls = (): string[] =>
  (mockPrisma.$executeRaw.mock.calls as unknown[][]).map((c) =>
    JSON.stringify(c),
  );

describe('ProvisionalCloseService', () => {
  let service: ProvisionalCloseService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.position.groupBy.mockResolvedValue([]);
    mockPrisma.$executeRaw.mockResolvedValue(1);
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockRedis.mget.mockResolvedValue([]);
    mockEvents.emitAsync.mockResolvedValue([]);

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        ProvisionalCloseService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: RedisService, useValue: mockRedis },
        { provide: EventEmitter2, useValue: mockEvents },
      ],
    }).compile();
    service = moduleRef.get(ProvisionalCloseService);
  });

  afterEach(() => jest.useRealTimers());

  /** Only this ticker is held, and Redis answers with `raw`. */
  const only = (
    position: {
      ticker: string;
      canonicalSymbol: string | null;
      currency: string;
    },
    raw: string | null,
  ) => {
    mockPrisma.position.groupBy.mockResolvedValue([position]);
    // Benchmarks are appended after held positions, so their MGET slots follow.
    mockRedis.mget.mockImplementation((keys: string[]) =>
      Promise.resolve(
        keys.map((k) =>
          // The live key is the LISTING, same as the history key (ADR-76
          // amendment).
          k === `price:STOCK:${position.canonicalSymbol ?? position.ticker}`
            ? raw
            : null,
        ),
      ),
    );
  };

  const HK = { ticker: '2828', canonicalSymbol: '2828.HK', currency: 'HKD' };
  /** Saturday — every venue closed, so the gate lets a write through. */
  const NOW = new Date('2026-09-12T10:00:00.000Z');
  /** Monday 05:00 UTC — inside HKEX's session. */
  const HK_OPEN = new Date('2026-09-14T05:00:00.000Z');

  describe('writes', () => {
    it('writes the live close under the session the provider PRINTED it in', async () => {
      // Saturday: HKEX long closed. The quote was printed 2026-09-11 08:08 UTC
      // (the real HK close), so the bar belongs to 09-11 — not to "today".
      only(
        HK,
        cached({
          ticker: '2828.HK',
          price: 85.18,
          providerAsOf: '2026-09-11T08:08:00.000Z',
        }),
      );

      await service.sweep(NOW);

      const sql = insertCalls().join('|');
      expect(sql).toContain('2026-09-11');
      expect(sql).toContain('85.18');
      // Written under the listing key — the same key the price was read from.
      expect(sql).toContain('2828.HK');
    });

    it('emits the ingest event only when a row was actually inserted', async () => {
      only(HK, cached({ ticker: '2828.HK' }));
      mockPrisma.$executeRaw.mockResolvedValue(0); // ON CONFLICT DO NOTHING

      await service.sweep(NOW);

      // The sweep re-attempts the same no-op row every 5 minutes. Emitting
      // regardless would run a per-portfolio NAV eviction ~288×/day/ticker.
      expect(mockEvents.emitAsync).not.toHaveBeenCalled();
    });

    it('marks the emitted event provisional so the off-hours heal ignores it', async () => {
      only(HK, cached({ ticker: '2828.HK' }));

      await service.sweep(NOW);

      expect(mockEvents.emitAsync).toHaveBeenCalledWith(
        CLOSE_INGESTED_EVENT,
        expect.objectContaining({
          ticker: '2828.HK',
          currency: 'HKD',
          provisional: true,
        }),
      );
    });
  });

  describe('refuses to write (a gap, never a guess)', () => {
    it('skips while the venue is still open', async () => {
      only(HK, cached({ ticker: '2828.HK' }));

      await service.sweep(HK_OPEN);

      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('skips a record with no provider vintage', async () => {
      only(HK, cached({ ticker: '2828.HK', providerAsOf: null }));

      await service.sweep(NOW);

      // The fetch time is not a substitute: it cannot tell a frozen quote from
      // a fresh one.
      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('skips a non-positive or absent price', async () => {
      for (const price of [0, -1, null]) {
        jest.clearAllMocks();
        mockPrisma.$executeRaw.mockResolvedValue(1);
        mockPrisma.$queryRaw.mockResolvedValue([]);
        only(HK, cached({ ticker: '2828.HK', price }));
        await service.sweep(NOW);
        expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
      }
    });

    it('skips an unparseable record rather than guessing', async () => {
      only(HK, '{not json');

      await service.sweep(NOW);

      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('never writes for an unmapped venue, because the market gate errs OPEN', async () => {
      // Documented limitation, pinned so the hole is visible in the suite: an
      // unknown exchange suffix + unknown currency reads as permanently open,
      // so such a listing gets a gap, never a wrong close.
      mockPrisma.position.groupBy.mockResolvedValue([
        { ticker: 'WAT', canonicalSymbol: 'WAT.ZZZ', currency: 'ZZZ' },
        { ticker: '2828', canonicalSymbol: '2828.HK', currency: 'HKD' },
      ]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) =>
            k === 'price:STOCK:WAT.ZZZ'
              ? cached({ ticker: 'WAT.ZZZ' })
              : k === 'price:STOCK:2828.HK'
                ? cached({ ticker: '2828.HK' })
                : null,
          ),
        ),
      );

      await service.sweep(NOW);

      const sql = insertCalls().join('|');
      expect(sql).not.toContain('WAT');
      // Positive control: the write path WAS reachable in this fixture, so the
      // absence above is the gate doing its job rather than the sweep bailing.
      expect(sql).toContain('2828.HK');
    });

    it('writes each listing of a shared typed ticker from its OWN price', async () => {
      // Before the ADR-76 amendment `MKC` → MKC and `MKC` → MKC.V shared ONE
      // live key, so the sweep had to drop both. The live cache is now keyed
      // per listing, so each listing has its own price and its own row.
      mockPrisma.position.groupBy.mockResolvedValue([
        { ticker: 'MKC', canonicalSymbol: 'MKC', currency: 'USD' },
        { ticker: 'MKC', canonicalSymbol: 'MKC.V', currency: 'CAD' },
      ]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) =>
            k === 'price:STOCK:MKC'
              ? cached({ ticker: 'MKC', price: 80.25 })
              : k === 'price:STOCK:MKC.V'
                ? cached({ ticker: 'MKC.V', price: 0.42 })
                : null,
          ),
        ),
      );

      await service.sweep(NOW);

      const calls = insertCalls();
      const us = calls.filter((c) => c.includes('"MKC"'));
      const venture = calls.filter((c) => c.includes('"MKC.V"'));
      expect(us).toHaveLength(1);
      expect(us[0]).toContain('80.25');
      expect(venture).toHaveLength(1);
      expect(venture[0]).toContain('0.42');
    });

    it('writes ONE row when a typed ticker and its listing name the same listing', async () => {
      // `2828` → 2828.HK and `2828.HK` → 2828.HK read the same live key and
      // write the same row — one instrument, one price, one insert.
      mockPrisma.position.groupBy.mockResolvedValue([
        { ticker: '2828', canonicalSymbol: '2828.HK', currency: 'HKD' },
        { ticker: '2828.HK', canonicalSymbol: '2828.HK', currency: 'HKD' },
      ]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) =>
            k === 'price:STOCK:2828.HK'
              ? cached({ ticker: '2828.HK', price: 85.18 })
              : null,
          ),
        ),
      );

      await service.sweep(NOW);

      const calls = insertCalls().filter((c) => c.includes('2828.HK'));
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain('85.18');
    });
  });

  describe('one listing, several holders', () => {
    it('uses the canonical symbol of ANY holder for the refresh-parity gate, even after a legacy row', async () => {
      // A legacy row (no canonical symbol) comes first. Its gate would resolve
      // the session from the CURRENCY (USD → US, still open at 19:30 UTC), but
      // the refresh loop, which prefers the canonical row, gates on the London
      // venue and has stopped. The sweep must agree with the refresh.
      mockPrisma.position.groupBy.mockResolvedValue([
        { ticker: 'VOD.L', canonicalSymbol: null, currency: 'USD' },
        { ticker: 'VOD', canonicalSymbol: 'VOD.L', currency: 'USD' },
      ]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) =>
            k === 'price:STOCK:VOD.L'
              ? cached({
                  ticker: 'VOD.L',
                  price: 72.5,
                  providerAsOf: '2026-09-23T15:30:00.000Z',
                })
              : null,
          ),
        ),
      );

      // Wednesday 19:30 UTC: London long closed, New York still trading.
      await service.sweep(new Date('2026-09-23T19:30:00.000Z'));

      const vod = insertCalls().filter((c) => c.includes('VOD.L'));
      expect(vod).toHaveLength(1);
      expect(vod[0]).toContain('72.5');
    });
  });

  describe('wrap-around venues', () => {
    it('files a Tokyo close under its own session day, not the next', async () => {
      // Tokyo's window wraps (openMin 23:00 > closeMin 07:00), which is where
      // `liveTradingDayUtc`'s next-day shift lives. A real Tokyo close prints
      // ~06:30 UTC — below openMin — so it must NOT be shifted forward.
      only(
        { ticker: '1329.T', canonicalSymbol: '1329.T', currency: 'JPY' },
        cached({
          ticker: '1329.T',
          price: 6636,
          providerAsOf: '2026-09-11T06:30:00.000Z',
        }),
      );

      await service.sweep(NOW);

      const sql = insertCalls().join('|');
      expect(sql).toContain('2026-09-11');
      expect(sql).not.toContain('2026-09-12');
    });

    it('writes the row flagged provisional', async () => {
      // Asserted here because the unit suite otherwise never sees the flag —
      // flipping the literal to `false` would only fail in the integration job.
      only(HK, cached({ ticker: '2828.HK' }));

      await service.sweep(NOW);

      expect(insertCalls().join('|')).toContain('true');
    });
  });

  describe('one bad record cannot block the rest of the sweep', () => {
    it('skips an unparseable providerAsOf and still writes the others', async () => {
      // The universe order is stable and a bad record survives its 7-day TTL,
      // so a throw escaping the loop would block the same suffix of the
      // universe on every sweep for a week.
      mockPrisma.position.groupBy.mockResolvedValue([
        { ticker: 'BAD', canonicalSymbol: 'BAD', currency: 'USD' },
        { ticker: '2828', canonicalSymbol: '2828.HK', currency: 'HKD' },
      ]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) =>
            k === 'price:STOCK:BAD'
              ? cached({ ticker: 'BAD', providerAsOf: 'not-a-date' })
              : k === 'price:STOCK:2828.HK'
                ? cached({ ticker: '2828.HK' })
                : null,
          ),
        ),
      );
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);

      await service.sweep(NOW);

      const sql = insertCalls().join('|');
      expect(sql).not.toContain('BAD');
      expect(sql).toContain('2828.HK');
      // Distinguishes the two mechanisms: the explicit NaN check returns null
      // cleanly, so the catch-all — which exists only as the net beneath it —
      // must not have fired. Without the check, the throw would reach it.
      expect(warn).not.toHaveBeenCalledWith(
        expect.stringContaining('unusable live record'),
      );
    });
  });

  describe('the session gate', () => {
    it('refuses to let a user-supplied currency decide when a venue closed', async () => {
      // `.ZZZ` is not a mapped exchange code, so `resolveWindow` would fall
      // back to the quote currency — putting `Position.currency` in charge of
      // when we believe the market closed. Record a name in a currency whose
      // window closes early and the gate opens mid-session, writing an intraday
      // price as that day's close. The vintage rule cannot catch it: such a
      // price genuinely belongs to the day being written.
      only(
        { ticker: 'WAT', canonicalSymbol: 'WAT.ZZZ', currency: 'EUR' },
        cached({ ticker: 'WAT' }),
      );

      await service.sweep(NOW);

      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('refuses while the refresh loop would still be rewriting the price', async () => {
      // The writer resolves its window from the symbol suffix; the refresh
      // resolves from canonicalSymbol with currency as fallback. For a legacy
      // row with no canonical symbol those differ — here the ticker suffix says
      // HKEX (closed on a Saturday) while the refresh, seeing only USD, thinks
      // US hours. A price the refresh may still be rewriting is not a close.
      only(
        { ticker: '2828.HK', canonicalSymbol: null, currency: 'USD' },
        cached({ ticker: '2828.HK' }),
      );

      // Friday 20:30 UTC: HKEX long closed, but US is inside its window.
      await service.sweep(new Date('2026-09-11T20:30:00.000Z'));

      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });
  });

  describe('the latch has a deadline', () => {
    it('overrides a sweep that has been in flight too long, and says so', async () => {
      // `finally` protects against a throw, not a promise that never settles.
      // Without a deadline the feature dies silently until a restart.
      let release!: () => void;
      // ONLY the first call hangs; later sweeps must be able to complete, or
      // the test would hang on its own assertions rather than on the latch.
      mockPrisma.position.groupBy
        .mockImplementationOnce(
          () => new Promise((r) => (release = () => r([]))),
        )
        .mockResolvedValue([]);
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);

      const hung = service.sweep(NOW); // never settles yet

      // Two ticks later: merely slow, must not be overridden.
      await service.sweep(new Date(NOW.getTime() + 30 * 60 * 1000));
      expect(mockPrisma.position.groupBy).toHaveBeenCalledTimes(1);

      // Past three missed ticks: stuck, not slow.
      await service.sweep(new Date(NOW.getTime() + 46 * 60 * 1000));
      expect(mockPrisma.position.groupBy).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('overriding the latch'),
      );

      release();
      await hung;
    });
  });

  describe('a foreign listing cannot reach a benchmark row', () => {
    it('writes SPY from SPY’s own price when someone holds `SPY` → SPY.MX', async () => {
      // Before the ADR-76 amendment this holder claimed the live key
      // `price:STOCK:SPY` and filled it with the MEXICAN price, so the sweep
      // had to drop SPY entirely. Keyed per listing, SPY.MX has its own key
      // and SPY's row is written from SPY's price only.
      mockPrisma.position.groupBy.mockResolvedValue([
        { ticker: 'SPY', canonicalSymbol: 'SPY.MX', currency: 'MXN' },
      ]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) =>
            k === 'price:STOCK:SPY'
              ? cached({ ticker: 'SPY', price: 512.5 })
              : k === 'price:STOCK:SPY.MX'
                ? cached({ ticker: 'SPY.MX', price: 9400 })
                : null,
          ),
        ),
      );

      await service.sweep(NOW);

      const spy = insertCalls().filter((c) => c.includes('"SPY"'));
      expect(spy).toHaveLength(1);
      expect(spy[0]).toContain('512.5');
      expect(spy[0]).not.toContain('9400');
    });

    it('refuses a record from before the listing key: under `SPY` it may be SPY.MX’s price', async () => {
      // Right after the deploy, `price:STOCK:SPY` can still hold the record
      // the OLD refresh wrote for the `SPY` → SPY.MX holder. It parses fine,
      // and nothing but the missing `listing` says it is not SPY's price.
      mockPrisma.position.groupBy.mockResolvedValue([
        { ticker: 'SPY', canonicalSymbol: 'SPY.MX', currency: 'MXN' },
      ]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) =>
            k === 'price:STOCK:SPY'
              ? cached({ ticker: 'SPY', listing: null, price: 9400 })
              : null,
          ),
        ),
      );

      await service.sweep(NOW);

      expect(insertCalls().filter((c) => c.includes('"SPY"'))).toHaveLength(0);
    });

    it('refuses a record that names a different listing than its key', async () => {
      only(
        { ticker: 'SPY', canonicalSymbol: 'SPY', currency: 'USD' },
        cached({ ticker: 'SPY', listing: 'SPY.MX' }),
      );

      await service.sweep(NOW);

      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('still writes benchmarks nobody holds', async () => {
      // Positive control — the ordinary case with no holder at all.
      mockPrisma.position.groupBy.mockResolvedValue([]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) =>
            k === 'price:STOCK:SPY' ? cached({ ticker: 'SPY' }) : null,
          ),
        ),
      );

      await service.sweep(NOW);

      expect(insertCalls().join('|')).toContain('SPY');
    });
  });

  describe('vintage freshness', () => {
    it('refuses a months-old vintage rather than anchoring an eviction there', async () => {
      // `parseQuoteVintage` admits up to ten years on purpose — its question is
      // "is this a timestamp at all" — and leaves freshness to this consumer.
      // A halted listing's ancient print would file an isolated bar AND drag
      // every holder's computedThrough back to that date.
      only(
        HK,
        cached({ ticker: '2828.HK', providerAsOf: '2026-03-01T08:08:00.000Z' }),
      );

      await service.sweep(NOW);

      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('accepts a long-weekend-old vintage', async () => {
      // Friday's close read on the following Tuesday after a Monday holiday.
      only(
        HK,
        cached({ ticker: '2828.HK', providerAsOf: '2026-09-08T08:08:00.000Z' }),
      );

      await service.sweep(NOW);

      expect(insertCalls().join('|')).toContain('2026-09-08');
    });
  });

  describe('a failing listener cannot abort the sweep', () => {
    it('logs and keeps going when the ingest event rejects', async () => {
      // `emitAsync` is Promise.all over handlers, so it rejects if one does.
      // The row is already committed at that point; aborting the remaining
      // candidates would punish inserts that have nothing to do with it.
      mockPrisma.position.groupBy.mockResolvedValue([
        { ticker: '2828', canonicalSymbol: '2828.HK', currency: 'HKD' },
        { ticker: '1329.T', canonicalSymbol: '1329.T', currency: 'JPY' },
      ]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) =>
            k === 'price:STOCK:2828.HK'
              ? cached({ ticker: '2828.HK' })
              : k === 'price:STOCK:1329.T'
                ? cached({ ticker: '1329.T' })
                : null,
          ),
        ),
      );
      mockEvents.emitAsync.mockRejectedValue(new Error('listener exploded'));
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await service.sweep(NOW);

      // Both rows attempted, despite the first listener failing.
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(2);
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('may be stale'),
      );
    });
  });

  describe('currency provenance', () => {
    it('labels the row with the currency the PROVIDER established, not the position’s', async () => {
      // The live price is quoted in the INSTRUMENT's currency. A position may
      // carry a different one (a cross-listing, or simply user error), and a
      // mislabelled row converts wrongly in every NAV sweep that reads it.
      only(
        { ticker: '2828', canonicalSymbol: '2828.HK', currency: 'USD' },
        cached({ ticker: '2828.HK' }),
      );
      mockPrisma.$queryRaw.mockImplementation((q: unknown) => {
        const sql = JSON.stringify(q);
        return Promise.resolve(
          sql.includes('DISTINCT ON')
            ? [{ ticker: '2828.HK', currency: 'HKD' }]
            : [],
        );
      });

      await service.sweep(NOW);

      const sql = insertCalls().join('|');
      expect(sql).toContain('HKD');
      expect(sql).not.toContain('USD');
    });

    it('falls back to the position currency when the key has no bars yet', async () => {
      only(HK, cached({ ticker: '2828.HK' }));
      mockPrisma.$queryRaw.mockResolvedValue([]);

      await service.sweep(NOW);

      expect(insertCalls().join('|')).toContain('HKD');
    });
  });

  describe('an ordinary tick stays off the database', () => {
    it('reuses the instrument list for 30 minutes instead of reading every position each tick', async () => {
      only(HK, cached({ ticker: '2828.HK' }));

      await service.sweep(NOW);
      await service.sweep(new Date(NOW.getTime() + 15 * 60 * 1000));
      expect(mockPrisma.position.groupBy).toHaveBeenCalledTimes(1);

      await service.sweep(new Date(NOW.getTime() + 30 * 60 * 1000));
      expect(mockPrisma.position.groupBy).toHaveBeenCalledTimes(2);
    });

    it('does not re-send an insert for a row it already wrote', async () => {
      only(HK, cached({ ticker: '2828.HK' }));

      await service.sweep(NOW);
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);

      // Same price, same print time: the row exists, so nothing to send.
      await service.sweep(new Date(NOW.getTime() + 15 * 60 * 1000));
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('also remembers a row the database said was already there', async () => {
      // After a restart the memory is empty and the first insert is a no-op.
      only(HK, cached({ ticker: '2828.HK' }));
      mockPrisma.$executeRaw.mockResolvedValue(0);

      await service.sweep(NOW);
      await service.sweep(new Date(NOW.getTime() + 15 * 60 * 1000));

      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('still writes the next session once the provider prints a new day', async () => {
      only(
        HK,
        cached({ ticker: '2828.HK', providerAsOf: '2026-09-11T08:08:00.000Z' }),
      );
      await service.sweep(NOW);

      // Monday's close arrives. Tuesday 00:00 UTC — HKEX long closed.
      only(
        HK,
        cached({ ticker: '2828.HK', providerAsOf: '2026-09-14T08:08:00.000Z' }),
      );
      await service.sweep(new Date('2026-09-15T00:00:00.000Z'));

      const sql = insertCalls();
      expect(sql).toHaveLength(2);
      expect(sql[1]).toContain('2026-09-14');
    });
  });

  describe('the cached list never decides a write on its own', () => {
    it('re-checks the currency-dispute guard before writing, even inside the cache window', async () => {
      // Tick 1: one holder of 2828.HK, no live price yet — nothing to write,
      // but the list is now cached.
      mockPrisma.position.groupBy.mockResolvedValue([
        { ticker: '2828', canonicalSymbol: '2828.HK', currency: 'HKD' },
      ]);
      mockRedis.mget.mockResolvedValue([]);
      mockPrisma.$queryRaw.mockResolvedValue([]); // no bars yet
      await service.sweep(NOW);

      // 15 minutes later — inside the 30-minute cache window — a second
      // holder records the same listing in USD, and the price arrives. The
      // STALE list sees no dispute and would label the first bar with a
      // currency the holders disagree on.
      mockPrisma.position.groupBy.mockResolvedValue([
        { ticker: '2828', canonicalSymbol: '2828.HK', currency: 'HKD' },
        { ticker: '2828', canonicalSymbol: '2828.HK', currency: 'USD' },
      ]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) =>
            k === 'price:STOCK:2828.HK' ? cached({ ticker: '2828.HK' }) : null,
          ),
        ),
      );
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      await service.sweep(new Date(NOW.getTime() + 15 * 60 * 1000));

      expect(mockPrisma.position.groupBy).toHaveBeenCalledTimes(2);
      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });
  });

  describe('memory of what was already decided', () => {
    /** Two holders of one listing who disagree on currency, no bars yet. */
    const disputed = () => {
      mockPrisma.position.groupBy.mockResolvedValue([
        { ticker: '2828', canonicalSymbol: '2828.HK', currency: 'HKD' },
        { ticker: '2828', canonicalSymbol: '2828.HK', currency: 'USD' },
      ]);
      mockRedis.mget.mockImplementation((keys: string[]) =>
        Promise.resolve(
          keys.map((k) =>
            k === 'price:STOCK:2828.HK' ? cached({ ticker: '2828.HK' }) : null,
          ),
        ),
      );
      mockPrisma.$queryRaw.mockResolvedValue([]); // no stored currency
    };

    it('does not re-read positions every tick for a key refused over a currency dispute', async () => {
      disputed();

      await service.sweep(NOW);
      await service.sweep(new Date(NOW.getTime() + 15 * 60 * 1000));

      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
      expect(mockPrisma.position.groupBy).toHaveBeenCalledTimes(1);
    });

    it('does not treat a refused key as written: it writes once the dispute ends', async () => {
      disputed();
      await service.sweep(NOW);
      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();

      // One holder corrects the currency; the next list read sees agreement.
      mockPrisma.position.groupBy.mockResolvedValue([
        { ticker: '2828', canonicalSymbol: '2828.HK', currency: 'HKD' },
      ]);
      await service.sweep(new Date(NOW.getTime() + 30 * 60 * 1000));

      expect(insertCalls().join('|')).toContain('2828.HK');
    });

    it('forgets a symbol nobody holds any more when the list is read again', async () => {
      only(HK, cached({ ticker: '2828.HK' }));
      await service.sweep(NOW);
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);

      // The position is deleted: the next list read drops 2828.HK...
      mockPrisma.position.groupBy.mockResolvedValue([]);
      await service.sweep(new Date(NOW.getTime() + 30 * 60 * 1000));
      // ...and when someone holds it again, its row is checked afresh rather
      // than skipped from a stale memory (the insert is a no-op if it exists).
      only(HK, cached({ ticker: '2828.HK' }));
      await service.sweep(new Date(NOW.getTime() + 60 * 60 * 1000));

      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(2);
    });
  });

  describe('re-entrancy latch', () => {
    it('clears isProcessing even when the sweep throws', async () => {
      // The latch has no timeout: left set, every future sweep short-circuits
      // and the feature is dead until the process restarts.
      mockPrisma.position.groupBy.mockRejectedValue(new Error('db down'));
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await service.sweep(NOW);

      // Second sweep must still run: it reaches the query again.
      mockPrisma.position.groupBy.mockResolvedValue([]);
      await service.sweep(NOW);

      expect(mockPrisma.position.groupBy).toHaveBeenCalledTimes(2);
    });
  });

  describe('staleness alarm', () => {
    it('warns, with the tickers named, when a provisional row is never reconciled', async () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      mockPrisma.$queryRaw.mockImplementation((q: unknown) =>
        Promise.resolve(
          JSON.stringify(q).includes('COUNT')
            ? [{ count: 1n }]
            : [
                {
                  ticker: '2800.HK',
                  date: new Date('2026-09-04T00:00:00.000Z'),
                },
              ],
        ),
      );

      await service.sweep(NOW);

      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('2800.HK@2026-09-04'),
      );
      // The exact total is reported, so a permanent backlog collapses into a
      // number instead of crowding out newly-broken days.
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('most recent'));
    });

    it('does not repeat the same alarm on every sweep', async () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      mockPrisma.$queryRaw.mockImplementation((q: unknown) =>
        Promise.resolve(
          JSON.stringify(q).includes('COUNT')
            ? [{ count: 1n }]
            : [
                {
                  ticker: '2800.HK',
                  date: new Date('2026-09-04T00:00:00.000Z'),
                },
              ],
        ),
      );

      await service.sweep(NOW);
      await service.sweep(new Date(NOW.getTime() + 15 * 60 * 1000));
      await service.sweep(new Date(NOW.getTime() + 30 * 60 * 1000));

      // The headline case is permanent by definition; at the sweep's cadence
      // that would be 96 identical lines a day.
      expect(warn).toHaveBeenCalledTimes(1);

      // …but it does come back, so a real condition stays visible.
      await service.sweep(new Date(NOW.getTime() + 61 * 60 * 1000));
      expect(warn).toHaveBeenCalledTimes(2);
    });

    it('calls a row a problem only after it has waited 7 days', async () => {
      await service.sweep(NOW);

      // NOW is 2026-09-12, so only rows dated before 2026-09-05 qualify. The
      // bound is the one rule the admin "Data health" list also uses.
      const staleQueries = (mockPrisma.$queryRaw.mock.calls as unknown[][])
        .map((c) => JSON.stringify(c))
        .filter((q) => q.includes('isProvisional'));
      expect(staleQueries.length).toBeGreaterThan(0);
      for (const q of staleQueries) expect(q).toContain('2026-09-05');
    });

    it('stays silent when nothing is stale', async () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      mockPrisma.$queryRaw.mockResolvedValue([]);

      await service.sweep(NOW);

      expect(warn).not.toHaveBeenCalled();
    });
  });
});
