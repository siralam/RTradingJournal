import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Transaction, Tag, Position } from '../../types';
import {
  useTransactionsPaginated,
  useDeleteTransaction,
  useBulkDeleteTransactions,
  useUserTimezone,
} from '../../hooks';
import { errorReferenceCode, type TransactionFilter } from '../../utils/api';
import { useDialog } from '../DialogProvider';
import { Card, type DateRangeValue } from '../ds';
import { ArrowLeftRight, Search, X } from 'lucide-react';
import { TransactionCard } from '../TransactionCard';
import { TransactionListShimmer } from '../LoadingShimmers';
import { ErrorState } from '../ErrorState';
import { PositionState } from '../positions/PositionState';
import { MobileSortControl } from '../positions/MobileSortControl';
import { DataPagination } from '../DataPagination';
import { presetToDateRange } from '../positions/closedDateRange';
import { TransactionFormDialog } from './TransactionFormDialog';
import { TransactionTable } from './TransactionTable';
import { TransactionsToolbar } from './TransactionsToolbar';
import { BulkActionBar } from '../BulkActionBar';

interface TransactionManagerProps {
  positions: Position[];
  tags: Tag[];
  isLoading?: boolean;
}

const EMPTY_RANGE: DateRangeValue = {
  preset: 'all',
  custom: { from: '', to: '' },
};

