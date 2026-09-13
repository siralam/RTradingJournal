import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity } from 'lucide-react';
import { useAdminUnreconciledCloses } from '../useAdmin';
import type { AdminUnreconciledClose } from '../types';
import { Badge } from '@/components/ds-primitives/badge';
import { Card } from '@/components/ds';
import { DataPagination } from '@/components/DataPagination';
import { ErrorState } from '@/components/ErrorState';
import { EmptyState } from '@/components/EmptyState';
import { errorReferenceCode } from '@/utils/api';
import { formatPriceCompact } from '@/utils/calculations/numberDisplay';
import { keepVisible } from '@/utils/masking';

const DEFAULT_PAGE_SIZE = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days from the trading day's UTC midnight to `now`. */
function daysWaiting(date: string, now: number): number {
  return Math.floor((now - Date.parse(`${date}T00:00:00.000Z`)) / DAY_MS);
}

/**
 * Symbols whose provider never sent a settled close (ADR-76). Read-only: the
 * rows are facts about the data provider, and a row leaves the list by itself
 * when the real close arrives, so there is nothing to act on here.
 */
export function DataHealthTab() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const query = useAdminUnreconciledCloses({ page, pageSize });
  const rows = query.data?.data ?? [];
  const pagination = query.data?.pagination;
  // Rows leave this list by themselves (the real close arrives), so a later
  // page can become empty while earlier pages still have rows. Move back to
  // the last real page instead of showing "no problem symbols".
  if (
    pagination &&
    pagination.page === page &&
    rows.length === 0 &&
    pagination.totalItems > 0 &&
    page > pagination.totalPages
  ) {
    setPage(pagination.totalPages);
  }
  const days = query.data?.thresholdDays;
  // Measured from when the list was fetched (not re-read on every render), so
  // the number always describes the data on screen.
  const now = query.dataUpdatedAt;

  // The price is public market data, not a portfolio amount (masking policy).
  const price = (row: AdminUnreconciledClose) =>
    `${keepVisible(formatPriceCompact(row.close))} ${row.currency}`;

  const symbol = (row: AdminUnreconciledClose) => (
    <div className="flex items-center gap-2 min-w-0">
      <span className="font-medium text-fg truncate">{row.ticker}</span>
      {row.isBenchmark && (
        <Badge variant="secondary" className="shrink-0">
          {t('admin.benchmarkBadge')}
        </Badge>
      )}
    </div>
  );

  return (
    <div className="space-y-3">
      {days !== undefined && (
        <p className="text-sm text-fg-muted max-w-3xl">
          {t('admin.dataHealthIntro', { days })}
        </p>
      )}

      {query.isError ? (
        <ErrorState
          onRetry={() => query.refetch()}
          code={errorReferenceCode(query.error)}
        />
      ) : query.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }, (_, i) => (
            <div
              key={i}
              className="h-12 rounded-lg bg-surface-sunken animate-pulse"
            />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Activity}
          title={t('admin.noDataHealthIssuesTitle')}
          description={t('admin.noDataHealthIssuesDesc', { days })}
        />
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t('admin.colSymbol')}</th>
                  <th style={{ width: 140 }}>{t('admin.colTradingDay')}</th>
                  <th style={{ width: 180 }}>{t('admin.colOurPrice')}</th>
                  <th style={{ width: 120 }}>{t('admin.colWaiting')}</th>
                  <th style={{ width: 110 }}>{t('admin.colPositions')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={`${row.ticker}@${row.date}`}>
                    <td>{symbol(row)}</td>
                    <td className="tabular-nums">{row.date}</td>
                    <td className="tabular-nums">{price(row)}</td>
                    <td className="tabular-nums">
                      {t('admin.waitingDays', {
                        count: daysWaiting(row.date, now),
                      })}
                    </td>
                    <td className="tabular-nums">{row.positionCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-2">
            {rows.map((row) => (
              <Card key={`${row.ticker}@${row.date}`}>
                <div className="flex items-start justify-between gap-3">
                  {symbol(row)}
                  <span className="text-sm text-fg-muted shrink-0 tabular-nums">
                    {row.date}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                  <span className="tabular-nums">{price(row)}</span>
                  <span className="text-fg-muted">
                    {t('admin.waitingDays', {
                      count: daysWaiting(row.date, now),
                    })}
                    {' · '}
                    {t('admin.positionsCount', { count: row.positionCount })}
                  </span>
                </div>
              </Card>
            ))}
          </div>

          {pagination && (
            <DataPagination
              currentPage={pagination.page}
              totalPages={pagination.totalPages}
              totalItems={pagination.totalItems}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
              isLoading={query.isFetching}
            />
          )}
        </>
      )}
    </div>
  );
}
