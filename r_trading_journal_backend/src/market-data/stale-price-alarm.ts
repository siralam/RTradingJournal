/**
 * Decision logic for the stale live stock price alarm. Pure — no
 * Redis, no mail, no clock — so every rule is unit-testable on its own.
 * `StalePriceAlarmService` does the reading, mailing and writing around it.
 */
import type { StockPriceRecord } from './stock-price-cache';
import type {
  StockPriceHealthRecord,
  StockQuoteProvider,
} from './stock-price-health';

/** A price older than this, while its market is open, is "stale". */
export const STALE_AFTER_MS = 20 * 60 * 1000;

/** A run of failures longer than this, already reported once, is treated as
 * a dead listing (delisted, renamed) and stops sending emails. Rejected: a
 * plain "price older than 48h" rule — after a weekend every price is ~63h old,
 * so a Monday-morning outage would be hidden. */
export const LONG_FAILING_AFTER_MS = 24 * 60 * 60 * 1000;

/** After an email names a listing, that listing does not trigger another
 * email for this long. Per listing, not global: a global cooldown would hide a
 * second outage on the same day. */
export const ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** How long the alarm remembers that it reported a listing. Longer than the
 * cooldown and the long-failing limit, and long enough to survive a weekend
 * or a long holiday closure. */
export const ALERT_STATE_TTL_SECONDS = 7 * 24 * 60 * 60;

/** A provider counts as "down" when at least this many of its listings were
 * checked and ALL of them are stale. With one listing we cannot tell a dead
 * listing from a dead provider, so one is not enough. */
export const PROVIDER_DOWN_MIN_LISTINGS = 2;

/**
 * What the alarm remembers about a listing it reported. Its OWN key, so the
 * refresh loop stays the only writer of the failure record (writing into that
 * record could bring back a record a success had just deleted).
 */
export interface StaleAlertState {
  /** When the last email named this listing (ISO). */
  alertedAt: string;
  /** `firstFailedAt` of the run of failures that email reported, or `null`
   * when the listing was stale without failing (never attempted). */
  runStartedAt: string | null;
}

export function staleAlertStateKey(listing: string): string {
  return `price_stale_alert:STOCK:${listing}`;
}

/** Parse a stored alert state; anything malformed counts as "never alerted". */
export function parseStaleAlertState(
  raw: string | null,
): StaleAlertState | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const isIso = (v: unknown): v is string =>
    typeof v === 'string' && !Number.isNaN(Date.parse(v));
  if (
    !isIso(r.alertedAt) ||
    !(r.runStartedAt === null || isIso(r.runStartedAt))
  )
    return null;
  return { alertedAt: r.alertedAt, runStartedAt: r.runStartedAt };
}

/** The state to store for a listing an email just reported. */
export function nextAlertState(
  listing: StaleListing,
  now: Date,
): StaleAlertState {
  return {
    alertedAt: now.toISOString(),
    runStartedAt: listing.health?.firstFailedAt ?? null,
  };
}

export interface StalePriceCheckInput {
  listing: string;
  /** Exchange code shown in the email (e.g. `US`, `HK`). */
  exchange: string;
  provider: StockQuoteProvider;
  /** The cached live price; `null` = no usable record in Redis. */
  price: StockPriceRecord | null;
  /** The listing's failure record; `null` = no failure in a row right now. */
  health: StockPriceHealthRecord | null;
  /** What the alarm remembers about reporting it; `null` = never reported
   * (or so long ago that the state expired). */
  alertState: StaleAlertState | null;
}

/**
 * - `ALERT` — stale, and a reason to send an email now.
 * - `COOLDOWN` — stale, but an email already named it recently. Listed, does
 *   not trigger an email on its own.
 * - `LONG_FAILING` — stale, failing for over a day and already reported once.
 *   Listed, never triggers an email (unless its whole provider is down).
 */
export type StaleListingStatus = 'ALERT' | 'COOLDOWN' | 'LONG_FAILING';

export interface StaleListing extends StalePriceCheckInput {
  status: StaleListingStatus;
  /** `now − price.updatedAt`; `null` when there is no price or no fetch time. */
  ageMs: number | null;
}

