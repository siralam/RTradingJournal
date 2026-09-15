import { useEffect, useMemo, useRef } from 'react';
import type { ComponentRef } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CSSProperties } from 'react';
import { useBenchmarkHistory, useNavHistory, useTags } from '../../../hooks';
import { formatPercent } from '../../../utils/calculations';
import { Decimal, HUNDRED } from '../../../utils/decimal';
import { Skeleton } from '../../ds-primitives/skeleton';
import {
  BENCHMARK_SLOT_COLORS,
  CHART_DOT_RING_COLOR,
  PORTFOLIO_COLOR,
} from './benchmarkCatalog';
import { BenchmarkPicker } from './BenchmarkPicker';
import { computeYAxis } from './chartAxis';
import { ChartTooltip } from './ChartTooltip';
import {
  BENCHMARK_BASELINE_BUFFER_DAYS,
  resolveChartWindow,
  shiftDay,
  todayUtcDay,
} from './chartWindow';
import {
  benchmarkPeriodReturn,
  buildPerformanceSeries,
  dropEmptyBasketDays,
  portfolioPeriodReturn,
  withLiveTerminal,
  type PerformanceChartRow,
} from './performanceSeries';
import { RangeDropdown } from './RangeDropdown';
import { TagPicker } from './TagPicker';
import { useChartTouchTooltip } from './useChartTouchTooltip';
import { usePerformanceChartState } from './usePerformanceChartState';

interface PerformanceChartCardProps {
  /** Server's YTD year (`GET /portfolio/nav`) — keeps the YTD boundary in
   * sync with the KPI cards. */
  currentYear: number;
  /** Portfolio inception day — lower bound for the custom range picker. */
  inceptionDate: string | null;
  /** Portfolio base currency (tooltip NAV / P&L). */
  currency: string;
  /**
   * Live NAV from `GET /portfolio/nav` — substituted into TODAY's point so
   * the chart's terminal matches the NAV KPI card (the stored today row is
   * settled-facts only, a carry-forward of yesterday's closes). `null`
   * (metrics/FX unavailable) leaves the settled series untouched.
   */
  liveNav: Decimal | null;
}

/** One x-axis datum: numeric mirrors for Recharts + the Decimal row for the
 * tooltip. Benchmark values are namespaced `${symbol}_pct` (spec parity) so a
 * series key can never clobber `date`/`row`/`portfolioPct`. */
interface ChartDatum {
  date: string;
  row: PerformanceChartRow;
  portfolioPct: number;
  [benchmarkPctKey: string]: unknown;
}

const benchKey = (symbol: string) => `${symbol}_pct`;

// ASCII hyphen-minus, matching the project-wide formatPercent output (the
// tooltip/legend percentages) rather than the spec's typographic U+2212.
const fmtTickPct = (v: number): string => {
  if (v === 0) return '0%';
  const sign = v > 0 ? '+' : '-';
  const abs = Math.abs(v * 100);
  const txt =
    Math.abs(abs - Math.round(abs)) < 0.05 ? abs.toFixed(0) : abs.toFixed(1);
  return `${sign}${txt}%`;
};

const legendPct = (v: Decimal | null) =>
  formatPercent(v ? v.mul(HUNDRED) : null);

const legendTone = (v: Decimal | null): string =>
  v === null || v.isZero() ? '' : v.gt(0) ? 'up' : 'down';

/**
 * Dashboard performance chart (design `performance-chart.jsx`): the
 * portfolio's % return vs up to 3 benchmarks, re-based to 0% at the window
 * start. Portfolio line is daily-linked TWRR — flow-correct, ADR-39;
 * benchmark lines are price returns from the backfilled store. Timeframe and
 * benchmark picks persist in localStorage.
 */