export function TransactionManager({
  positions,
  tags,
  isLoading = false,
}: TransactionManagerProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const tz = useUserTimezone() ?? 'UTC';

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] =
    useState<Transaction | null>(null);

  const deleteMutation = useDeleteTransaction();
  const bulkDeleteMutation = useBulkDeleteTransactions();

  // All filtering / sorting / paging is SERVER-side (a heavy user can have a
  // huge transaction history) — mirrors the Closed Positions list.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [filter, setFilter] = useState<TransactionFilter>('all');
  const [range, setRange] = useState<DateRangeValue>(EMPTY_RANGE);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Search is debounced → query (no request per keystroke). When it settles we
  // also reset to page 1 and clear the selection in the same batch.
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  useEffect(() => {
    const id = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
      setSelectedIds(new Set());
    }, 300);
    return () => clearTimeout(id);
  }, [searchInput]);

  // Date bounds are journal-tz instants (ADR-30); re-resolve if the tz changes.
  const dateBounds = useMemo(
    () => presetToDateRange(range, new Date(), tz),
    [range, tz],
  );

  const paginatedQuery = useTransactionsPaginated(
    {
      page,
      pageSize,
      search: searchQuery || undefined,
      filter,
      sortBy: 'date',
      sortDir,
      dateFrom: dateBounds.dateFrom,
      dateTo: dateBounds.dateTo,
    },
    !isLoading,
  );
  const transactions = paginatedQuery.data?.data ?? [];
  const totalItems = paginatedQuery.data?.pagination.totalItems ?? 0;
  const totalPages = paginatedQuery.data?.pagination.totalPages ?? 0;
  const isListLoading = isLoading || paginatedQuery.isLoading;
  const hasFilters =
    searchQuery !== '' || filter !== 'all' || range.preset !== 'all';
  // Localized "Error · <code>" pill for the error state (mirrors PositionList).
  const errorCode = errorReferenceCode(paginatedQuery.error);
  const errorCodeLabel = errorCode
    ? t('errors.referenceCode', { code: errorCode })
    : undefined;

  // Editing an existing transaction only — adding a transaction is initiated
  // from a position (you must pick a position first), so there is no add entry
  // point on this page.
  const handleEditDialog = (transaction: Transaction) => {
    setEditingTransaction(transaction);
    setIsDialogOpen(true);
  };

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: t('transactions.deleteTitle'),
      message: t('transactions.deleteMessage'),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });
    if (!confirmed) return;
    // Server-paginated: deleting the only row left on a page > 1 would strand
    // the user on an empty, out-of-range page after the refetch — step back.
    const wasLastRowOnPage =
      page > 1 && transactions.length === 1 && transactions[0]?.id === id;
    try {
      await deleteMutation.mutateAsync(id);
      if (wasLastRowOnPage) setPage((p) => Math.max(1, p - 1));
    } catch (error) {
      console.error('Error deleting transaction:', error);
      dialog.error(t('transactions.deleteFailed'));
    }
  };

  const handleBulkDelete = async () => {
    const confirmed = await dialog.showDialog({
      title: t('transactions.bulkDeleteTitle'),
      message: t('transactions.bulkDeleteMessage'),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });
    if (!confirmed) return;
    // If every row on a page > 1 is being removed, step back so the refetch
    // doesn't land on an empty, out-of-range page (same guard as single delete).
    const wasWholePageDeleted =
      page > 1 &&
      transactions.length > 0 &&
      transactions.every((txn) => selectedIds.has(txn.id));
    try {
      await bulkDeleteMutation.mutateAsync(Array.from(selectedIds));
      setSelectedIds(new Set());
      if (wasWholePageDeleted) setPage((p) => Math.max(1, p - 1));
    } catch (error) {
      console.error('Error deleting transactions:', error);
      dialog.error(t('transactions.bulkDeleteFailed'));
    }
  };

  // A new result set (filter / range / sort / size change) restarts at page 1
  // and clears the selection so a bulk action never targets hidden rows.
  const resetToFirstPage = () => {
    setPage(1);
    setSelectedIds(new Set());
  };
  const handleFilterChange = (next: TransactionFilter) => {
    setFilter(next);
    resetToFirstPage();
  };
  const handleRangeChange = (next: DateRangeValue) => {
    setRange(next);
    resetToFirstPage();
  };
  const handleSortToggle = () => {
    setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    resetToFirstPage();
  };
  const handlePageSizeChange = (next: number) => {
    setPageSize(next);
    resetToFirstPage();
  };
  const handleSearchEnter = () => {
    setSearchQuery(searchInput.trim());
    resetToFirstPage();
  };
  const handleClearSearch = () => {
    setSearchInput('');
    setSearchQuery('');
    resetToFirstPage();
  };
  const handleClearAllFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setFilter('all');
    setRange(EMPTY_RANGE);
    resetToFirstPage();
  };

  const handleToggleSelect = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <TransactionFormDialog
        isOpen={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        positions={positions}
        tags={tags}
        editingTransaction={editingTransaction}
        onAddSuccess={resetToFirstPage}
      />

      {/* Mobile-only title + sort. The cards have no column headers, so the
          single date Sort control replaces them; desktop sorts via the Date/time
          table header and has no page title. */}
      <div className="flex items-center justify-between gap-3 md:hidden">
        <h1 className="text-xl font-bold tracking-tight text-fg">
          {t('transactions.title')}
        </h1>
        <MobileSortControl
          options={[{ value: 'date', label: t('transactions.dateTime') }]}
          value="date"
          dir={sortDir}
          onSelect={handleSortToggle}
          aria-label={t('transactions.sortBy')}
        />
      </div>

      <TransactionsToolbar
        searchInput={searchInput}
        onSearchInputChange={setSearchInput}
        onSearchEnter={handleSearchEnter}
        onClearSearch={handleClearSearch}
        filter={filter}
        onFilterChange={handleFilterChange}
        range={range}
        onRangeChange={handleRangeChange}
      />

      {paginatedQuery.isError ? (
        <ErrorState
          onRetry={() => void paginatedQuery.refetch()}
          code={errorCodeLabel}
        />
      ) : isListLoading ? (
        <TransactionListShimmer />
      ) : transactions.length > 0 ? (
        <>
          <Card flush className="hidden overflow-hidden md:block">
            <div className="overflow-x-auto">
              <TransactionTable
                transactions={transactions}
                tags={tags}
                selectedIds={selectedIds}
                onToggleSelect={handleToggleSelect}
                selectAllChecked={
                  transactions.length > 0 &&
                  transactions.every((txn) => selectedIds.has(txn.id))
                }
                selectAllIndeterminate={
                  selectedIds.size > 0 &&
                  !transactions.every((txn) => selectedIds.has(txn.id))
                }
                onSelectAllChange={(checked) => {
                  if (checked) {
                    setSelectedIds(new Set(transactions.map((txn) => txn.id)));
                  } else {
                    setSelectedIds(new Set());
                  }
                }}
                onEdit={handleEditDialog}
                onDelete={handleDelete}
                sortDir={sortDir}
                onSortToggle={handleSortToggle}
              />
            </div>
          </Card>

          <div className="space-y-3 md:hidden">
            {transactions.map((txn) => (
              <TransactionCard
                key={txn.id}
                transaction={txn}
                tags={tags}
                onEdit={() => handleEditDialog(txn)}
                onDelete={() => handleDelete(txn.id)}
              />
            ))}
          </div>

          {totalItems > 0 && (
            <DataPagination
              currentPage={page}
              totalPages={totalPages}
              totalItems={totalItems}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={handlePageSizeChange}
              isLoading={paginatedQuery.isFetching}
            />
          )}
        </>
      ) : hasFilters ? (
        <PositionState
          variant="nomatch"
          icon={<Search className="h-6 w-6" />}
          title={t('transactions.noMatchTitle')}
          description={t('transactions.noMatchDescription')}
          actions={[
            {
              label: t('positions.clearFilters'),
              icon: <X className="h-4 w-4" />,
              onClick: handleClearAllFilters,
              variant: 'ghost',
            },
          ]}
        />
      ) : (
        <PositionState
          variant="empty"
          icon={<ArrowLeftRight className="h-6 w-6" />}
          title={t('transactions.noTransactions')}
          description={t('transactions.noTransactionsDescription')}
        />
      )}

      <BulkActionBar
        selectedCount={selectedIds.size}
        selectionText={t('transactions.selectedCount', {
          count: selectedIds.size,
        })}
        onClear={() => setSelectedIds(new Set())}
        onDelete={handleBulkDelete}
        isDeleting={bulkDeleteMutation.isPending}
      />
    </div>
  );
}
