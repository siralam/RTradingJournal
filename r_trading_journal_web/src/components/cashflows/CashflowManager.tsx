import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Cashflow, Tag } from '../../types';
import {
  useCashflowsPaginated,
  useDeleteCashflow,
  useBulkDeleteCashflows,
  useUserTimezone,
} from '../../hooks';
import { errorReferenceCode, type CashflowFilter } from '../../utils/api';
import { useDialog } from '../DialogProvider';
import { Card, Segmented, type DateRangeValue } from '../ds';
import { Button } from '../ds-primitives/button';
import { DollarSign, Plus, Search, X } from 'lucide-react';
import { CashflowCard } from '../CashflowCard';
import { CashflowListShimmer } from '../LoadingShimmers';
import { ErrorState } from '../ErrorState';
import { PositionState } from '../positions/PositionState';
import { MobileSortControl } from '../positions/MobileSortControl';
import { DataPagination } from '../DataPagination';
import { presetToDateRange } from '../positions/closedDateRange';
import { CashflowFormDialog } from './CashflowFormDialog';
import { CashflowTable } from './CashflowTable';
import { CashflowsToolbar } from './CashflowsToolbar';
import { BulkActionBar } from '../BulkActionBar';
import { RecurringCashflowManager } from './RecurringCashflowManager';

interface CashflowManagerProps {
  tags: Tag[];
  currency: string;
  openAddDialog?: boolean;
  onAddDialogClose?: () => void;
  isLoading?: boolean;
}

type CashflowSubtab = 'list' | 'recurring';

const EMPTY_RANGE: DateRangeValue = {
  preset: 'all',
  custom: { from: '', to: '' },
};

