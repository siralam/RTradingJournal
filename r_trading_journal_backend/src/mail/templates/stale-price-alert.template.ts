import type { RenderedEmail } from './password-reset.template';

/**
 * Operator email: live stock prices stopped updating (ADR-82). Sent only to
 * the owner(s) in `ADMIN_EMAILS`, so it is English-only plain text, written
 * to help find the cause: it says which listings, which provider, since when,
 * and what the refresh loop itself was doing.
 *
 * Holds listing symbols and position COUNTS only — never a user id, email or
 * amount.
 */
export interface StalePriceAlertRow {
  listing: string;
  exchange: string;
  provider: string;
  /** See `StaleListingStatus` in `market-data/stale-price-alarm.ts`. */
  status: 'ALERT' | 'COOLDOWN' | 'LONG_FAILING';
  /** When we last fetched it (ISO); `null` = no price record at all. */
  fetchedAt: string | null;
  /** Minutes since `fetchedAt`; `null` when unknown. */
  ageMinutes: number | null;
  /** When the provider printed the price (ISO); `null` when unknown. */
  providerAsOf: string | null;
  /** The current run of fetch failures; `null` = the loop did not fail on it
   * (it was never attempted, or its attempts did not fail). */
  failure: {
    firstFailedAt: string;
    lastFailedAt: string;
    failCount: number;
    lastError: string;
  } | null;
  /** Open positions holding this listing; `null` = could not be counted. */
  openPositions: number | null;
}

export interface StalePriceAlertProviderSummary {
  provider: string;
  checked: number;
  stale: number;
  longFailing: number;
  providerDown: boolean;
}

export interface StalePriceAlertParams {
  checkedAt: string;
  staleAfterMinutes: number;
  rows: StalePriceAlertRow[];
  providers: StalePriceAlertProviderSummary[];
  refreshLoop: {
    lastCycleCompletedAt: string | null;
    tickStartedAt: string | null;
    queueLength: number;
    cycleSize: number;
    finnhubConfigured: boolean;
  };
  /** US listings left out because Finnhub has no API key (never attempted). */
  skippedNoFinnhubKey: number;
}

const STATUS_HEADINGS: Record<StalePriceAlertRow['status'], string> = {
  ALERT: 'NEW — the reason for this email',
  COOLDOWN: 'STILL STALE — already reported in the last 24 hours',
  LONG_FAILING:
    'IGNORED — failing for over 24 hours and already reported (probably delisted or renamed)',
};

export function renderStalePriceAlertEmail(
  params: StalePriceAlertParams,
): RenderedEmail {
  const newCount = params.rows.filter((r) => r.status === 'ALERT').length;
  const subject = `[R Trading Journal] ${newCount} live stock price(s) stopped updating`;

  const lines: string[] = [
    `Checked at ${params.checkedAt}.`,
    `These listings' markets are open, but their live price was not fetched in the last ${params.staleAfterMinutes} minutes.`,
    '',
    'BY PROVIDER',
    ...params.providers.map(
      (p) =>
        `- ${p.provider}: ${p.stale} of ${p.checked} stale` +
        (p.longFailing > 0
          ? `, ${p.longFailing} ignored as long-failing`
          : '') +
        (p.providerDown
          ? ' — ALL of them stale: the provider (or our access to it) is likely down'
          : ''),
    ),
  ];
  if (params.skippedNoFinnhubKey > 0) {
    lines.push(
      `- ${params.skippedNoFinnhubKey} US listing(s) not checked: FINNHUB_API_KEY is not set, so they are never fetched.`,
    );
  }

  const loop = params.refreshLoop;
  lines.push(
    '',
    'REFRESH LOOP',
    `- Last full cycle finished: ${loop.lastCycleCompletedAt ?? 'never since the server started'}`,
    `- Tick running since: ${loop.tickStartedAt ?? 'no tick running'}`,
    `- Waiting in this cycle: ${loop.queueLength} of ${loop.cycleSize}`,
    `- Finnhub API key set: ${loop.finnhubConfigured ? 'yes' : 'no'}`,
    'Hint: many listings with "never attempted" and a long queue point to the Finnhub rate limit or a stuck loop, not to the listings.',
  );

  for (const status of ['ALERT', 'COOLDOWN', 'LONG_FAILING'] as const) {
    const rows = params.rows.filter((r) => r.status === status);
    if (rows.length === 0) continue;
    lines.push('', `${STATUS_HEADINGS[status]} (${rows.length})`);
    for (const row of rows) lines.push(...renderRow(row));
  }

  lines.push(
    '',
    'What this means and what to check: DEPLOY.md, "Stale live prices — what the alarm email means" (ADR-82).',
  );
  return { subject, text: lines.join('\n') };
}

function renderRow(row: StalePriceAlertRow): string[] {
  const age =
    row.fetchedAt === null
      ? 'no price record at all'
      : `last fetched ${row.fetchedAt}` +
        (row.ageMinutes === null ? '' : ` (${row.ageMinutes} min ago)`);
  const out = [
    '',
    `* ${row.listing} — ${row.exchange} via ${row.provider}`,
    `  ${age}`,
    `  provider print time: ${row.providerAsOf ?? 'unknown'}`,
    `  open positions: ${row.openPositions ?? 'unknown'}`,
  ];
  if (row.failure === null) {
    out.push('  no failures — never attempted (or not failing)');
  } else {
    const f = row.failure;
    out.push(
      `  failing since ${f.firstFailedAt} (${f.failCount} time(s), last ${f.lastFailedAt})`,
      `  last error: ${f.lastError}`,
    );
  }
  return out;
}
