/**
 * Coarse market-hours approximation (design §5 / §9.1).
 *
 * The instrument's **quote currency** is used as a proxy for its exchange —
 * holidays and half-days are NOT modelled, and DST is absorbed by deliberately
 * wide windows rather than tracked. This is a load-reduction heuristic for the
 * live price refresh and backfill placement, not a trading calendar: when in
 * doubt it errs OPEN (an unknown currency is always treated as open so we
 * never silently stop refreshing a market we did not map).
 *
 * All windows are expressed in minutes from UTC midnight. A window whose
 * `openMin` > `closeMin` wraps past midnight (e.g. ASX).
 */
interface MarketWindow {
  openMin: number;
  closeMin: number;
}

const H = (h: number, m = 0): number => h * 60 + m;

// Generous windows (padded ±~1h around the real session to absorb DST and
// pre/post auctions) keyed by quote currency.
const CURRENCY_WINDOWS: Record<string, MarketWindow> = {
  USD: { openMin: H(13), closeMin: H(21, 30) }, // NYSE/Nasdaq ~14:30–21:00
  CAD: { openMin: H(13), closeMin: H(21, 30) }, // TSX
  GBP: { openMin: H(7), closeMin: H(17) }, // LSE ~08:00–16:30
  EUR: { openMin: H(6), closeMin: H(17) }, // Xetra/Euronext
  CHF: { openMin: H(7), closeMin: H(16, 30) }, // SIX
  HKD: { openMin: H(1), closeMin: H(9) }, // HKEX ~01:30–08:00
  TWD: { openMin: H(0, 30), closeMin: H(6) }, // TWSE ~01:00–05:30
  JPY: { openMin: H(23), closeMin: H(7) }, // TSE (wraps midnight UTC)
  CNY: { openMin: H(1), closeMin: H(8) }, // SSE/SZSE
  SGD: { openMin: H(0, 30), closeMin: H(9, 30) }, // SGX
  KRW: { openMin: H(23), closeMin: H(7) }, // KRX (wraps)
  INR: { openMin: H(3), closeMin: H(11) }, // NSE/BSE
  AUD: { openMin: H(22), closeMin: H(7) }, // ASX (wraps)
};

function isWeekendUtc(date: Date): boolean {
  const d = date.getUTCDay();
  return d === 0 || d === 6;
}

/**
 * True if the stock market for `currency` is approximately open at `now`.
 * Unknown / falsy currency → always open (never skip an unmapped market).
 * Weekends (UTC) are closed for every mapped market.
 */
export function isStockMarketOpen(
  currency: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!currency) return true;
  const win = CURRENCY_WINDOWS[currency.toUpperCase()];
  if (!win) return true; // unmapped market — err open
  if (isWeekendUtc(now)) return false;

  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (win.openMin <= win.closeMin) {
    return minutes >= win.openMin && minutes <= win.closeMin;
  }
  // Wraps past midnight UTC (e.g. ASX/TSE): open OR before close.
  return minutes >= win.openMin || minutes <= win.closeMin;
}

/**
 * Forex is ~24h Sun 22:00 UTC → Fri 22:00 UTC. Approximated as "closed all
 * Saturday and all Sunday" — design §5 ("forex weekends ≈ flat; fine to
 * skip"). Used to gate FX work, not as a precise session calendar.
 */
export function isForexActive(now: Date = new Date()): boolean {
  return !isWeekendUtc(now);
}
