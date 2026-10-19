import { renderStalePriceAlertEmail } from './stale-price-alert.template';
import type { StalePriceAlertParams } from './stale-price-alert.template';

const base: StalePriceAlertParams = {
  checkedAt: '2026-10-07T16:00:00.000Z',
  staleAfterMinutes: 20,
  rows: [
    {
      listing: 'AAPL',
      exchange: 'US',
      provider: 'FINNHUB',
      status: 'ALERT',
      fetchedAt: '2026-10-07T15:26:00.000Z',
      ageMinutes: 34,
      providerAsOf: null,
      failure: null,
      openPositions: 0,
    },
    {
      listing: 'DEAD.HK',
      exchange: 'HK',
      provider: 'YAHOO',
      status: 'LONG_FAILING',
      fetchedAt: null,
      ageMinutes: null,
      providerAsOf: null,
      failure: {
        firstFailedAt: '2026-10-05T02:00:00.000Z',
        lastFailedAt: '2026-10-07T07:59:00.000Z',
        failCount: 140,
        lastError: 'Yahoo HTTP 404',
      },
      openPositions: null,
    },
  ],
  providers: [
    {
      provider: 'FINNHUB',
      checked: 8,
      stale: 8,
      longFailing: 0,
      providerDown: true,
    },
  ],
  refreshLoop: {
    lastCycleCompletedAt: null,
    tickStartedAt: '2026-10-07T15:10:00.000Z',
    queueLength: 40,
    cycleSize: 45,
    finnhubConfigured: true,
  },
  skippedNoFinnhubKey: 3,
};

describe('renderStalePriceAlertEmail', () => {
  const { subject, text } = renderStalePriceAlertEmail(base);

  it('counts only the NEW listings in the subject', () => {
    expect(subject).toBe(
      '[R Trading Journal] 1 live stock price(s) stopped updating',
    );
  });

  it('shows the provider summary, flagging a provider that is fully stale', () => {
    expect(text).toContain(
      '- FINNHUB: 8 of 8 stale — ALL of them stale: the provider (or our access to it) is likely down',
    );
    expect(text).toContain('3 US listing(s) not checked');
  });

  it('shows the refresh loop state', () => {
    expect(text).toContain(
      'Last full cycle finished: never since the server started',
    );
    expect(text).toContain('Tick running since: 2026-10-07T15:10:00.000Z');
    expect(text).toContain('Waiting in this cycle: 40 of 45');
  });

  it('groups listings by status with their diagnostics', () => {
    expect(text).toContain('NEW — the reason for this email (1)');
    expect(text).toContain('* AAPL — US via FINNHUB');
    expect(text).toContain(
      'last fetched 2026-10-07T15:26:00.000Z (34 min ago)',
    );
    // A real zero, not "unknown".
    expect(text).toContain('open positions: 0');
    expect(text).toContain('no failures — never attempted (or not failing)');
    expect(text).toContain('IGNORED — failing for over 24 hours');
    expect(text).toContain('no price record at all');
    expect(text).toContain('open positions: unknown');
    expect(text).toContain('last error: Yahoo HTTP 404');
    expect(text).not.toContain('STILL STALE');
  });
});