export function CashflowManager({
  tags,
  currency,
  openAddDialog = false,
  onAddDialogClose,
  isLoading = false,
}: CashflowManagerProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const tz = useUserTimezone() ?? 'UTC';

  const [subtab, setSubtab] = useState<CashflowSubtab>('list');
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingCashflow, setEditingCashflow] = useState<Cashflow | null>(null);
  // Drives the Recurring tab's add dialog from the shared tab-row button.
  const [openAddRecurring, setOpenAddRecurring] = useState(false);

  const deleteMutation = useDeleteCashflow();
  const bulkDeleteMutation = useBulkDeleteCashflows();

  // All filtering / sorting / paging is SERVER-side (cashflow history can grow
  // large) — mirrors the Transactions / Closed Positions lists.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [filter, setFilter] = useState<CashflowFilter>('all');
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

  const paginatedQuery = useCashflowsPaginated(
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
  const cashflows = paginatedQuery.data?.data ?? [];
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

  // No count badge on the Cashflows tab — the list is server-paginated, so a
  // badge would either show one page's length or require an extra count query.

  // The header "+ New → Add Cashflow" quick-add (?action=add) opens the add
  // dialog; make sure we are on the list tab so the new row is visible.
  useEffect(() => {
    if (openAddDialog) {
      setSubtab('list');
      setEditingCashflow(null);
      setIsDialogOpen(true);
    }
  }, [openAddDialog]);

  useEffect(() => {
    if (!isDialogOpen && onAddDialogClose) {
      onAddDialogClose();
    }
  }, [isDialogOpen, onAddDialogClose]);

  const handleOpenAddDialog = () => {
    setEditingCashflow(null);
    setIsDialogOpen(true);
  };

  const handleEditDialog = (cashflow: Cashflow) => {
    setEditingCashflow(cashflow);
    setIsDialogOpen(true);
  };

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: t('cashflows.deleteTitle'),
      message: t('cashflows.deleteMessage'),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });
    if (!confirmed) return;
    // Server-paginated: deleting the only row left on a page > 1 would strand
    // the user on an empty, out-of-range page after the refetch — step back.
    const wasLastRowOnPage =
      page > 1 && cashflows.length === 1 && cashflows[0]?.id === id;
    try {
      await deleteMutation.mutateAsync(id);
      if (wasLastRowOnPage) setPage((p) => Math.max(1, p - 1));
    } catch (error) {
      console.error('Error deleting cashflow:', error);
      dialog.error(t('cashflows.deleteFailed'));
    }
  };

  const handleBulkDelete = async () => {
    const confirmed = await dialog.showDialog({
      title: t('cashflows.bulkDeleteTitle'),
      message: t('cashflows.bulkDeleteMessage', { count: selectedIds.size }),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });
    if (!confirmed) return;
    // If every row on a page > 1 is being removed, step back so the refetch
    // doesn't land on an empty, out-of-range page (same guard as single delete).
    const wasWholePageDeleted =
      page > 1 &&
      cashflows.length > 0 &&
      cashflows.every((cf) => selectedIds.has(cf.id));
    try {
      await bulkDeleteMutation.mutateAsync(Array.from(selectedIds));
      setSelectedIds(new Set());
      if (wasWholePageDeleted) setPage((p) => Math.max(1, p - 1));
    } catch (error) {
      console.error('Error deleting cashflows:', error);
      dialog.error(t('cashflows.bulkDeleteFailed'));
    }
  };

  // A new result set (filter / range / sort / size change) restarts at page 1
  // and clears the selection so a bulk action never targets hidden rows.
  const resetToFirstPage = () => {
    setPage(1);
    setSelectedIds(new Set());
  };
  const handleSubtabChange = (next: CashflowSubtab) => {
    setSubtab(next);
    setSelectedIds(new Set());
    setOpenAddRecurring(false);
  };
  const handleFilterChange = (next: CashflowFilter) => {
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
      <CashflowFormDialog
        isOpen={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        editingCashflow={editingCashflow}
        tags={tags}
        currency={currency}
        onAddSuccess={resetToFirstPage}
      />

      {/* Cashflows / Recurring sub-tabs. No page title (the active nav tab
          already names the page). On mobile the card list has no column headers,
          so the Sort control rides at the right end of this row (list tab only;
          desktop sorts via the table header instead). */}
      <div className="flex items-center gap-3">
        <Segmented<CashflowSubtab>
          aria-label={t('nav.cashflows')}
          value={subtab}
          onChange={handleSubtabChange}
          options={[
            { value: 'list', label: t('cashflows.tabList') },
            { value: 'recurring', label: t('cashflows.tabRecurring') },
          ]}
        />
        {subtab === 'list' && (
          <div className="ml-auto md:hidden">
            <MobileSortControl
              options={[{ value: 'date', label: t('cashflows.dateTime') }]}
              value="date"
              dir={sortDir}
              onSelect={handleSortToggle}
              aria-label={t('cashflows.sortBy')}
            />
          </div>
        )}
        {subtab === 'recurring' && (
          <Button onClick={() => setOpenAddRecurring(true)} className="ml-auto">
            <Plus className="mr-2 h-4 w-4" />
            {t('cashflows.addRecurring')}
          </Button>
        )}
      </div>

      {subtab === 'list' ? (
        <div className="space-y-4 md:space-y-6">
          <CashflowsToolbar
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
            <CashflowListShimmer />
          ) : cashflows.length > 0 ? (
            <>
              <Card flush className="hidden overflow-hidden md:block">
                <div className="overflow-x-auto">
                  <CashflowTable
                    cashflows={cashflows}
                    tags={tags}
                    selectedIds={selectedIds}
                    onToggleSelect={handleToggleSelect}
                    selectAllChecked={
                      cashflows.length > 0 &&
                      cashflows.every((cf) => selectedIds.has(cf.id))
                    }
                    selectAllIndeterminate={
                      selectedIds.size > 0 &&
                      !cashflows.every((cf) => selectedIds.has(cf.id))
                    }
                    onSelectAllChange={(checked) => {
                      if (checked) {
                        setSelectedIds(new Set(cashflows.map((cf) => cf.id)));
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
                {cashflows.map((cashflow) => (
                  <CashflowCard
                    key={cashflow.id}
                    cashflow={cashflow}
                    tags={tags}
                    onEdit={() => handleEditDialog(cashflow)}
                    onDelete={() => handleDelete(cashflow.id)}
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
              title={t('cashflows.noMatchTitle')}
              description={t('cashflows.noMatchDescription')}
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
              icon={<DollarSign className="h-6 w-6" />}
              title={t('cashflows.noRecorded')}
              description={t('cashflows.noRecordedDescription')}
              actions={[
                {
                  label: t('actions.addCashflow'),
                  icon: <Plus className="h-4 w-4" />,
                  onClick: handleOpenAddDialog,
                },
              ]}
            />
          )}
        </div>
      ) : (
        <RecurringCashflowManager
          tags={tags}
          currency={currency}
          openAddDialog={openAddRecurring}
          onAddDialogClose={() => setOpenAddRecurring(false)}
        />
      )}

      <BulkActionBar
        selectedCount={selectedIds.size}
        selectionText={t('cashflows.selectedCount', {
          count: selectedIds.size,
        })}
        onClear={() => setSelectedIds(new Set())}
        onDelete={handleBulkDelete}
        isDeleting={bulkDeleteMutation.isPending}
      />
    </div>
  );
}
