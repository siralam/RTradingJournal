// Timeframe → [from, to] window resolution for the performance chart.
//
// All math is UTC calendar days: the two backing endpoints
// (`/portfolio/nav/history`, `/market/benchmark-history`) speak UTC
// `YYYY-MM-DD` and reject a future `to`, so "today" must be the UTC day —
// a journal-tz or local-tz "today" can be UTC-tomorrow east of Greenwich
// and would 400.

export const CHART_TIMEFRAMES = ['7D', '1M', '3M', '6M', 'YTD', '1Y'] as const;
export type ChartTimeframePreset = (typeof CHART_TIMEFRAMES)[number];
export type ChartTimeframe = ChartTimeframePreset | 'CUSTOM';

/** Days of pre-window benchmark closes fetched so the % re-base can anchor
 * on the nearest-prior close at the window start (covers a weekend + holiday
 * cluster before day one; longest regular US-market gap is 4 days). */
export const BENCHMARK_BASELINE_BUFFER_DAYS = 7;

const isoDay = (d: Date): string => d.toISOString().slice(0, 10);

export const todayUtcDay = (now: Date = new Date()): string => isoDay(now);

/** Step a `YYYY-MM-DD` day ± n UTC calendar days. */
export function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return isoDay(d);
}

/**
 * Resolve a timeframe to the inclusive `[from, to]` UTC-day window.
 *
 * `from` is the RE-BASE ANCHOR day: the chart's first plotted point is its
 * close (0%), so the measured window is `(from, to]` — e.g. 7D anchors at
 * the close of `today − 7` and measures exactly 7 days of returns.
 *
 * `currentYear` is the server's YTD year (`GET /portfolio/nav`) so the
 * chart's YTD boundary always matches the KPI cards'. The YTD anchor is the
 * **prior-year 31 Dec** close — the same windowed-return baseline `ytdPnl` /
 * `ytdReturn(Twr)` use (ADR-01: the baseline for `[1 Jan, now]` is the close
 * of the day before). Anchoring at 1 Jan instead would silently absorb
 * 1 Jan's own P&L (crypto/FX trade that day) into the baseline and the chart
 * would not reconcile with the YTD KPI card. Month/year presets use native
 * `setUTCMonth`/`setUTCFullYear` end-of-month rollover (e.g. 31 Mar − 1M →
 * 3 Mar), matching the design spec's window math.
 */
export function resolveChartWindow(
  timeframe: ChartTimeframe,
  opts: {
    currentYear?: number;
    customFrom?: string;
    customTo?: string;
    now?: Date;
  } = {},
): { from: string; to: string } {
  const now = opts.now ?? new Date();
  const to = todayUtcDay(now);

  if (timeframe === 'CUSTOM') {
    if (!opts.customFrom || !opts.customTo) {
      throw new Error('CUSTOM timeframe requires customFrom and customTo');
    }
    // Clamp a future custom end to today — the endpoints reject future days.
    return {
      from: opts.customFrom,
      to: opts.customTo < to ? opts.customTo : to,
    };
  }

  const cutoff = new Date(`${to}T00:00:00.000Z`);
  switch (timeframe) {
    case '7D':
      cutoff.setUTCDate(cutoff.getUTCDate() - 7);
      break;
    case '1M':
      cutoff.setUTCMonth(cutoff.getUTCMonth() - 1);
      break;
    case '3M':
      cutoff.setUTCMonth(cutoff.getUTCMonth() - 3);
      break;
    case '6M':
      cutoff.setUTCMonth(cutoff.getUTCMonth() - 6);
      break;
    case '1Y':
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
      break;
    case 'YTD':
      return {
        from: `${(opts.currentYear ?? now.getUTCFullYear()) - 1}-12-31`,
        to,
      };
  }
  return { from: isoDay(cutoff), to };
}
