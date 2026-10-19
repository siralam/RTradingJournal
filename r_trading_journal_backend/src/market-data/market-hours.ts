import { exchangeCodeFromSymbol } from '../common/symbol';
import { isoDay } from '../common/nearest-prior-resolver';

/**
 * Coarse market-hours approximation (design §5 / §9.1).
 *
 * The trading session is resolved from the listing's **exchange** — the
 * canonical symbol's suffix ("AAPL" → US, "700.HK" → HK, "VOD.L" → LSE),
 * which is the same venue identity `StockAsset.exchangeId` is derived from.
 * The **quote currency** is only a last-resort fallback for legacy rows with
 * no canonical symbol: currency does not identify the venue (LSE hosts USD-
 * and EUR-quoted listings, HKEX has USD-quoted listings and CNY dual-counter
 * securities), so keying on it put whole listing classes on the wrong session
 * (see DECISIONS.md ADR-55).
 *
 * Holidays and half-days are NOT modelled, and DST is absorbed by deliberately
 * wide windows rather than tracked. This is a load-reduction heuristic for the
 * live price refresh and backfill placement, not a trading calendar: when in
 * doubt it errs OPEN (an unknown exchange/currency is always treated as open
 * so we never silently stop refreshing a market we did not map).
 *
 * All windows are expressed in minutes from UTC midnight. A window whose
 * `openMin` > `closeMin` wraps past midnight (e.g. ASX).
 *
 * Defensive close: a market is treated as open until `CLOSE_GRACE_MIN` AFTER
 * the (already DST-padded, i.e. later-of-summer/winter) close. Reason: the live
 * refresh can still be draining the just-closed market for a while under the
 * Finnhub rate limit, so cutting refresh off exactly at the close would freeze
 * the final post-close prices. The window close is the generous/later edge, so
 * "later close + grace" is automatic.
 */
interface MarketWindow {
  openMin: number;
  closeMin: number;
  /**
   * Trading-week model, judged on the UTC day the SESSION belongs to (the
   * pre-midnight arm of a wrapping window trades the next UTC day's session).
   * Default = closed Sat + Sun. 'FRI_SAT' marks the Sunday–Thursday venues
   * (Gulf exchanges, Tel Aviv), closed Fri + Sat.
   */
  weekend?: 'FRI_SAT';
}

const H = (h: number, m = 0): number => h * 60 + m;

// Keep refreshing this long past the padded close (see file header).
const CLOSE_GRACE_MIN = H(2);

// Regional session groups (generous windows, padded ±~1h around the real
// session's summer/winter union to absorb DST and pre/post auctions). Shared
// by every seeded exchange code trading that session.
const US_ET: MarketWindow = { openMin: H(13), closeMin: H(21, 30) }; // NYSE/Nasdaq/TSX ~13:30–21:00
const EUROPE_CET: MarketWindow = { openMin: H(6), closeMin: H(17) }; // Xetra/Euronext ~07:00–16:30
const EUROPE_EET: MarketWindow = { openMin: H(6, 30), closeMin: H(17) }; // Helsinki/Athens/Baltics
const LONDON_WET: MarketWindow = { openMin: H(7), closeMin: H(17) }; // LSE/Dublin/Lisbon ~07:00–16:30
// German regional floors (Berlin/Frankfurt/Stuttgart/…) trade 08:00–20:00 or
// –22:00 local — much longer than XETRA.
const GERMAN_REGIONAL: MarketWindow = {
  openMin: H(5, 30),
  closeMin: H(21, 30),
};
const TOKYO: MarketWindow = { openMin: H(23), closeMin: H(7) }; // TSE ~00:00–06:30 (padding wraps)
const KOREA: MarketWindow = { openMin: H(23), closeMin: H(7) }; // KRX ~00:00–06:30 (padding wraps)
const AUSTRALIA: MarketWindow = { openMin: H(22), closeMin: H(7) }; // ASX ~23:00–06:00 (wraps)
const GREATER_CHINA: MarketWindow = { openMin: H(1), closeMin: H(8) }; // SSE/SZSE ~01:30–07:00
const HONG_KONG: MarketWindow = { openMin: H(1), closeMin: H(9) }; // HKEX ~01:30–08:00
const TAIWAN: MarketWindow = { openMin: H(0, 30), closeMin: H(6) }; // TWSE ~01:00–05:30
const INDIA: MarketWindow = { openMin: H(3), closeMin: H(11) }; // NSE/BSE ~03:45–10:00
const SWISS: MarketWindow = { openMin: H(7), closeMin: H(16, 30) }; // SIX ~07:00–16:30
const SINGAPORE: MarketWindow = { openMin: H(0, 30), closeMin: H(9, 30) }; // SGX ~01:00–09:00

