import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3, RotateCcw } from 'lucide-react';
import { useAdminAiUsage, useResetAdminUserAiUsage } from '../useAdmin';
import { AdminAiUsageRow } from '../types';
import { Button } from '@/components/ds-primitives/button';
import { Badge } from '@/components/ds-primitives/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ds-primitives/select';
import { Card } from '@/components/ds';
import { DataPagination } from '@/components/DataPagination';
import { ErrorState } from '@/components/ErrorState';
import { EmptyState } from '@/components/EmptyState';
import { errorReferenceCode } from '@/utils/api';
import { formatCurrency } from '@/utils/decimal';
import { useDialog } from '@/components/DialogProvider';
import { useMasking } from '@/masking-context';

const DEFAULT_PAGE_SIZE = 25;
const MONTH_CHOICES = 12;

/**
 * The last N UTC calendar months (newest first), starting from the current
 * one. Computed client-side in UTC to match the ledger's periodMonth buckets.
 */
function recentUtcMonths(count: number): string[] {
  const now = new Date();
  let year = now.getUTCFullYear();
  let month = now.getUTCMonth() + 1;
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(`${year}-${String(month).padStart(2, '0')}`);
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
  }
  return out;
}

function reachedCap(row: AdminAiUsageRow): boolean {
  return row.capUsd !== null && row.spentUsd.greaterThanOrEqualTo(row.capUsd);
}

export function AiUsageTab() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const { mask } = useMasking();

  const months = recentUtcMonths(MONTH_CHOICES);
  const currentMonth = months[0];
  const [month, setMonth] = useState(currentMonth);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const usageQuery = useAdminAiUsage({ month, page, pageSize });
  const resetAiUsage = useResetAdminUserAiUsage();

  const isCurrentMonth = month === currentMonth;
  const rows = usageQuery.data?.data ?? [];
  const pagination = usageQuery.data?.pagination;

  const handleReset = async (row: AdminAiUsageRow) => {
    const confirmed = await dialog.confirm(
      t('admin.resetAiUsageConfirm', { user: row.email }),
    );
    if (!confirmed) return;
    try {
      await resetAiUsage.mutateAsync(row.userId);
    } catch {
      dialog.error(t('admin.actionFailed'));
    }
  };

  const capCell = (row: AdminAiUsageRow) =>
    row.capUsd !== null ? (
      mask(formatCurrency(row.capUsd, 'USD'))
    ) : (
      // Past month: the historical cap is unknown — an honest gap, never 0.
      <span className="text-fg-muted" title={t('admin.capUnknownPastMonth')}>
        --
      </span>
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select
          value={month}
          onValueChange={(m) => {
            setMonth(m);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-40" aria-label={t('admin.month')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {months.map((m) => (
              <SelectItem key={m} value={m}>
                {m}
                {m === currentMonth ? ` · ${t('admin.currentMonth')}` : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {usageQuery.data && (
          <div className="text-sm text-fg">
            {t('admin.totalSpent')}{' '}
            <span className="font-semibold">
              {mask(formatCurrency(usageQuery.data.totalSpentUsd, 'USD'))}
            </span>
          </div>
        )}
      </div>

      {usageQuery.isError ? (
        <ErrorState
          onRetry={() => usageQuery.refetch()}
          code={errorReferenceCode(usageQuery.error)}
        />
      ) : usageQuery.isLoading ? (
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
          icon={BarChart3}
          title={t('admin.noUsageTitle')}
          description={t('admin.noUsageDesc')}
        />
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t('admin.colUser')}</th>
                  <th style={{ width: 130 }}>{t('admin.colSpent')}</th>
                  <th style={{ width: 130 }}>{t('admin.colCap')}</th>
                  {isCurrentMonth && (
                    <th
                      style={{ width: 120 }}
                      aria-label={t('common.actions')}
                    />
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.userId}>
                    <td>
                      <div className="font-medium text-fg">{row.name}</div>
                      <div className="text-xs text-fg-muted">{row.email}</div>
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        <span>{mask(formatCurrency(row.spentUsd, 'USD'))}</span>
                        {reachedCap(row) && (
                          <Badge variant="destructive">
                            {t('admin.capReached')}
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td>{capCell(row)}</td>
                    {isCurrentMonth && (
                      <td>
                        <div className="flex justify-end">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleReset(row)}
                            disabled={resetAiUsage.isPending}
                          >
                            <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                            {t('admin.resetAiUsage')}
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-2">
            {rows.map((row) => (
              <Card key={row.userId}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-fg truncate">
                      {row.name}
                    </div>
                    <div className="text-xs text-fg-muted truncate">
                      {row.email}
                    </div>
                  </div>
                  {reachedCap(row) && (
                    <Badge variant="destructive" className="shrink-0">
                      {t('admin.capReached')}
                    </Badge>
                  )}
                </div>
                <div className="mt-2 flex items-center justify-between gap-3 text-sm">
                  <span>
                    {t('admin.spentOf', {
                      spent: mask(formatCurrency(row.spentUsd, 'USD')),
                    })}{' '}
                    {capCell(row)}
                  </span>
                  {isCurrentMonth && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleReset(row)}
                      disabled={resetAiUsage.isPending}
                    >
                      <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                      {t('admin.resetAiUsage')}
                    </Button>
                  )}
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
              isLoading={usageQuery.isFetching}
            />
          )}
        </>
      )}
    </div>
  );
}
