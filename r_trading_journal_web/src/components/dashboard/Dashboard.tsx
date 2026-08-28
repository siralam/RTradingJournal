import { useTranslation } from 'react-i18next';
import { OpenPosition, PortfolioMetrics, Tag } from '../../types';
import { formatCurrency, formatPercent } from '../../utils/calculations';
import { Decimal } from '../../utils/decimal';
import { StatCard, StatCardSub, DeltaPill, type StatTone } from '../ds';
import { DashboardShimmer } from '../LoadingShimmers';
import { ReturnMethodToggle } from './ReturnMethodToggle';
import { TagExposureCard } from './TagExposureCard';
import { PerformanceChartCard } from './performance/PerformanceChartCard';
import { useReturnMethod, type ReturnMethod } from './useReturnMethod';
import { useRelativeTime } from './useRelativeTime';
import { useMasking } from '../../masking-context';

interface DashboardProps {
  metrics: PortfolioMetrics;
  /** Portfolio base currency code (suffix chip on every money value). */
  currency: string;
  isLoading?: boolean;
  /** Epoch ms of the metrics query's last successful fetch (0 = never). */
  updatedAt?: number;
  fxRatesMissing?: boolean;
  /**
   * Price twin of `fxRatesMissing`: the metrics 503'd with
   * PRICE_DATA_UNAVAILABLE (a held position has no live price), so every
   * base-currency aggregate degrades to `--` the same way.
   */
  priceDataMissing?: boolean;
  /**
   * Open positions feeding the exposure-by-tag section. `null` while the
   * query is loading or errored (incl. FX 503) — the section stays hidden
   * rather than showing partial numbers.
   */
  openPositions?: OpenPosition[] | null;
  tags?: Tag[];
}

/** >0 pos, <0 neg, 0 neutral — a flat value is neither a gain nor a loss. */
function toneOf(value: Decimal | null): StatTone | undefined {
  if (value === null || value.isZero()) return undefined;
  return value.gt(0) ? 'pos' : 'neg';
}

/**
 * Dashboard page — page head (title + last-updated chip), the 4-card KPI
 * stat row, the performance chart, and the exposure-by-tag card, per the
 * dashboard redesign spec (Dashboard.html + performance-chart.jsx). KPI
 * values are server-computed in base currency; FX-unavailable renders `--`
 * on them (and hides the tag card — its positions query 503s) but keeps the
 * chart, which reads its own historical, date-FX-converted series.
 */