/**
 * Trading-session window per seeded `Exchange.exchangeCode` (the canonical
 * symbol's suffix — see `exchanges.seed.ts`). Covers every seeded venue;
 * an exchange code not listed here errs open.
 */
const EXCHANGE_WINDOWS: Record<string, MarketWindow> = {
  US: US_ET, // NYSE / NASDAQ / AMEX
  AS: EUROPE_CET, // Euronext Amsterdam
  AT: EUROPE_EET, // Athens
  AX: AUSTRALIA, // ASX
  BA: { openMin: H(13, 30), closeMin: H(20, 30) }, // Buenos Aires ~14:00–20:00
  BC: EUROPE_CET, // Barcelona
  BD: EUROPE_CET, // Budapest
  BE: GERMAN_REGIONAL, // Berlin
  BK: { openMin: H(2, 30), closeMin: H(10) }, // Thailand SET ~03:00–09:30
  BO: INDIA, // Bombay
  BR: EUROPE_CET, // Euronext Brussels
  CN: US_ET, // Canadian Securities Exchange (Toronto, ET)
  CO: EUROPE_CET, // Nasdaq Copenhagen
  CR: { openMin: H(13), closeMin: H(17, 30) }, // Caracas ~13:30–17:00
  DE: EUROPE_CET, // XETRA
  DU: GERMAN_REGIONAL, // Düsseldorf
  F: GERMAN_REGIONAL, // Frankfurt floor
  HE: EUROPE_EET, // Nasdaq Helsinki
  HK: HONG_KONG, // HKEX
  HM: GERMAN_REGIONAL, // Hamburg
  IC: { openMin: H(9), closeMin: H(16) }, // Nasdaq Iceland ~09:30–15:30 (GMT year-round)
  IR: LONDON_WET, // Euronext Dublin
  IS: { openMin: H(6, 30), closeMin: H(15, 30) }, // Borsa Istanbul ~07:00–15:00
  JK: { openMin: H(1, 30), closeMin: H(9, 30) }, // Indonesia ~02:00–08:50
  JO: { openMin: H(6, 30), closeMin: H(15, 30) }, // Johannesburg ~07:00–15:00
  KL: { openMin: H(0, 30), closeMin: H(9, 30) }, // Bursa Malaysia ~01:00–09:00
  KQ: KOREA, // KOSDAQ
  KS: KOREA, // Korea Stock Exchange
  L: LONDON_WET, // LSE
  LS: LONDON_WET, // Euronext Lisbon (WET, London hours)
  MC: EUROPE_CET, // Madrid
  ME: { openMin: H(6, 30), closeMin: H(16, 30) }, // Moscow main session ~06:50–15:50
  MI: EUROPE_CET, // Borsa Italiana
  MU: GERMAN_REGIONAL, // Munich
  MX: { openMin: H(14), closeMin: H(21, 30) }, // BMV ~14:30–21:00 (no DST since 2022)
  NE: US_ET, // NEO / Cboe Canada (ET)
  NS: INDIA, // NSE India
  NZ: { openMin: H(20, 30), closeMin: H(5, 30) }, // NZX ~21:00–04:45 (wraps)
  OL: EUROPE_CET, // Oslo
  PA: EUROPE_CET, // Euronext Paris
  PR: EUROPE_CET, // Prague
  QA: { openMin: H(6), closeMin: H(10, 45), weekend: 'FRI_SAT' }, // Qatar ~06:30–10:15, Sun–Thu
  RG: EUROPE_EET, // Nasdaq Riga
  SA: { openMin: H(12, 30), closeMin: H(20, 30) }, // B3 Brazil ~13:00–19:55
  SG: GERMAN_REGIONAL, // Stuttgart
  SI: SINGAPORE, // SGX
  SN: { openMin: H(12), closeMin: H(20, 30) }, // Santiago ~12:30–20:00 (DST union)
  SR: { openMin: H(6, 30), closeMin: H(12, 30), weekend: 'FRI_SAT' }, // Tadawul ~07:00–12:10, Sun–Thu
  SS: GREATER_CHINA, // Shanghai
  ST: EUROPE_CET, // Nasdaq Stockholm
  SW: SWISS, // SIX
  SZ: GREATER_CHINA, // Shenzhen
  T: TOKYO, // Tokyo
  TA: { openMin: H(6, 30), closeMin: H(16), weekend: 'FRI_SAT' }, // Tel Aviv ~07:00–15:25, Sun–Thu
  TL: EUROPE_EET, // Nasdaq Tallinn
  TO: US_ET, // Toronto TSX
  TW: TAIWAN, // Taiwan Stock Exchange
  TWO: TAIWAN, // Taipei Exchange
  V: US_ET, // TSX Venture
  VI: EUROPE_CET, // Vienna
  VN: { openMin: H(1, 30), closeMin: H(8, 30) }, // Ho Chi Minh ~02:00–08:00
  VS: EUROPE_EET, // Nasdaq Vilnius
  WA: EUROPE_CET, // Warsaw
};

