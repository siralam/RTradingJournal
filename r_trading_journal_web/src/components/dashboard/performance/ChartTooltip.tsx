import { useTranslation } from 'react-i18next';
import type { CSSProperties } from 'react';
import { formatCurrency, formatPercent } from '../../../utils/calculations';
import { Decimal, HUNDRED } from '../../../utils/decimal';
import { BENCHMARK_SLOT_COLORS } from './benchmarkCatalog';
import type { PerformanceChartRow } from './performanceSeries';

interface ChartTooltipProps {
  // Recharts injects these into the custom `content` element.
  active?: boolean;
  payload?: Array<{ payload?: { row?: PerformanceChartRow } }>;
  /** Selected benchmark symbols in slot order. */
  benchmarks: readonly string[];
  /** Portfolio base currency for NAV / P&L. */
  currency: string;
}

const sign = (v: Decimal | null): string =>
  v === null || v.isZero() ? '' : v.gt(0) ? 'up' : 'down';

const pct = (v: Decimal | null) => formatPercent(v ? v.mul(HUNDRED) : null);

/**
 * Custom tooltip card (design `pc-tip`): long date header, the portfolio
 * block (NAV · window P&L · window return), then one row per benchmark with
 * its % and the spread vs the portfolio. A benchmark that has not started
 * yet renders `--` (gap, never a fabricated 0%).
 */
export function ChartTooltip({
  active,
  payload,
  benchmarks,
  currency,
}: ChartTooltipProps) {
  const { t, i18n } = useTranslation();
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
        <div className="pc-tip-nav">{formatCurrency(row.nav, currency)}</div>
        <div className="pc-tip-portfolio-stats">
          <div className="pc-tip-row">
            <span className="pc-tip-row-label">
              {t('dashboard.tooltipPnl')}
            </span>
            <span className={`pc-tip-row-value ${sign(row.windowPnl)}`}>
              {formatCurrency(row.windowPnl, currency, {
                showPositiveSign: true,
              })}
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
        </div>
      </div>
      {benchmarks.length > 0 && (
        <div className="pc-tip-benchmarks">
          {benchmarks.map((symbol, i) => {
            const v = row.benchmarkPct[symbol] ?? null;
            const spread = v === null ? null : row.portfolioPct.minus(v);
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
                <span className="pc-tip-bm-spread">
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
