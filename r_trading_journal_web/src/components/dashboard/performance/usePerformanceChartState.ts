import { useEffect, useState } from 'react';
import {
  CHART_TIMEFRAMES,
  type ChartTimeframe,
  type ChartTimeframePreset,
} from './chartWindow';
import { isSupportedBenchmark, MAX_BENCHMARKS } from './benchmarkCatalog';

const RANGE_KEY = 'rp-dash-perf-range';
const BENCHMARKS_KEY = 'rp-dash-perf-benchmarks';
const TAG_KEY = 'rp-dash-perf-tag';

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

function readRange(): ChartRangeState {
  try {
    const raw = localStorage.getItem(RANGE_KEY);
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

function readBenchmarks(): string[] {
  try {
    const raw = localStorage.getItem(BENCHMARKS_KEY);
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
function readTag(): string | null {
  try {
    const raw = localStorage.getItem(TAG_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'string' && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The chart's user-tweakable state — timeframe (+ custom span), the compared
 * benchmarks, and the optional compare-by-tag basket — persisted in
 * localStorage like the KPI cards' XIRR/TWRR picks. Stored values are validated
 * on read (whitelist, day shape, order); anything off falls back to the
 * defaults (YTD, no benchmarks, whole-portfolio).
 */
export function usePerformanceChartState() {
  const [range, setRange] = useState<ChartRangeState>(readRange);
  const [benchmarks, setBenchmarks] = useState<string[]>(readBenchmarks);
  const [tag, setTag] = useState<string | null>(readTag);

  useEffect(() => {
    try {
      localStorage.setItem(RANGE_KEY, JSON.stringify(range));
    } catch {
      // Storage unavailable (private mode) — the pick just won't persist.
    }
  }, [range]);

  useEffect(() => {
    try {
      localStorage.setItem(BENCHMARKS_KEY, JSON.stringify(benchmarks));
    } catch {
      // Storage unavailable (private mode) — the pick just won't persist.
    }
  }, [benchmarks]);

  useEffect(() => {
    try {
      localStorage.setItem(TAG_KEY, JSON.stringify(tag));
    } catch {
      // Storage unavailable (private mode) — the pick just won't persist.
    }
  }, [tag]);

  return { range, setRange, benchmarks, setBenchmarks, tag, setTag };
}