// Last-resort fallback for legacy positions with no canonicalSymbol (the only
// rows where the venue is unknown): quote currency as a proxy for the home
// exchange. Wrong for cross-listed quote currencies (USD on LSE, CNY on HKEX)
// — which is exactly why the exchange window above takes precedence.
const CURRENCY_WINDOWS: Record<string, MarketWindow> = {
  USD: US_ET,
  CAD: US_ET, // TSX
  GBP: LONDON_WET,
  EUR: EUROPE_CET,
  CHF: SWISS,
  HKD: HONG_KONG,
  TWD: TAIWAN,
  JPY: TOKYO,
  CNY: GREATER_CHINA,
  SGD: SINGAPORE,
  KRW: KOREA,
  INR: INDIA,
  AUD: AUSTRALIA,
};

/**
 * Resolve the session window for a listing: exchange (symbol suffix) first,
 * quote currency as the last resort, null = unmapped (callers err open).
 */
function resolveWindow(
  canonicalSymbol: string | null | undefined,
  currency: string | null | undefined,
): MarketWindow | null {
  if (canonicalSymbol) {
    const win = EXCHANGE_WINDOWS[exchangeCodeFromSymbol(canonicalSymbol)];
    if (win) return win;
  }
  if (currency) return CURRENCY_WINDOWS[currency.toUpperCase()] ?? null;
  return null;
}

/**
 * True if `minutes` (UTC minutes-of-day) falls in the pre-midnight arm of a
 * wrapping window. That arm trades the NEXT UTC day's session — the single
 * attribution rule shared by the weekend gate and `liveTradingDayUtc` (an ASX
 * Monday session starts Sunday ~22:00 UTC; its bar is dated Monday).
 */
function belongsToNextUtcDay(win: MarketWindow, minutes: number): boolean {
  return win.openMin > win.closeMin && minutes >= win.openMin;
}

function isWindowOpen(win: MarketWindow, now: Date): boolean {
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  // Circular-clock test: open iff `minutes` falls within the arc that starts
  // at openMin and spans (close − open) + grace. Handles midnight-wrapping
  // windows (Tokyo/Korea/ASX/NZX) and the post-close grace uniformly.
  const span = ((win.closeMin - win.openMin + 1440) % 1440) + CLOSE_GRACE_MIN;
  if (span < 1440) {
    const delta = (minutes - win.openMin + 1440) % 1440;
    if (delta > span) return false;
  }
  // Weekend gate, judged on the UTC day the SESSION belongs to — not the raw
  // clock day. For a wrapping window the pre-midnight arm trades the next UTC
  // day's session: ASX Friday 23:00 UTC is Sydney Saturday (must be CLOSED),
  // while ASX Sunday 22:30 UTC is Sydney Monday morning (must be OPEN, or
  // wrapping-market prices would resume 1–2h late every Monday).
  const sessionDow =
    (now.getUTCDay() + (belongsToNextUtcDay(win, minutes) ? 1 : 0)) % 7;
  return win.weekend === 'FRI_SAT'
    ? sessionDow !== 5 && sessionDow !== 6
    : sessionDow !== 0 && sessionDow !== 6;
}

