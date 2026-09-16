import { useTranslation } from 'react-i18next';
import type { CSSProperties } from 'react';
import { formatCurrency, formatPercent } from '../../../utils/calculations';
import { Decimal, HUNDRED } from '../../../utils/decimal';
import { BENCHMARK_SLOT_COLORS } from './benchmarkCatalog';
import type { PerformanceChartRow } from './performanceSeries';
import { useMasking } from '../../../masking-context';

interface ChartTooltipProps {
  // Recharts injects these into the custom `content` element.
  active?: boolean;
  payload?: Array<{ payload?: { row?: PerformanceChartRow } }>;
  /** Selected benchmark symbols in slot order. */
  benchmarks: readonly string[];
  /** Portfolio base currency for NAV / P&L. */
  currency: string;
  /** The compared tag (its name + line colour), or `null` when none. */
  basket: { name: string; color: string } | null;
}

const sign = (v: Decimal | null): string =>
  v === null || v.isZero() ? '' : v.gt(0) ? 'up' : 'down';

const pct = (v: Decimal | null) => formatPercent(v ? v.mul(HUNDRED) : null);

/**
 * Custom tooltip card (design `pc-tip`): long date header, the portfolio
 * block (NAV · window P&L · window return · the day's own Δ change), the
 * compared tag's block when a tag is picked (exposure · window P&L · window
 * return — shown only on days the basket has a value), then one row per
 * benchmark with its % and the spread vs the portfolio. The
 * spread is benchmark-MINUS-you (`+` = the benchmark is beating you) and is
 * toned from the user's perspective: losing to it → price-down colour,
 * beating it → price-up. A benchmark that has not started yet renders `--`
 * (gap, never a fabricated 0%).
 */
export function ChartTooltip({
  active,
  payload,
  benchmarks,
  currency,
  basket,
}: ChartTooltipProps) {
  const { t, i18n } = useTranslation();
  const { mask } = useMasking();
  const row = payload?.[0]?.payload?.row;
  if (!active || !row) return null;

  const dateLabel = new Intl.DateTimeFormat(i18n.language, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${row.date}T00:00:00Z`));

  const portfolioTone = sign(row.portfolioPct);

  return (
    <div className="pc-tip">
      <div className="pc-tip-date">{dateLabel}</div>
      <div className="pc-tip-portfolio">
        <span className="pc-tip-pl-label">{t('dashboard.tooltipNav')}</span>
        <div className="pc-tip-nav">
          {mask(formatCurrency(row.nav, currency))}
        </div>
        <div className="pc-tip-portfolio-stats">
          <div className="pc-tip-row">
            <span className="pc-tip-row-label">
              {t('dashboard.tooltipPnl')}
            </span>
            <span className={`pc-tip-row-value ${sign(row.windowPnl)}`}>
              {mask(
                formatCurrency(row.windowPnl, currency, {
                  showPositiveSign: true,
                }),
              )}
            </span>
          </div>
          <div className="pc-tip-row">
            <span className="pc-tip-row-label">
              {t('dashboard.tooltipReturn')}
            </span>
            <span className={`pc-tip-row-value ${portfolioTone}`}>
              {pct(row.portfolioPct)}
            </span>
          </div>
          <div className="pc-tip-row">
            <span className="pc-tip-row-label">
              {t('dashboard.tooltipDayChange')}
            </span>
            <span className={`pc-tip-row-value ${sign(row.dayPnl)}`}>
              {row.dayPnl === null
                ? '--'
                : `${mask(
                    formatCurrency(row.dayPnl, currency, {
                      showPositiveSign: true,
                    }),
                  )}${row.dayPct === null ? '' : ` (${pct(row.dayPct)})`}`}
            </span>
          </div>
        </div>
      </div>
      {basket !== null && row.basket !== null && (
        <div
          className="pc-tip-basket"
          style={{ '--_color': basket.color } as CSSProperties}
        >
          <div className="pc-tip-basket-head">
            <span className="pc-tip-bm-dot" />
            <span className="pc-tip-basket-label">
              {t('dashboard.tooltipTagExposure', { name: basket.name })}
            </span>
            <span className="pc-tip-basket-nav">
              {mask(formatCurrency(row.basket.nav, currency))}
            </span>
          </div>
          <div className="pc-tip-basket-stats">
            <div className="pc-tip-row">
              <span className="pc-tip-basket-row-label">
                {t('dashboard.tooltipPnl')}
              </span>
              <span
                className={`pc-tip-row-value ${sign(row.basket.windowPnl)}`}
              >
                {mask(
                  formatCurrency(row.basket.windowPnl, currency, {
                    showPositiveSign: true,
                  }),
                )}
              </span>
            </div>
            <div className="pc-tip-row">
              <span className="pc-tip-basket-row-label">
                {t('dashboard.tooltipReturn')}
              </span>
              <span className={`pc-tip-row-value ${sign(row.basket.pct)}`}>
                {pct(row.basket.pct)}
              </span>
            </div>
          </div>
        </div>
      )}
      {benchmarks.length > 0 && (
        <div className="pc-tip-benchmarks">
          {benchmarks.map((symbol, i) => {
            const v = row.benchmarkPct[symbol] ?? null;
            // Benchmark-minus-you: a benchmark that is beating you reads
            // `+x% vs you`. Tone is the USER's outcome, so it inverts the
            // sign — a positive spread means you are losing (price-down).
            const spread = v === null ? null : v.minus(row.portfolioPct);
            const spreadTone =
              spread === null || spread.isZero()
                ? ''
                : spread.gt(0)
                  ? 'down'
                  : 'up';
            return (
              <div
                key={symbol}
                className="pc-tip-bm-row"
                style={
                  {
                    '--_color': BENCHMARK_SLOT_COLORS[i],
                  } as CSSProperties
                }
              >
                <span className="pc-tip-bm-dot" />
                <span className="pc-tip-bm-ticker">{symbol}</span>
                <span className={`pc-tip-bm-spread ${spreadTone}`}>
                  {spread === null
                    ? '--'
                    : `${pct(spread)} ${t('dashboard.vsYou')}`}
                </span>
                <span className={`pc-tip-bm-pct ${sign(v)}`}>{pct(v)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