export interface ProviderStaleSummary {
  provider: StockQuoteProvider;
  checked: number;
  stale: number;
  longFailing: number;
  /** Every checked listing of this provider is stale (see
   * `PROVIDER_DOWN_MIN_LISTINGS`). Long-failing listings then alert again. */
  providerDown: boolean;
}

export interface StalePriceReport {
  /** Stale listings only: `ALERT` first, then `COOLDOWN`, then
   * `LONG_FAILING`; by listing inside each group. */
  stale: StaleListing[];
  providers: ProviderStaleSummary[];
  /** At least one listing is `ALERT`. */
  shouldSend: boolean;
}

const STATUS_ORDER: Record<StaleListingStatus, number> = {
  ALERT: 0,
  COOLDOWN: 1,
  LONG_FAILING: 2,
};

/** `now − updatedAt` in ms, or `null` when the fetch time is unknown. */
function priceAgeMs(price: StockPriceRecord | null, now: Date): number | null {
  if (price?.updatedAt == null) return null;
  const at = Date.parse(price.updatedAt);
  return Number.isNaN(at) ? null : now.getTime() - at;
}

/**
 * Judge every listing the caller has already decided should be fresh (its
 * market is open and has been for at least `STALE_AFTER_MS`).
 *
 * A listing with no price record, or no fetch time, counts as stale: the
 * alarm cannot prove it is fresh, and "no price at all" is the worst case.
 */
export function evaluateStalePrices(
  inputs: StalePriceCheckInput[],
  now: Date,
): StalePriceReport {
  const judged = inputs.map((input) => {
    const ageMs = priceAgeMs(input.price, now);
    return { input, ageMs, isStale: ageMs === null || ageMs > STALE_AFTER_MS };
  });

  const providers = new Map<StockQuoteProvider, ProviderStaleSummary>();
  for (const { input, isStale } of judged) {
    const summary = providers.get(input.provider) ?? {
      provider: input.provider,
      checked: 0,
      stale: 0,
      longFailing: 0,
      providerDown: false,
    };
    summary.checked += 1;
    if (isStale) summary.stale += 1;
    providers.set(input.provider, summary);
  }
  for (const summary of providers.values()) {
    summary.providerDown =
      summary.checked >= PROVIDER_DOWN_MIN_LISTINGS &&
      summary.stale === summary.checked;
  }

  const stale: StaleListing[] = [];
  for (const { input, ageMs, isStale } of judged) {
    if (!isStale) continue;
    const summary = providers.get(input.provider)!;
    let status: StaleListingStatus;
    if (isLongFailing(input, now) && !summary.providerDown) {
      status = 'LONG_FAILING';
      summary.longFailing += 1;
    } else if (isInCooldown(input.alertState, now)) {
      status = 'COOLDOWN';
    } else {
      status = 'ALERT';
    }
    stale.push({ ...input, status, ageMs });
  }
  stale.sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      a.listing.localeCompare(b.listing),
  );

  return {
    stale,
    providers: [...providers.values()].sort((a, b) =>
      a.provider.localeCompare(b.provider),
    ),
    shouldSend: stale.some((s) => s.status === 'ALERT'),
  };
}

function isInCooldown(state: StaleAlertState | null, now: Date): boolean {
  return (
    state !== null &&
    now.getTime() - Date.parse(state.alertedAt) < ALERT_COOLDOWN_MS
  );
}

/**
 * A dead listing: its current run of failures started more than
 * `LONG_FAILING_AFTER_MS` ago AND an email already reported THIS run.
 *
 * The second condition matters around weekends and holidays: no fetch is tried
 * while a market is closed, so a run that starts minutes before Friday's close
 * is already ~62h old on Monday morning. Without "already reported", that run
 * would be skipped without ever being reported. "This run" = the reported
 * run's start equals the record's start: a success deletes the record, so a
 * later run has a later start and is reported again.
 */
function isLongFailing(input: StalePriceCheckInput, now: Date): boolean {
  const { health, alertState } = input;
  if (health === null || alertState?.runStartedAt !== health.firstFailedAt) {
    return false;
  }
  return (
    now.getTime() - Date.parse(health.firstFailedAt) > LONG_FAILING_AFTER_MS
  );
}
