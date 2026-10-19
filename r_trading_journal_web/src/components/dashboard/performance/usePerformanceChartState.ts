import { useEffect, useState } from 'react';
import {
  CHART_TIMEFRAMES,
  type ChartTimeframe,
  type ChartTimeframePreset,
} from './chartWindow';
import { isSupportedBenchmark } from '@rtj/shared';
import { MAX_BENCHMARKS } from './benchmarkCatalog';
import { useDashboardPrefs, type DashboardPrefStore } from '../dashboardPrefs';

/** The pref-store keys (exported for the front page's fixed preview). */
export const PERF_CHART_PREF_KEYS = {
  range: 'rp-dash-perf-range',
  benchmarks: 'rp-dash-perf-benchmarks',
  tag: 'rp-dash-perf-tag',
} as const;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface ChartRangeState {
  timeframe: ChartTimeframe;
  /** Only meaningful when timeframe === 'CUSTOM'. ISO yyyy-mm-dd. */
  customFrom: string;
  customTo: string;
}

const DEFAULT_RANGE: ChartRangeState = {
  timeframe: 'YTD',
  customFrom: '',
  customTo: '',
};

function readRange(prefs: DashboardPrefStore): ChartRangeState {
  try {
    const raw = prefs.read(PERF_CHART_PREF_KEYS.range);
    if (!raw) return DEFAULT_RANGE;
    const parsed = JSON.parse(raw) as Partial<ChartRangeState>;
    if (
      parsed.timeframe === 'CUSTOM' &&
      typeof parsed.customFrom === 'string' &&
      DAY_RE.test(parsed.customFrom) &&
      typeof parsed.customTo === 'string' &&
      DAY_RE.test(parsed.customTo) &&
      parsed.customFrom <= parsed.customTo
    ) {
      return {
        timeframe: 'CUSTOM',
        customFrom: parsed.customFrom,
        customTo: parsed.customTo,
      };
    }
    if (CHART_TIMEFRAMES.includes(parsed.timeframe as ChartTimeframePreset)) {
      return { ...DEFAULT_RANGE, timeframe: parsed.timeframe! };
    }
    return DEFAULT_RANGE;
  } catch {
    return DEFAULT_RANGE;
  }
}

function readBenchmarks(prefs: DashboardPrefStore): string[] {
  try {
    const raw = prefs.read(PERF_CHART_PREF_KEYS.benchmarks);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is string => typeof s === 'string')
      .filter(isSupportedBenchmark)
      .slice(0, MAX_BENCHMARKS);
  } catch {
    return [];
  }
}

/**
 * The selected tag id (basket comparison) or null (whole portfolio). The id
 * cannot be validated here (the tag list is not known to this hook) — the
 * consuming chart reconciles a stale/deleted id against the live tags and
 * clears it. Stored as a JSON string id, or `null`.
 */
function readTag(prefs: DashboardPrefStore): string | null {
  try {
    const raw = prefs.read(PERF_CHART_PREF_KEYS.tag);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'string' && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The chart's user-tweakable state — timeframe (+ custom span), the compared
 * benchmarks, and the optional compare-by-tag basket — persisted in the
 * dashboard pref store (localStorage in the app) like the KPI cards' XIRR/TWRR picks. Stored values are validated
 * on read (whitelist, day shape, order); anything off falls back to the
 * defaults (YTD, no benchmarks, whole-portfolio).
 */
export function usePerformanceChartState() {
  const prefs = useDashboardPrefs();
  const [range, setRange] = useState<ChartRangeState>(() => readRange(prefs));
  const [benchmarks, setBenchmarks] = useState<string[]>(() =>
    readBenchmarks(prefs),
  );
  const [tag, setTag] = useState<string | null>(() => readTag(prefs));

  useEffect(() => {
    prefs.write(PERF_CHART_PREF_KEYS.range, JSON.stringify(range));
  }, [prefs, range]);

  useEffect(() => {
    prefs.write(PERF_CHART_PREF_KEYS.benchmarks, JSON.stringify(benchmarks));
  }, [prefs, benchmarks]);

  useEffect(() => {
    prefs.write(PERF_CHART_PREF_KEYS.tag, JSON.stringify(tag));
  }, [prefs, tag]);

  return { range, setRange, benchmarks, setBenchmarks, tag, setTag };
}
