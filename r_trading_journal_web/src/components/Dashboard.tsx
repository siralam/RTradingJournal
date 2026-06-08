import { useTranslation } from 'react-i18next';
import { Position, PortfolioMetrics, Tag } from '../types';
import { formatCurrency, formatPercent } from '../utils/calculations';
import { Decimal } from '../utils/decimal';
import { Card, CardContent, CardHeader, CardTitle } from './ds-primitives/card';
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  PieChart,
  Wallet,
} from 'lucide-react';
import {
  Tooltip,
  ResponsiveContainer,
  PieChart as RechartsPieChart,
  Pie,
  Cell,
} from 'recharts';
import { TagFilter } from './TagFilter';
import { DashboardShimmer } from './LoadingShimmers';
import { EmptyState } from './EmptyState';

interface DashboardProps {
  metrics: PortfolioMetrics;
  positions: Position[];
  tags: Tag[];
  selectedTags: string[];
  currency: string;
  onToggleTagFilter: (tagId: string) => void;
  onClearTagFilters: () => void;
  isLoading?: boolean;
  onAddPosition?: () => void;
  fxRatesMissing?: boolean;
}

export function Dashboard({
  metrics,
  positions,
  tags,
  selectedTags,
  currency,
  onToggleTagFilter,
  onClearTagFilters,
  isLoading,
  onAddPosition: _onAddPosition,
  fxRatesMissing = false,
}: DashboardProps) {
  const { t } = useTranslation();

  // Show shimmer while loading
  if (isLoading) {
    return <DashboardShimmer />;
  }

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
        </div>
      </div>

      {/* Mobile Filters */}
      {tags.length > 0 && (
        <div className="md:hidden flex items-center gap-2 justify-end">
          <TagFilter
            tags={tags}
            selectedTags={selectedTags}
            onToggleTagFilter={onToggleTagFilter}
            onClearFilters={onClearTagFilters}
          />
        </div>
      )}

      {/* KPI Cards - More compact on mobile */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        {/* NAV */}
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

        {/* P&L since inception: value (excludes deposits/withdrawals) +
            simple return on net contributed capital */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-xs md:text-sm text-gray-600">
              {t('dashboard.pnlSinceInception')}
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
            <p className="text-xs text-gray-500 mt-0.5 md:mt-1">
              {t('dashboard.returnOnCapital')}:{' '}
              <span
                className={
                  metrics.pnlSinceInceptionReturn === null
                    ? 'text-gray-400'
                    : metrics.pnlSinceInceptionReturn.gte(0)
                      ? 'text-green-600'
                      : 'text-red-600'
                }
              >
                {fxRatesMissing || metrics.pnlSinceInceptionReturn === null
                  ? '--'
                  : formatPercent(metrics.pnlSinceInceptionReturn)}
              </span>
            </p>
          </CardContent>
        </Card>

        {/* YTD: P&L value (ΔNAV − net YTD flows) + money-weighted YTD return */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-xs md:text-sm text-gray-600">
              {t('dashboard.ytdPnl', { year: metrics.currentYear })}
            </CardTitle>
            {metrics.ytdPnl.gte(0) ? (
              <TrendingUp className="w-3 h-3 md:w-4 md:h-4 text-green-600" />
            ) : (
              <TrendingDown className="w-3 h-3 md:w-4 md:h-4 text-red-600" />
            )}
          </CardHeader>
          <CardContent>
            <div
              className={`text-base md:text-2xl ${metrics.ytdPnl.gte(0) ? 'text-green-600' : 'text-red-600'}`}
            >
              {fxRatesMissing ? '--' : formatCurrency(metrics.ytdPnl, currency)}
            </div>
            <p className="text-xs text-gray-500 mt-0.5 md:mt-1">
              {t('dashboard.ytdReturn')}:{' '}
              <span
                className={
                  metrics.ytdReturn === null
                    ? 'text-gray-400'
                    : metrics.ytdReturn.gte(0)
                      ? 'text-green-600'
                      : 'text-red-600'
                }
              >
                {fxRatesMissing || metrics.ytdReturn === null
                  ? '--'
                  : formatPercent(metrics.ytdReturn)}
              </span>
            </p>
          </CardContent>
        </Card>

        {/* Exposure: % of NAV is the headline; value + cash supplementary */}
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
                : `${formatPercent(metrics.exposurePercent)} ${t('dashboard.ofNav')}`}
            </div>
            <p className="text-xs text-gray-500 mt-0.5 md:mt-1">
              {fxRatesMissing
                ? '--'
                : `${formatCurrency(metrics.marketExposure, currency)} · ${t('dashboard.cash')}: ${formatCurrency(metrics.cashBalance, currency)}`}
            </p>
          </CardContent>
        </Card>
      </div>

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
                      formatter={(value: number) =>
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