export function PerformanceChartCard({
  currentYear,
  inceptionDate,
  currency,
  liveNav,
}: PerformanceChartCardProps) {
  const { t, i18n } = useTranslation();
  const { range, setRange, benchmarks, setBenchmarks, tag, setTag } =
    usePerformanceChartState();
  // Touch reading of the chart: keep the tooltip alive when the finger runs
  // past the last point (see `useChartTouchTooltip`).
  const chartRef = useRef<ComponentRef<typeof LineChart>>(null);
  const setTouchHost = useChartTouchTooltip(chartRef);
  const tagsQ = useTags();

  // A persisted tag whose tag was deleted since last visit. Once the tag list
  // has loaded and proves the id is gone, `effectiveTag` falls back to the
  // whole portfolio so we never fire a 404-ing basket request (which would
  // flash the error panel); the effect then clears the stored id for good.
  const tagIsKnownInvalid =
    tag !== null &&
    tagsQ.data !== undefined &&
    !tagsQ.data.some((tg) => tg.id === tag);
  const effectiveTag = tagIsKnownInvalid ? null : tag;

  useEffect(() => {
    if (tagIsKnownInvalid) setTag(null);
  }, [tagIsKnownInvalid, setTag]);

  const activeTag = effectiveTag
    ? (tagsQ.data?.find((tg) => tg.id === effectiveTag) ?? null)
    : null;

  // In basket mode the main line takes the TAG's own colour (it's full-opacity
  // vs the benchmarks' 45%, so a hue clash stays distinguishable — and the
  // legend names it). Falls back to the portfolio blue when no/unresolved tag.
  const mainLineColor = activeTag?.color ?? PORTFOLIO_COLOR;

  const chartWindow = useMemo(
    () =>
      resolveChartWindow(range.timeframe, {
        currentYear,
        customFrom: range.customFrom,
        customTo: range.customTo,
      }),
    [range, currentYear],
  );

  // A tag switches the series to that tag's BASKET (heavier server recompute).
  const navQ = useNavHistory(chartWindow.from, chartWindow.to, effectiveTag);
  // Pre-window buffer so the % re-base can anchor on the nearest-prior close
  // at the window start (weekends/holidays).
  const benchQ = useBenchmarkHistory(
    benchmarks,
    shiftDay(chartWindow.from, -BENCHMARK_BASELINE_BUFFER_DAYS),
    chartWindow.to,
  );

  const rows = useMemo(() => {
    const navData = navQ.data?.data ?? [];
    // Basket mode: do NOT splice in `liveNav` (that is the PORTFOLIO's live NAV,
    // meaningless for a basket — the basket's last point is the settled close),
    // and drop the empty days of a basket that exits (and possibly re-enters) so
    // the line spans only held days instead of resetting to a flat 0% on the
    // zero-crossing (ADR-37, a whole-portfolio-wipe rule, not a basket exit).
    const prepared = effectiveTag
      ? dropEmptyBasketDays(navData)
      : withLiveTerminal(navData, todayUtcDay(), liveNav);
    return buildPerformanceSeries(prepared, benchQ.data ?? []);
  }, [navQ.data, benchQ.data, liveNav, effectiveTag]);

  // Recharts boundary — Decimals become numbers here, the Decimal row rides
  // along for the tooltip.
  const data = useMemo<ChartDatum[]>(
    () =>
      rows.map((row) => {
        const datum: ChartDatum = {
          date: row.date,
          row,
          portfolioPct: row.portfolioPct.toNumber(),
        };
        for (const symbol of benchmarks) {
          datum[benchKey(symbol)] =
            row.benchmarkPct[symbol]?.toNumber() ?? null;
        }
        return datum;
      }),
    [rows, benchmarks],
  );

  const yAxis = useMemo(() => {
    const values: number[] = [];
    for (const d of data) {
      values.push(d.portfolioPct);
      for (const symbol of benchmarks) {
        const v = d[benchKey(symbol)];
        if (typeof v === 'number') values.push(v);
      }
    }
    return computeYAxis(values);
  }, [data, benchmarks]);

  const xTickFormatter = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(i18n.language, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    });
    return (iso: string) => fmt.format(new Date(`${iso}T00:00:00Z`));
  }, [i18n.language]);

  const xTicks =
    data.length > 0 ? [data[0].date, data[data.length - 1].date] : [];

  // Left-anchor the first label and right-anchor the last so the dates sit
  // flush with the chart edges instead of overhanging them.
  const renderXTick = (props: {
    x?: number | string;
    y?: number | string;
    payload?: { value?: string | number };
  }) => {
    const value = String(props.payload?.value ?? '');
    const anchor =
      value === xTicks[0]
        ? 'start'
        : value === xTicks[xTicks.length - 1]
          ? 'end'
          : 'middle';
    return (
      <text
        x={props.x}
        y={props.y}
        dy={14}
        textAnchor={anchor}
        className="recharts-text"
      >
        {xTickFormatter(value)}
      </text>
    );
  };

  const legendItems = [
    {
      // Main line. In basket mode it represents the tag (label = tag name) and
      // its remove-X clears the tag back to the whole portfolio; otherwise it
      // is the non-removable portfolio line.
      id: 'portfolio',
      label: effectiveTag
        ? (activeTag?.name ?? t('dashboard.byTag'))
        : t('dashboard.myPortfolio'),
      color: mainLineColor,
      pct: portfolioPeriodReturn(rows),
      onRemove: effectiveTag ? () => setTag(null) : undefined,
      removeLabel: t('dashboard.removeTagCompare'),
    },
    ...benchmarks.map((symbol, i) => ({
      id: symbol,
      label: symbol,
      color: BENCHMARK_SLOT_COLORS[i],
      pct: benchmarkPeriodReturn(rows, symbol),
      onRemove: () => setBenchmarks(benchmarks.filter((s) => s !== symbol)),
      removeLabel: t('dashboard.removeBenchmark', { symbol }),
    })),
  ];

  const navLabel = effectiveTag
    ? t('dashboard.tooltipBasketExposure')
    : t('dashboard.tooltipNav');

  const pending = navQ.data?.pending ?? [];

  const body = navQ.isPending ? (
    <div className="pc-canvas">
      <Skeleton className="pc-canvas-inner w-full rounded-lg" />
    </div>
  ) : navQ.isError ? (
    <div className="pc-empty" role="status">
      <span>{t('dashboard.chartError')}</span>
    </div>
  ) : rows.length < 2 ? (
    <div className="pc-empty" role="status">
      <span>
        {effectiveTag ? t('dashboard.basketEmpty') : t('dashboard.chartEmpty')}
      </span>
      {pending.length > 0 && (
        <span className="pc-empty-sub">{t('dashboard.chartPending')}</span>
      )}
    </div>
  ) : (
    <div className="pc-canvas">
      <div className="pc-canvas-inner" ref={setTouchHost}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            ref={chartRef}
            data={data}
            margin={{ top: 12, right: 12, left: 4, bottom: 12 }}
          >
            <defs>
              {/* Soft drop shadow under the portfolio line (design spec). */}
              <filter
                id="pc-line-shadow"
                x="-2%"
                y="-10%"
                width="104%"
                height="120%"
              >
                <feGaussianBlur in="SourceAlpha" stdDeviation="1.5" />
                <feOffset dx="0" dy="1.5" result="offsetblur" />
                <feComponentTransfer>
                  <feFuncA type="linear" slope="0.2" />
                </feComponentTransfer>
                <feMerge>
                  <feMergeNode />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            <CartesianGrid vertical={false} />

            <XAxis
              dataKey="date"
              type="category"
              ticks={xTicks}
              interval={0}
              tick={renderXTick}
              tickMargin={14}
              height={32}
              axisLine={false}
              tickLine={false}
              padding={{ left: 0, right: 0 }}
            />
            <YAxis
              domain={yAxis.domain}
              ticks={yAxis.ticks}
              tickFormatter={fmtTickPct}
              width={64}
              tickMargin={10}
              axisLine={false}
              tickLine={false}
            />

            <ReferenceLine y={0} strokeWidth={1} />

            <Tooltip
              cursor={{ strokeWidth: 1, strokeDasharray: '3 3' }}
              content={
                <ChartTooltip
                  benchmarks={benchmarks}
                  currency={currency}
                  navLabel={navLabel}
                />
              }
              wrapperStyle={{ outline: 'none' }}
              isAnimationActive={false}
              allowEscapeViewBox={{ x: false, y: true }}
              offset={14}
            />

            {/* Benchmarks first (drawn under), portfolio last (on top). */}
            {benchmarks.map((symbol, i) => (
              <Line
                key={symbol}
                type="monotone"
                dataKey={benchKey(symbol)}
                stroke={BENCHMARK_SLOT_COLORS[i]}
                strokeWidth={1.25}
                strokeOpacity={0.45}
                dot={false}
                activeDot={{
                  r: 3.5,
                  strokeWidth: 2,
                  stroke: CHART_DOT_RING_COLOR,
                  fill: BENCHMARK_SLOT_COLORS[i],
                }}
                isAnimationActive={false}
              />
            ))}
            <Line
              type="monotone"
              dataKey="portfolioPct"
              stroke={mainLineColor}
              strokeWidth={2.25}
              dot={false}
              activeDot={{
                r: 5,
                strokeWidth: 2.5,
                stroke: CHART_DOT_RING_COLOR,
                fill: mainLineColor,
              }}
              isAnimationActive={false}
              filter="url(#pc-line-shadow)"
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );

  return (
    <div className="pc" role="region" aria-label={t('dashboard.performance')}>
      <header className="pc-toolbar">
        <div className="pc-legend">
          {legendItems.map((item) => (
            <div
              key={item.id}
              className={`pc-legend-item${
                item.id === 'portfolio' ? ' is-portfolio' : ''
              }`}
              style={{ '--_color': item.color } as CSSProperties}
            >
              <span className="pc-legend-swatch" />
              <span className="pc-legend-label">{item.label}</span>
              <span className={`pc-legend-pct ${legendTone(item.pct)}`}>
                {legendPct(item.pct)}
              </span>
              {item.onRemove && (
                <button
                  type="button"
                  className="pc-legend-remove"
                  aria-label={item.removeLabel}
                  onClick={item.onRemove}
                >
                  <X size={12} strokeWidth={2.4} />
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="pc-controls">
          <RangeDropdown
            value={range}
            onChange={setRange}
            minDay={inceptionDate}
          />
          <TagPicker
            tags={tagsQ.data ?? []}
            selected={effectiveTag}
            onChange={setTag}
          />
          <BenchmarkPicker selected={benchmarks} onChange={setBenchmarks} />
        </div>
      </header>
      <div className="pc-body">
        {body}
        {/* Heavy basket / cold-window recompute: keep the (stale) chart OR empty
         * state visible and overlay a spinner. Gated on isFetching but not
         * isPending (first load shows the skeleton) and not isError (terminal).
         * With keepPreviousData a tag/range switch never hits isPending, so
         * without this the multi-second wait would look frozen — even when the
         * prior state was the empty message. The fade-in is delayed in CSS, so
         * a fast refetch never flashes. */}
        {navQ.isFetching && !navQ.isPending && !navQ.isError && (
          <div className="pc-loading-overlay" role="status" aria-live="polite">
            <span className="pc-loading-spinner" aria-hidden="true" />
            <span>
              {effectiveTag
                ? t('dashboard.basketComputing')
                : t('dashboard.chartLoading')}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