export function Dashboard({
  metrics,
  currency,
  isLoading,
  updatedAt,
  fxRatesMissing = false,
  priceDataMissing = false,
  openPositions = null,
  tags = [],
}: DashboardProps) {
  const { t, i18n } = useTranslation();
  const { mask } = useMasking();
  const [ytdMethod, setYtdMethod] = useReturnMethod('rp-dash-ytd-method');
  const [incepMethod, setIncepMethod] = useReturnMethod('rp-dash-incep-method');
  const relativeTime = useRelativeTime(updatedAt);

  if (isLoading) {
    return <DashboardShimmer />;
  }

  // FX-rates-unavailable / price-data-unavailable degrade every base-currency
  // figure to `--` (the formatters render null as `--`); gaps stay gaps,
  // never fabricated 0s.
  const metricsGapped = fxRatesMissing || priceDataMissing;
  const gapped = <T,>(v: T | null): T | null => (metricsGapped ? null : v);
  const money = (v: Decimal | null) =>
    mask(formatCurrency(gapped(v), currency));
  const signedMoney = (v: Decimal | null) =>
    mask(formatCurrency(gapped(v), currency, { showPositiveSign: true }));

  const ytdReturn = gapped(
    ytdMethod === 'xirr' ? metrics.ytdReturn : metrics.ytdReturnTwr,
  );
  const incepReturn = gapped(
    incepMethod === 'xirr'
      ? metrics.pnlSinceInceptionReturn
      : metrics.pnlSinceInceptionReturnTwr,
  );

  const methodCaption = (method: ReturnMethod) =>
    method === 'xirr'
      ? {
          caption: t('dashboard.methodXirrCaption'),
          tooltip: t('dashboard.methodXirrTooltip'),
        }
      : {
          caption: t('dashboard.methodTwrrCaption'),
          tooltip: t('dashboard.methodTwrrTooltip'),
        };
  const ytdCaption = methodCaption(ytdMethod);

  // "since 12 Mar 2024" — locale-rendered; UTC so the ISO day never shifts.
  const inceptionCaption = metrics.inceptionDate
    ? t('dashboard.sinceDate', {
        date: new Intl.DateTimeFormat(i18n.language, {
          dateStyle: 'medium',
          timeZone: 'UTC',
        }).format(new Date(metrics.inceptionDate)),
      })
    : null;

  return (
    <div>
      {/* Page head: no VISIBLE title — the nav names the page on desktop and
          AuthenticatedLayout renders the heading on mobile, so a visible one
          here was pure duplication. DESKTOP-ONLY screen-reader heading: it
          restores the document outline where the layout's mobile heading is
          `md:hidden`, and `hidden` keeps it out of the mobile DOM so a screen
          reader does not announce "Dashboard" twice (once as the layout's h2,
          again as this h1) in the wrong order.
          (Announcement banners render once, in AuthenticatedLayout's stack.) */}
      <h1 className="hidden md:block sr-only">{t('nav.dashboard')}</h1>
      <div className="flex items-baseline justify-between gap-4 mb-[18px]">
        <span className="ml-auto inline-flex items-baseline gap-1.5 whitespace-nowrap">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-fg-muted">
            {t('dashboard.lastFetched')}
          </span>
          <span className="text-xs font-semibold text-fg tabular-nums">
            {relativeTime ?? '--'}
          </span>
        </span>
      </div>

      {/* KPI stat row */}
      <section
        className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6"
        aria-label={t('dashboard.summary')}
      >
        <StatCard
          label={t('dashboard.netAssetValue')}
          value={money(metrics.nav)}
          currency={currency}
        >
          <StatCardSub>
            {/* Fetch time only — a "Live" basis label next to "1 h ago" read
                as a contradiction (the time is the fetch, not the price). */}
            <span className="ds-stat-sub-ellipsis">
              {relativeTime
                ? `${t('dashboard.lastFetched')} ${relativeTime}`
                : '--'}
            </span>
          </StatCardSub>
        </StatCard>

        <StatCard
          label={t('dashboard.pnlSinceInception')}
          value={signedMoney(metrics.totalPnl)}
          tone={toneOf(gapped(metrics.totalPnl))}
          currency={currency}
          control={
            <ReturnMethodToggle value={incepMethod} onChange={setIncepMethod} />
          }
        >
          <StatCardSub>
            <DeltaPill tone={toneOf(incepReturn)}>
              {formatPercent(incepReturn)}
            </DeltaPill>
            {inceptionCaption && (
              <span className="ds-stat-sub-ellipsis">{inceptionCaption}</span>
            )}
          </StatCardSub>
        </StatCard>

        <StatCard
          label={t('dashboard.pnlYtd')}
          value={signedMoney(metrics.ytdPnl)}
          tone={toneOf(gapped(metrics.ytdPnl))}
          currency={currency}
          control={
            <ReturnMethodToggle value={ytdMethod} onChange={setYtdMethod} />
          }
        >
          <StatCardSub>
            <DeltaPill tone={toneOf(ytdReturn)}>
              {formatPercent(ytdReturn)}
            </DeltaPill>
            <span className="ds-stat-sub-ellipsis" title={ytdCaption.tooltip}>
              {ytdCaption.caption}
            </span>
          </StatCardSub>
        </StatCard>

        <StatCard
          label={t('dashboard.exposure')}
          value={money(metrics.marketExposure)}
          currency={currency}
        >
          <StatCardSub>
            <span>
              <span className="ds-stat-sub-strong">
                {formatPercent(gapped(metrics.exposurePercent), {
                  minDp: 1,
                  maxDp: 1,
                  showPositiveSign: false,
                })}
              </span>{' '}
              {t('dashboard.ofNav')}
            </span>
            {/* Hidden on mobile: the cash span wraps onto its own line there,
                which would leave the separator dangling. */}
            <span className="hidden md:inline">·</span>
            <span className="ds-stat-sub-ellipsis">
              {t('dashboard.cash')}{' '}
              <span className="ds-stat-sub-strong">
                {money(metrics.cashBalance)}
              </span>
            </span>
          </StatCardSub>
        </StatCard>
      </section>

      {/* Performance chart — portfolio TWRR vs benchmark % over a
          selectable window. Today's point is the live NAV (same value as
          the KPI card); FX-unavailable falls back to the settled series. */}
      <section aria-label={t('dashboard.performance')} className="mb-6">
        <PerformanceChartCard
          currentYear={metrics.currentYear}
          inceptionDate={metrics.inceptionDate}
          currency={currency}
          liveNav={metricsGapped ? null : metrics.nav}
        />
      </section>

      {/* Exposure by tag — hidden until the open-positions query resolves
          (and entirely when nothing is tagged). */}
      {openPositions && (
        <TagExposureCard
          positions={openPositions}
          tags={tags}
          currency={currency}
        />
      )}
    </div>
  );
}
