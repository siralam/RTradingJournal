import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Position, PortfolioMetrics, DateFilter, Tag } from '../types';
import { formatCurrency, formatPercent } from '../utils/calculations';
import { Decimal } from '../utils/decimal';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';
import { Button } from './ui/button';
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  PieChart,
  Wallet,
  Filter,
} from 'lucide-react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  PieChart as RechartsPieChart,
  Pie,
  Cell,
} from 'recharts';
import { Badge } from './ui/badge';
import { TagFilter } from './TagFilter';
import { DashboardShimmer } from './LoadingShimmers';
import { EmptyState } from './EmptyState';

interface DashboardProps {
  metrics: PortfolioMetrics;
  positions: Position[];
  dateFilter: DateFilter;
  onDateFilterChange: (filter: DateFilter) => void;
  tags: Tag[];
  selectedTags: string[];
  currency: string;
  onToggleTagFilter: (tagId: string) => void;
  onClearTagFilters: () => void;
  isLoading?: boolean;
  onAddPosition?: () => void;
  fxRatesMissing?: boolean;
}

const BENCHMARK_OPTIONS = [
  { value: 'SPY', labelKey: 'benchmark.sp500' },
  { value: 'QQQ', labelKey: 'benchmark.nasdaq' },
  { value: 'DIA', labelKey: 'benchmark.dowJones' },
];

const COLORS = [
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#f59e0b',
  '#10b981',
  '#06b6d4',
  '#6366f1',
];