/**
 * True if the market a listing trades on is approximately open at `now`.
 * The session is resolved from the canonical symbol's exchange suffix;
 * `currency` is only the fallback for legacy rows with no canonical symbol.
 * Unresolvable (unknown exchange code AND unknown/absent currency) → always
 * open, even on weekends (never skip an unmapped market).
 */
export function isStockMarketOpen(
  canonicalSymbol: string | null | undefined,
  currency: string | null | undefined,
  now: Date = new Date(),
): boolean {
  const win = resolveWindow(canonicalSymbol, currency);
  if (!win) return true; // unmapped market — err open
  return isWindowOpen(win, now);
}

/**
 * True if `exchangeCode` has an explicit session window (i.e. will NOT fall
 * through to the err-open default). Exists for the seed-coverage invariant
 * test: every code in `EXCHANGE_SEED` must have a window, or a newly seeded
 * venue would silently refresh 24/7 and never get the off-hours reconcile.
 */
export function hasExchangeWindow(exchangeCode: string): boolean {
  return exchangeCode.toUpperCase() in EXCHANGE_WINDOWS;
}

/**
 * True if the exchange with the given seed `exchangeCode` is approximately
 * open at `now`. For callers gating on a venue directly (e.g. the backfill's
 * "defer heavy pulls during the US session") rather than on a listing.
 * Unknown code → open (same err-open rule as above).
 */
export function isExchangeOpen(
  exchangeCode: string,
  now: Date = new Date(),
): boolean {
  const win = EXCHANGE_WINDOWS[exchangeCode.toUpperCase()];
  if (!win) return true;
  return isWindowOpen(win, now);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The UTC trading day (`YYYY-MM-DD`, the day the settled daily bar is keyed
 * under) that a live price stamped `stamp` belongs to.
 *
 * `stamp` is either the provider's own print time (`providerAsOf` — preferred,
 * and what ADR-76's provisional-close writer passes) or, as a fallback, our
 * fetch time (`updatedAt`). The wrap rule below is written in terms of when the
 * stamp falls on the clock, which holds for both; the *justification* for the
 * padding-wrap case is specific to a fetch-time stamp and is called out there.
 *
 * For a session wholly inside one UTC day this is just the UTC calendar day.
 * For a midnight-wrapping session (ASX in summer, NZX) a price captured in
 * the pre-midnight arm (`minutes ≥ openMin`) belongs to the NEXT UTC day's
 * session — using the raw UTC day there under-counts by one and lets the
 * reconcile heal roll a fresh intraday price back to the PRIOR session's
 * settled close (the former TODO.md P4; DECISIONS.md ADR-55).
 *
 * Windows that wrap only through PADDING (Tokyo/Korea: real session starts
 * at/after 00:00 UTC, only the −1h pad crosses midnight) get the next-day
 * attribution for a pre-midnight stamp too. That is deliberately conservative:
 * for a FETCH-time stamp it is a pre-open fetch already carrying the prior
 * close, so the heal it defers is a no-op, and deferring can never cause a
 * regress.
 *
 * That justification does NOT transfer to a print-time stamp, where the shift
 * would move a real prior-session print onto the next day. It is unreachable in
 * practice — a Tokyo/Korea closing print lands ~06:30 UTC, nowhere near the
 * 23:00 pad — but it is unreachable by arithmetic, not by design, so a caller
 * passing print times must not rely on the shift being correct for it. Widening
 * one of these windows towards midnight would make it reachable.
 *
 * Unmapped listing → the raw UTC day (the pre-ADR-55 behaviour).
 */
export function liveTradingDayUtc(
  stamp: Date,
  canonicalSymbol: string | null | undefined,
  currency: string | null | undefined,
): string {
  const win = resolveWindow(canonicalSymbol, currency);
  const minutes = stamp.getUTCHours() * 60 + stamp.getUTCMinutes();
  if (win && belongsToNextUtcDay(win, minutes)) {
    return isoDay(new Date(stamp.getTime() + DAY_MS));
  }
  return isoDay(stamp);
}

/**
 * Forex is ~24h Sun 22:00 UTC → Fri 22:00 UTC. Approximated as "closed all
 * Saturday and all Sunday" — design §5 ("forex weekends ≈ flat; fine to
 * skip"). Used to gate FX work, not as a precise session calendar.
 */
export function isForexActive(now: Date = new Date()): boolean {
  const d = now.getUTCDay();
  return d !== 0 && d !== 6;
}
