import {
  evaluateStalePrices,
  nextAlertState,
  parseStaleAlertState,
  staleAlertStateKey,
  type StaleAlertState,
  type StalePriceCheckInput,
} from './stale-price-alarm';
import type { StockPriceRecord } from './stock-price-cache';
import type { StockPriceHealthRecord } from './stock-price-health';

const NOW = new Date('2026-10-07T16:00:00Z');
const minutesAgo = (m: number) =>
  new Date(NOW.getTime() - m * 60_000).toISOString();
const hoursAgo = (h: number) => minutesAgo(h * 60);

function price(updatedAt: string | null): StockPriceRecord {
  return {
    ticker: 'X',
    listing: 'X',
    assetType: 'STOCK',
    price: 10,
    open: null,
    high: null,
    low: null,
    volume: null,
    previousClose: null,
    change: null,
    changePercent: null,
    latestTradingDay: null,
    updatedAt,
    providerAsOf: null,
  };
}

function health(firstFailedAt: string): StockPriceHealthRecord {
  return {
    firstFailedAt,
    lastFailedAt: minutesAgo(1),
    failCount: 3,
    lastError: 'Yahoo HTTP 404',
    provider: 'YAHOO',
  };
}

function alerted(
  alertedAt: string,
  runStartedAt: string | null = null,
): StaleAlertState {
  return { alertedAt, runStartedAt };
}

function input(
  listing: string,
  overrides: Partial<StalePriceCheckInput> = {},
): StalePriceCheckInput {
  return {
    listing,
    exchange: 'HK',
    provider: 'YAHOO',
    price: price(minutesAgo(2)),
    health: null,
    alertState: null,
    ...overrides,
  };
}

