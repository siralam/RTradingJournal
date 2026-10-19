import { useEffect, useMemo, useRef, useState } from 'react';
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
import {
  useBasketHistory,
  useBenchmarkHistory,
  useNavHistory,
  useTags,
} from '../../../hooks';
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
  basketPeriodReturn,
  benchmarkPeriodReturn,
  buildPerformanceSeries,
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
  /**
   * Show the tooltip on this day (`YYYY-MM-DD`) as if the pointer were
   * resting there. Only the front page's pictures use it: they cannot be
   * hovered, so they show one day's details this way. A day that is not on
   * the chart shows no tooltip.
   */
  pinnedTooltipDate?: string;
  /**
   * Put the tooltip's top at the top of the chart, instead of next to the
   * pointer. This applies to every tooltip (hover and touch too), so it
   * suits a chart nobody can hover: the front page's pictures use it, so a
   * tall pinned tooltip hangs less far below the chart.
   */
  tooltipAtTop?: boolean;
}

/** One x-axis datum: numeric mirrors for Recharts + the Decimal row for the
 * tooltip. Benchmark values are namespaced `${symbol}_pct` (spec parity) so a
 * series key can never clobber `date`/`row`/`portfolioPct`. */
interface ChartDatum {
  date: string;
  row: PerformanceChartRow;
  portfolioPct: number;
  /** The tag-basket line; `null` = no basket value that day (bridged). */
  basketPct: number | null;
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
 * benchmark lines are total returns from the backfilled store (ADR-47). A
 * picked tag ADDS its basket line beside the portfolio line (ADR-46), so the
 * two can be compared. Timeframe, benchmark and tag picks persist in
 * localStorage.
 */
export function PerformanceChartCard({
  currentYear,
  inceptionDate,
  currency,
  liveNav,
  pinnedTooltipDate,
  tooltipAtTop = false,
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

  const chartWindow = useMemo(
    () =>
      resolveChartWindow(range.timeframe, {
        currentYear,
        customFrom: range.customFrom,
        customTo: range.customTo,
      }),
    [range, currentYear],
  );

  // The portfolio line is always drawn; a picked tag ADDS its basket line
  // (a heavier server recompute, fetched separately so the portfolio line
  // never waits for it).
  const navQ = useNavHistory(chartWindow.from, chartWindow.to);
  const basketQ = useBasketHistory(
    chartWindow.from,
    chartWindow.to,
    effectiveTag,
  );
  // Pre-window buffer so the % re-base can anchor on the nearest-prior close
  // at the window start (weekends/holidays).
  const benchQ = useBenchmarkHistory(
    benchmarks,
    shiftDay(chartWindow.from, -BENCHMARK_BASELINE_BUFFER_DAYS),
    chartWindow.to,
  );

  // The basket line needs a resolved tag (its name + colour) and data for THIS
  // tag (`useBasketHistory` never hands back another tag's series). A failed
  // (re)fetch hides the line: React Query keeps the last good data on error,
  // and drawing it while the chip says "Unavailable" would contradict itself.
  const basketPoints =
    activeTag !== null && basketQ.data !== undefined && !basketQ.isError
      ? basketQ.data.data
      : null;

  const rows = useMemo(() => {
    const navData = navQ.data?.data ?? [];
    const today = todayUtcDay();
    // The basket's TODAY row is dropped: it values held positions at the last
    // settled close, so a buy made today would be measured against yesterday's
    // close — a made-up day P&L. The portfolio line gets the live NAV instead
    // (`withLiveTerminal`); there is no live value for a basket.
    const basket = (basketPoints ?? []).filter((p) => p.date !== today);
    return buildPerformanceSeries(
      withLiveTerminal(navData, today, liveNav),
      benchQ.data ?? [],
      basket,
    );
  }, [navQ.data, benchQ.data, liveNav, basketPoints]);

  // Recharts boundary — Decimals become numbers here, the Decimal row rides
  // along for the tooltip.
  const data = useMemo<ChartDatum[]>(
    () =>
      rows.map((row) => {
        const datum: ChartDatum = {
          date: row.date,
          row,
          portfolioPct: row.portfolioPct.toNumber(),
          basketPct: row.basket?.pct.toNumber() ?? null,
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
      if (d.basketPct !== null) values.push(d.basketPct);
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

  // Recharts crashes when told to show a tooltip before the chart has a
  // size (it has no points to place it on yet), so the pin waits for one.
  // Recharts also shows the pinned day only when the chart first appears:
  // after a size change it picks the day under the last mouse position,
  // which for a picture nobody hovered is the left edge (the first day).
  // So a pinned chart is drawn again, fresh, for each new size. Only a
  // pinned chart keeps the size itself; the app's charts only note that
  // there is one, so resizing does not re-render them each time.
  const [chartSize, setChartSize] = useState<string | null>(null);
  const pinnedIndex =
    pinnedTooltipDate === undefined || chartSize === null
      ? -1
      : data.findIndex((d) => d.date === pinnedTooltipDate);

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

  const legendItems: Array<{
    id: string;
    label: string;
    color: string;
    pct: Decimal | null;
    /** Replaces the % with a short note (the basket request failed). */
    note?: string;
    onRemove?: () => void;
    removeLabel?: string;
  }> = [
    {
      id: 'portfolio',
      label: t('dashboard.myPortfolio'),
      color: PORTFOLIO_COLOR,
      pct: portfolioPeriodReturn(rows),
    },
    ...(activeTag
      ? [
          {
            id: 'basket',
            label: activeTag.name,
            color: activeTag.color,
            pct: basketPeriodReturn(rows),
            // A failed basket keeps the portfolio chart; only this chip says so.
            note: basketQ.isError
              ? t('dashboard.basketUnavailable')
              : undefined,
            onRemove: () => setTag(null),
            removeLabel: t('dashboard.removeTagCompare'),
          },
        ]
      : []),
    ...benchmarks.map((symbol, i) => ({
      id: symbol,
      label: symbol,
      color: BENCHMARK_SLOT_COLORS[i],
      pct: benchmarkPeriodReturn(rows, symbol),
      onRemove: () => setBenchmarks(benchmarks.filter((s) => s !== symbol)),
      removeLabel: t('dashboard.removeBenchmark', { symbol }),
    })),
  ];

  const basketLoading =
    activeTag !== null && basketQ.isFetching && !basketQ.isError;

  const tooltipBasket = activeTag
    ? { name: activeTag.name, color: activeTag.color }
    : null;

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
      <span>{t('dashboard.chartEmpty')}</span>
      {pending.length > 0 && (
        <span className="pc-empty-sub">{t('dashboard.chartPending')}</span>
      )}
    </div>
  ) : (
    <div className="pc-canvas">
      <div className="pc-canvas-inner" ref={setTouchHost}>
        <ResponsiveContainer
          width="100%"
          height="100%"
          onResize={(width, height) =>
            setChartSize(
              width > 0 && height > 0
                ? pinnedTooltipDate === undefined
                  ? 'sized'
                  : `${width}x${height}`
                : null,
            )
          }
        >
          <LineChart
            key={pinnedTooltipDate === undefined ? undefined : chartSize}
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
                  basket={tooltipBasket}
                />
              }
              wrapperStyle={{ outline: 'none' }}
              isAnimationActive={false}
              allowEscapeViewBox={{ x: false, y: true }}
              offset={14}
              defaultIndex={pinnedIndex >= 0 ? pinnedIndex : undefined}
              position={tooltipAtTop ? { y: 0 } : undefined}
            />

            {/* Benchmarks first (drawn under), then the tag basket, portfolio
             * last (on top). */}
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
            {activeTag && (
              <Line
                type="monotone"
                dataKey="basketPct"
                stroke={activeTag.color}
                strokeWidth={2}
                dot={false}
                // Bridge a basket gap day (the chaining already spans it).
                connectNulls
                activeDot={{
                  r: 4,
                  strokeWidth: 2,
                  stroke: CHART_DOT_RING_COLOR,
                  fill: activeTag.color,
                }}
                isAnimationActive={false}
              />
            )}
            <Line
              type="monotone"
              dataKey="portfolioPct"
              stroke={PORTFOLIO_COLOR}
              strokeWidth={2.25}
              dot={false}
              activeDot={{
                r: 5,
                strokeWidth: 2.5,
                stroke: CHART_DOT_RING_COLOR,
                fill: PORTFOLIO_COLOR,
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
              // The portfolio and the tag basket are the chart's two main
              // (full-weight) lines; benchmarks are the faint ones.
              className={`pc-legend-item${
                item.id === 'portfolio' || item.id === 'basket'
                  ? ' is-main'
                  : ''
              }`}
              style={{ '--_color': item.color } as CSSProperties}
            >
              <span className="pc-legend-swatch" />
              <span className="pc-legend-label">{item.label}</span>
              {item.note !== undefined ? (
                <span className="pc-legend-pct">{item.note}</span>
              ) : (
                <span className={`pc-legend-pct ${legendTone(item.pct)}`}>
                  {legendPct(item.pct)}
                </span>
              )}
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
         * state visible and overlay a spinner. Not while the portfolio query
         * is on its first load (the skeleton shows) or has failed (terminal).
         * With keepPreviousData a range switch never hits isPending, and a tag
         * switch leaves the portfolio chart on screen while the basket loads,
         * so without this the multi-second wait would look frozen. The fade-in
         * is delayed in CSS, so a fast refetch never flashes. */}
        {!navQ.isPending &&
          !navQ.isError &&
          (navQ.isFetching || basketLoading) && (
            <div
              className="pc-loading-overlay"
              role="status"
              aria-live="polite"
            >
              <span className="pc-loading-spinner" aria-hidden="true" />
              <span>
                {basketLoading
                  ? t('dashboard.basketComputing')
                  : t('dashboard.chartLoading')}
              </span>
            </div>
          )}
      </div>
    </div>
  );
}