export function Dashboard({
  metrics,
  positions,
  dateFilter,
  onDateFilterChange,
  tags,
  selectedTags,
  currency,
  onToggleTagFilter,
  onClearTagFilters,
  isLoading,
  onAddPosition,
  fxRatesMissing = false,
}: DashboardProps) {
  const { t } = useTranslation();
  const [selectedBenchmark, setSelectedBenchmark] = useState('SPY');

  // Show shimmer while loading
  if (isLoading) {
    return <DashboardShimmer />;
  }

  // Mock performance data (in production, this would be calculated from historical data)
  const performanceData = [
    { date: '2024-10', portfolio: 0, benchmark: 0 },
    { date: '2024-11', portfolio: 2.5, benchmark: 1.8 },
    { date: '2024-12', portfolio: 5.2, benchmark: 3.5 },
    { date: '2025-01', portfolio: 7.8, benchmark: 5.2 },
    { date: '2025-02', portfolio: metrics.twrr.toNumber(), benchmark: 6.8 },
  ];

  // Calculate exposure by tag (using base-currency values for correct cross-currency aggregation)
  const exposureByTag = tags
    .map((tag) => {
      const tagPositions = positions.filter(
        (p) => p.isOpen && p.tags.includes(tag.id),
      );
      const value = tagPositions.reduce(
        (sum, p) => sum.plus(p.marketValueInBase),
        new Decimal(0),
      );

      return {
        name: tag.name,
        value: value.toNumber(),
        color: tag.color,
      };
    })
    .filter((item) => item.value > 0);

  // Add untagged positions
  const untaggedPositions = positions.filter(
    (p) => p.isOpen && (!p.tags || p.tags.length === 0),
  );
  const untaggedValue = untaggedPositions.reduce(
    (sum, p) => sum.plus(p.marketValueInBase),
    new Decimal(0),
  );

  if (untaggedValue.gt(0)) {
    exposureByTag.push({
      name: t('tags.untagged'),
      value: untaggedValue.toNumber(),
      color: '#94a3b8',
    });
  }

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Header - Desktop Only */}
      <div className="hidden md:flex flex-row justify-between items-center gap-3">
        <div>
          <h2 className="text-gray-900 text-2xl">{t('dashboard.title')}</h2>
          <p className="text-gray-600 mt-1 text-sm">
            {t('dashboard.description')}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {/* Tag Filter */}
          {tags.length > 0 && (
            <TagFilter
              tags={tags}
              selectedTags={selectedTags}
              onToggleTagFilter={onToggleTagFilter}
              onClearFilters={onClearTagFilters}
            />
          )}

          {/* Time Filter */}
          <Select
            value={dateFilter}
            onValueChange={(v) => onDateFilterChange(v as DateFilter)}
          >
            <SelectTrigger className="w-32 h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1M">{t('dateFilter.1M')}</SelectItem>
              <SelectItem value="6M">{t('dateFilter.6M')}</SelectItem>
              <SelectItem value="YTD">{t('dateFilter.YTD')}</SelectItem>
              <SelectItem value="1Y">{t('dateFilter.1Y')}</SelectItem>
              <SelectItem value="ALL">{t('dateFilter.ALL')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Mobile Filters */}
      <div className="md:hidden flex items-center gap-2 justify-end">
        {tags.length > 0 && (
          <TagFilter
            tags={tags}
            selectedTags={selectedTags}
            onToggleTagFilter={onToggleTagFilter}
            onClearFilters={onClearTagFilters}
          />
        )}

        <Select
          value={dateFilter}
          onValueChange={(v) => onDateFilterChange(v as DateFilter)}
        >
          <SelectTrigger className="w-24 h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="1M">1M</SelectItem>
            <SelectItem value="6M">6M</SelectItem>
            <SelectItem value="YTD">{t('dateFilter.YTD')}</SelectItem>
            <SelectItem value="1Y">1Y</SelectItem>
            <SelectItem value="ALL">{t('common.all')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* KPI Cards - More compact on mobile */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-xs md:text-sm text-gray-600">
              {t('dashboard.nav')}
            </CardTitle>
            <DollarSign className="w-3 h-3 md:w-4 md:h-4 text-gray-500" />
          </CardHeader>
          <CardContent>
            <div className="text-base md:text-2xl text-gray-900">
              {fxRatesMissing ? '--' : formatCurrency(metrics.nav, currency)}
            </div>
            <p className="text-xs text-gray-500 mt-0.5 md:mt-1 hidden sm:block">
              {t('dashboard.totalValue')}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-xs md:text-sm text-gray-600">
              {t('dashboard.pnl')}
            </CardTitle>
            {metrics.totalPnl.gte(0) ? (
              <TrendingUp className="w-3 h-3 md:w-4 md:h-4 text-green-600" />
            ) : (
              <TrendingDown className="w-3 h-3 md:w-4 md:h-4 text-red-600" />
            )}
          </CardHeader>
          <CardContent>
            <div
              className={`text-base md:text-2xl ${metrics.totalPnl.gte(0) ? 'text-green-600' : 'text-red-600'}`}
            >
              {fxRatesMissing
                ? '--'
                : formatCurrency(metrics.totalPnl, currency)}
            </div>
            <p className="text-xs text-gray-500 mt-0.5 md:mt-1 hidden sm:block">
              {t('dashboard.totalGainLoss')}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-xs md:text-sm text-gray-600">
              {t('dashboard.twrr')}
            </CardTitle>
            {metrics.twrr.gte(0) ? (
              <TrendingUp className="w-3 h-3 md:w-4 md:h-4 text-green-600" />
            ) : (
              <TrendingDown className="w-3 h-3 md:w-4 md:h-4 text-red-600" />
            )}
          </CardHeader>
          <CardContent>
            <div
              className={`text-base md:text-2xl ${metrics.twrr.gte(0) ? 'text-green-600' : 'text-red-600'}`}
            >
              {fxRatesMissing ? '--' : formatPercent(metrics.twrr)}
            </div>
            <p className="text-xs text-gray-500 mt-0.5 md:mt-1 hidden sm:block">
              {t('dashboard.returnRate')}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-xs md:text-sm text-gray-600">
              {t('dashboard.exposure')}
            </CardTitle>
            <Wallet className="w-3 h-3 md:w-4 md:h-4 text-gray-500" />
          </CardHeader>
          <CardContent>
            <div className="text-base md:text-2xl text-gray-900">
              {fxRatesMissing
                ? '--'
                : formatCurrency(metrics.marketExposure, currency)}
            </div>
            <p className="text-xs text-gray-500 mt-0.5 md:mt-1">
              {t('dashboard.cash')}:{' '}
              {fxRatesMissing
                ? '--'
                : formatCurrency(metrics.cashBalance, currency)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Performance Chart */}
      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <CardTitle>{t('dashboard.performanceVsBenchmark')}</CardTitle>
            <Select
              value={selectedBenchmark}
              onValueChange={setSelectedBenchmark}
            >
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BENCHMARK_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {t(opt.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={performanceData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="date" />
              <YAxis tickFormatter={(value) => `${value}%`} />
              <Tooltip formatter={(value: any) => `${value.toFixed(2)}%`} />
              <Legend />
              <Line
                type="monotone"
                dataKey="portfolio"
                stroke="#3b82f6"
                strokeWidth={2}
                name={t('dashboard.portfolio')}
                dot={{ r: 4 }}
              />
              <Line
                type="monotone"
                dataKey="benchmark"
                stroke="#94a3b8"
                strokeWidth={2}
                name={selectedBenchmark}
                dot={{ r: 4 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      {/* Exposure by Tag */}
      <Card>
        <CardHeader>
          <CardTitle>{t('dashboard.exposureByTag')}</CardTitle>
        </CardHeader>
        <CardContent>
          {exposureByTag.length > 0 ? (
            <div className="flex flex-col md:flex-row items-center gap-8">
              <div className="w-full md:w-1/2">
                <ResponsiveContainer width="100%" height={300}>
                  <RechartsPieChart>
                    <Pie
                      data={exposureByTag}
                      cx="50%"
                      cy="50%"
                      labelLine={false}
                      label={({ name, percent }) =>
                        `${name} (${(percent * 100).toFixed(1)}%)`
                      }
                      outerRadius={80}
                      fill="#8884d8"
                      dataKey="value"
                    >
                      {exposureByTag.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value: any) =>
                        formatCurrency(value, currency)
                      }
                    />
                  </RechartsPieChart>
                </ResponsiveContainer>
              </div>
              <div className="w-full md:w-1/2">
                <div className="space-y-3">
                  {exposureByTag.map((item, index) => (
                    <div
                      key={index}
                      className="flex items-center justify-between"
                    >
                      <div className="flex items-center gap-2">
                        <div
                          className="w-4 h-4 rounded"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="text-gray-700">{item.name}</span>
                      </div>
                      <div className="text-right">
                        <div className="text-gray-900">
                          {formatCurrency(item.value, currency)}
                        </div>
                        <div className="text-xs text-gray-500">
                          {metrics.nav.gt(0)
                            ? new Decimal(item.value)
                                .div(metrics.nav)
                                .times(100)
                                .toFixed(1)
                            : '0.0'}
                          % {t('dashboard.ofNav')}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <EmptyState
              icon={PieChart}
              title={t('dashboard.noPositions')}
              description={t('dashboard.addTransactionsToSeeExposure')}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