describe('evaluateStalePrices', () => {
  it('sends nothing when every price is fresh', () => {
    const report = evaluateStalePrices([input('A'), input('B')], NOW);
    expect(report.stale).toEqual([]);
    expect(report.shouldSend).toBe(false);
  });

  it('treats exactly 20 minutes as fresh and just over as stale', () => {
    const report = evaluateStalePrices(
      [
        input('EDGE', { price: price(minutesAgo(20)) }),
        input('OLD', { price: price(minutesAgo(21)) }),
      ],
      NOW,
    );
    expect(report.stale.map((s) => s.listing)).toEqual(['OLD']);
    expect(report.stale[0].ageMs).toBe(21 * 60_000);
    expect(report.shouldSend).toBe(true);
  });

  it('treats a missing price or a missing fetch time as stale, with an unknown age', () => {
    const report = evaluateStalePrices(
      [
        input('NOREC', { price: null }),
        input('NOTIME', { price: price(null) }),
      ],
      NOW,
    );
    expect(report.stale.map((s) => [s.listing, s.ageMs])).toEqual([
      ['NOREC', null],
      ['NOTIME', null],
    ]);
  });

  it('lists a listing in cooldown but does not send for it alone', () => {
    const report = evaluateStalePrices(
      [
        input('A', {
          price: price(hoursAgo(1)),
          alertState: alerted(hoursAgo(2)),
        }),
        input('B'),
      ],
      NOW,
    );
    expect(report.stale.map((s) => s.status)).toEqual(['COOLDOWN']);
    expect(report.shouldSend).toBe(false);
  });

  it('sends when a new stale listing appears next to one in cooldown, and lists both', () => {
    const report = evaluateStalePrices(
      [
        input('OLDNEWS', {
          price: price(hoursAgo(1)),
          alertState: alerted(hoursAgo(2)),
        }),
        input('NEW', { price: price(hoursAgo(1)) }),
      ],
      NOW,
    );
    expect(report.stale.map((s) => [s.listing, s.status])).toEqual([
      ['NEW', 'ALERT'],
      ['OLDNEWS', 'COOLDOWN'],
    ]);
    expect(report.shouldSend).toBe(true);
  });

  describe('long-failing listings', () => {
    it('skips a run older than 24h that was already reported', () => {
      const report = evaluateStalePrices(
        [
          input('DEAD', {
            price: price(hoursAgo(30)),
            health: health(hoursAgo(30)),
            alertState: alerted(hoursAgo(29), hoursAgo(30)),
          }),
          input('OK'),
        ],
        NOW,
      );
      expect(report.stale.map((s) => s.status)).toEqual(['LONG_FAILING']);
      expect(report.providers[0].longFailing).toBe(1);
      expect(report.shouldSend).toBe(false);
    });

    it('still reports a run older than 24h that was never reported (the weekend case)', () => {
      // Failing since Friday's close, never emailed; Monday it is ~62h old.
      const report = evaluateStalePrices(
        [
          input('WKND', {
            price: price(hoursAgo(62)),
            health: health(hoursAgo(62)),
          }),
          input('OK'),
        ],
        NOW,
      );
      expect(report.stale.map((s) => s.status)).toEqual(['ALERT']);
      expect(report.shouldSend).toBe(true);
    });

    it('does not skip a reported run younger than 24h (cooldown rules it instead)', () => {
      const report = evaluateStalePrices(
        [
          input('YOUNG', {
            price: price(hoursAgo(5)),
            health: health(hoursAgo(5)),
            alertState: alerted(hoursAgo(4), hoursAgo(5)),
          }),
          input('OK'),
        ],
        NOW,
      );
      expect(report.stale.map((s) => s.status)).toEqual(['COOLDOWN']);
    });

    it('stops skipping when the whole provider is down', () => {
      const dead = {
        price: price(hoursAgo(30)),
        health: health(hoursAgo(30)),
        alertState: alerted(hoursAgo(29), hoursAgo(30)),
      };
      const report = evaluateStalePrices(
        [input('D1', dead), input('D2', dead)],
        NOW,
      );
      expect(report.providers).toEqual([
        {
          provider: 'YAHOO',
          checked: 2,
          stale: 2,
          longFailing: 0,
          providerDown: true,
        },
      ]);
      expect(report.stale.map((s) => s.status)).toEqual(['ALERT', 'ALERT']);
      expect(report.shouldSend).toBe(true);
    });

    it('does not call a provider down from a single listing', () => {
      const report = evaluateStalePrices(
        [
          input('ONLY', {
            price: price(hoursAgo(30)),
            health: health(hoursAgo(30)),
            alertState: alerted(hoursAgo(29), hoursAgo(30)),
          }),
        ],
        NOW,
      );
      expect(report.providers[0].providerDown).toBe(false);
      expect(report.stale[0].status).toBe('LONG_FAILING');
    });
  });

  it('reports a NEW run of a listing whose earlier run was reported', () => {
    // The earlier run ended with a success (record deleted); this run started
    // 26h ago, so its start differs from the reported one.
    const report = evaluateStalePrices(
      [
        input('AGAIN', {
          price: price(hoursAgo(26)),
          health: health(hoursAgo(26)),
          alertState: alerted(hoursAgo(50), hoursAgo(60)),
        }),
        input('OK'),
      ],
      NOW,
    );
    expect(report.stale.map((s) => s.status)).toEqual(['ALERT']);
  });

  it('ends the cooldown after 24 hours', () => {
    const report = evaluateStalePrices(
      [
        input('A', {
          price: price(hoursAgo(25)),
          alertState: alerted(hoursAgo(25)),
        }),
      ],
      NOW,
    );
    expect(report.stale.map((s) => s.status)).toEqual(['ALERT']);
  });

  it('summarises each provider separately', () => {
    const report = evaluateStalePrices(
      [
        input('AAPL', { provider: 'FINNHUB', exchange: 'US' }),
        input('MSFT', {
          provider: 'FINNHUB',
          exchange: 'US',
          price: price(hoursAgo(1)),
        }),
        input('0700.HK'),
      ],
      NOW,
    );
    expect(report.providers).toEqual([
      {
        provider: 'FINNHUB',
        checked: 2,
        stale: 1,
        longFailing: 0,
        providerDown: false,
      },
      {
        provider: 'YAHOO',
        checked: 1,
        stale: 0,
        longFailing: 0,
        providerDown: false,
      },
    ]);
  });

  describe('alert state', () => {
    it('keys the state by listing', () => {
      expect(staleAlertStateKey('AAPL')).toBe('price_stale_alert:STOCK:AAPL');
    });

    it('remembers the reported run start, or null when the listing was not failing', () => {
      const [failing] = evaluateStalePrices(
        [
          input('F', {
            price: price(hoursAgo(1)),
            health: health(hoursAgo(1)),
          }),
        ],
        NOW,
      ).stale;
      expect(nextAlertState(failing, NOW)).toEqual({
        alertedAt: NOW.toISOString(),
        runStartedAt: hoursAgo(1),
      });
      const [quiet] = evaluateStalePrices(
        [input('Q', { price: price(hoursAgo(1)) })],
        NOW,
      ).stale;
      expect(nextAlertState(quiet, NOW).runStartedAt).toBeNull();
    });

    it('parses a valid state and rejects a malformed one', () => {
      const valid = alerted(hoursAgo(1), hoursAgo(2));
      expect(parseStaleAlertState(JSON.stringify(valid))).toEqual(valid);
      expect(parseStaleAlertState(null)).toBeNull();
      expect(parseStaleAlertState('{')).toBeNull();
      expect(
        parseStaleAlertState(
          JSON.stringify({ alertedAt: 'x', runStartedAt: null }),
        ),
      ).toBeNull();
    });
  });
});
