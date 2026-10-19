import { useTranslation } from 'react-i18next';
import { OpenPosition, PortfolioMetrics, Tag } from '../../types';
import { formatCurrency, formatPercent } from '../../utils/calculations';
import { Decimal } from '../../utils/decimal';
import { StatCard, StatCardSub, DeltaPill, type StatTone } from '../ds';
import { DashboardShimmer } from '../LoadingShimmers';
import { NavHead } from './NavHead';
import { ReturnMethodToggle } from './ReturnMethodToggle';
import { TagExposureCard } from './TagExposureCard';
import { PerformanceChartCard } from './performance/PerformanceChartCard';
import {
  RETURN_METHOD_PREF_KEYS,
  useReturnMethod,
  type ReturnMethod,
} from './useReturnMethod';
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
  /** Passed to the performance chart (the front page's picture only). */
  pinnedTooltipDate?: string;
}

/** >0 pos, <0 neg, 0 neutral — a flat value is neither a gain nor a loss. */
function toneOf(value: Decimal | null): StatTone | undefined {
  if (value === null || value.isZero()) return undefined;
  return value.gt(0) ? 'pos' : 'neg';
}

/**
 * Dashboard page — page head (NAV + last-updated chip), the 4-card KPI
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
  pinnedTooltipDate,
}: DashboardProps) {
  const { t, i18n } = useTranslation();
  const { mask } = useMasking();
  const [ytdMethod, setYtdMethod] = useReturnMethod(
    RETURN_METHOD_PREF_KEYS.ytd,
  );
  const [incepMethod, setIncepMethod] = useReturnMethod(
    RETURN_METHOD_PREF_KEYS.inception,
  );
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
  // Already a percent on the wire (like ytdReturn) — no x100 here.
  const dayReturn = gapped(metrics.dayPnlReturn);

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
      {/* Page head: no VISIBLE title on ANY breakpoint — the nav names the
          page, so a visible heading was pure duplication. This screen-reader
          heading is the page's only h1 and carries the document outline
          everywhere: AuthenticatedLayout suppresses its generic mobile heading
          on `/`, so there is nothing left to duplicate at any width.
          (Announcement banners render once, in AuthenticatedLayout's stack.) */}
      <h1 className="sr-only">{t('nav.dashboard')}</h1>
      <NavHead
        value={money(metrics.nav)}
        currency={currency}
        relativeTime={relativeTime}
      />

      {/* KPI stat row */}
      <section
        className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6"
        aria-label={t('dashboard.summary')}
      >
        {/* P&L · vs previous close — the only card with no method toggle: there is one way to
            measure a single day. `dayPnl` is nullable on the wire (unlike
            ytdPnl/totalPnl), so a server gap renders `--` on its own. */}
        <StatCard
          label={t('dashboard.pnlDaily')}
          value={signedMoney(metrics.dayPnl)}
          tone={toneOf(gapped(metrics.dayPnl))}
          currency={currency}
        >
          {/* No caption beside the pill: the label already says "vs previous
              close", so repeating it in the sub-line said the same thing
              twice. */}
          <StatCardSub>
            <DeltaPill tone={toneOf(dayReturn)}>
              {formatPercent(dayReturn)}
            </DeltaPill>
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
          pinnedTooltipDate={pinnedTooltipDate}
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
