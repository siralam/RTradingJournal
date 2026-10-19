import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { FXConversion, Tag } from '../../types';
import {
  useFXConversionsPaginated,
  useDeleteFXConversion,
  useBulkDeleteFXConversions,
  useUserTimezone,
} from '../../hooks';
import { errorReferenceCode } from '../../utils/api';
import { useDialog } from '../DialogProvider';
import { Card, Segmented, type DateRangeValue } from '../ds';
import { Button } from '../ds-primitives/button';
import { ArrowRightLeft, Plus, Search, X } from 'lucide-react';
import { FXConversionListShimmer } from '../LoadingShimmers';
import { ErrorState } from '../ErrorState';
import { PositionState } from '../positions/PositionState';
import { MobileSortControl } from '../positions/MobileSortControl';
import { DataPagination } from '../DataPagination';
import { presetToDateRange } from '../positions/closedDateRange';
import { FXConversionFormDialog } from './FXConversionFormDialog';
import { FXConversionTable } from './FXConversionTable';
import { FXConversionCard } from './FXConversionCard';
import { FXConversionsToolbar, ALL_CURRENCIES } from './FXConversionsToolbar';
import { BulkActionBar } from '../BulkActionBar';
import { RecurringFXConversionManager } from './RecurringFXConversionManager';

interface FXConversionManagerProps {
  tags: Tag[];
  currency: string;
  openAddDialog?: boolean;
  onAddDialogClose?: () => void;
  isLoading?: boolean;
}

type FXSubtab = 'list' | 'recurring';

const EMPTY_RANGE: DateRangeValue = {
  preset: 'all',
  custom: { from: '', to: '' },
};

export function FXConversionManager({
  tags,
  currency,
  openAddDialog = false,
  onAddDialogClose,
  isLoading = false,
}: FXConversionManagerProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const tz = useUserTimezone() ?? 'UTC';

  const [subtab, setSubtab] = useState<FXSubtab>('list');
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingFXConversion, setEditingFXConversion] =
    useState<FXConversion | null>(null);
  // Drives the Recurring tab's add dialog from the shared tab-row button.
  const [openAddRecurring, setOpenAddRecurring] = useState(false);

  const deleteMutation = useDeleteFXConversion();
  const bulkDeleteMutation = useBulkDeleteFXConversions();

  // All filtering / sorting / paging is SERVER-side (FX history can grow large)
  // — mirrors the Cashflows / Transactions / Closed Positions lists.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  // `currencyFilter` (not `currency`) so it does not shadow the base-currency
  // prop the form dialogs need. `'all'` = no restriction.
  const [currencyFilter, setCurrencyFilter] = useState<string>(ALL_CURRENCIES);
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

  const paginatedQuery = useFXConversionsPaginated(
    {
      page,
      pageSize,
      search: searchQuery || undefined,
      currency: currencyFilter !== ALL_CURRENCIES ? currencyFilter : undefined,
      sortBy: 'date',
      sortDir,
      dateFrom: dateBounds.dateFrom,
      dateTo: dateBounds.dateTo,
    },
    !isLoading,
  );
  const fxConversions = paginatedQuery.data?.data ?? [];
  const totalItems = paginatedQuery.data?.pagination.totalItems ?? 0;
  const totalPages = paginatedQuery.data?.pagination.totalPages ?? 0;
  const isListLoading = isLoading || paginatedQuery.isLoading;
  const hasFilters =
    searchQuery !== '' ||
    currencyFilter !== ALL_CURRENCIES ||
    range.preset !== 'all';
  // Localized "Error · <code>" pill for the error state (mirrors PositionList).
  const errorCode = errorReferenceCode(paginatedQuery.error);
  const errorCodeLabel = errorCode
    ? t('errors.referenceCode', { code: errorCode })
    : undefined;

  // The header "+ New → Add FX Conversion" quick-add (?action=add) opens the add
  // dialog; make sure we are on the list tab so the new row is visible.
  useEffect(() => {
    if (openAddDialog) {
      setSubtab('list');
      setEditingFXConversion(null);
      setIsDialogOpen(true);
    }
  }, [openAddDialog]);

  useEffect(() => {
    if (!isDialogOpen && onAddDialogClose) {
      onAddDialogClose();
    }
  }, [isDialogOpen, onAddDialogClose]);

  const handleOpenAddDialog = () => {
    setEditingFXConversion(null);
    setIsDialogOpen(true);
  };

  const handleEditDialog = (fxConversion: FXConversion) => {
    setEditingFXConversion(fxConversion);
    setIsDialogOpen(true);
  };

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: t('fxConversions.deleteTitle'),
      message: t('fxConversions.deleteMessage'),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });
    if (!confirmed) return;
    // Server-paginated: deleting the only row left on a page > 1 would strand
    // the user on an empty, out-of-range page after the refetch — step back.
    const wasLastRowOnPage =
      page > 1 && fxConversions.length === 1 && fxConversions[0]?.id === id;
    try {
      await deleteMutation.mutateAsync(id);
      if (wasLastRowOnPage) setPage((p) => Math.max(1, p - 1));
    } catch (error) {
      console.error('Error deleting FX conversion:', error);
      dialog.error(t('fxConversions.deleteFailed'));
    }
  };

  const handleBulkDelete = async () => {
    const confirmed = await dialog.showDialog({
      title: t('fxConversions.bulkDeleteTitle'),
      message: t('fxConversions.bulkDeleteMessage', {
        count: selectedIds.size,
      }),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });
    if (!confirmed) return;
    // If every row on a page > 1 is being removed, step back so the refetch
    // doesn't land on an empty, out-of-range page (same guard as single delete).
    const wasWholePageDeleted =
      page > 1 &&
      fxConversions.length > 0 &&
      fxConversions.every((fx) => selectedIds.has(fx.id));
    try {
      await bulkDeleteMutation.mutateAsync(Array.from(selectedIds));
      setSelectedIds(new Set());
      if (wasWholePageDeleted) setPage((p) => Math.max(1, p - 1));
    } catch (error) {
      console.error('Error deleting FX conversions:', error);
      dialog.error(t('fxConversions.bulkDeleteFailed'));
    }
  };

  // A new result set (filter / range / sort / size change) restarts at page 1
  // and clears the selection so a bulk action never targets hidden rows.
  const resetToFirstPage = () => {
    setPage(1);
    setSelectedIds(new Set());
  };
  const handleSubtabChange = (next: FXSubtab) => {
    setSubtab(next);
    setSelectedIds(new Set());
    setOpenAddRecurring(false);
  };
  const handleCurrencyChange = (next: string) => {
    setCurrencyFilter(next);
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
    setCurrencyFilter(ALL_CURRENCIES);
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
      <FXConversionFormDialog
        isOpen={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        editingFXConversion={editingFXConversion}
        tags={tags}
        currency={currency}
        onAddSuccess={resetToFirstPage}
      />

      {/* FX Conversions / Recurring sub-tabs. No page title (the active nav tab
          already names the page). On mobile the card list has no column headers,
          so the Sort control rides at the right end of this row (list tab only;
          desktop sorts via the table header instead). */}
      <div className="flex items-center gap-3">
        <Segmented<FXSubtab>
          aria-label={t('nav.fxConversions')}
          value={subtab}
          onChange={handleSubtabChange}
          options={[
            { value: 'list', label: t('fxConversions.tabList') },
            { value: 'recurring', label: t('fxConversions.tabRecurring') },
          ]}
        />
        {subtab === 'list' && (
          <div className="ml-auto md:hidden">
            <MobileSortControl
              options={[{ value: 'date', label: t('common.dateTime') }]}
              value="date"
              dir={sortDir}
              onSelect={handleSortToggle}
              aria-label={t('fxConversions.sortBy')}
            />
          </div>
        )}
        {subtab === 'recurring' && (
          <Button onClick={() => setOpenAddRecurring(true)} className="ml-auto">
            <Plus className="mr-2 h-4 w-4" />
            {t('fxConversions.addRecurring')}
          </Button>
        )}
      </div>

      {subtab === 'list' ? (
        <div className="space-y-4 md:space-y-6">
          <FXConversionsToolbar
            searchInput={searchInput}
            onSearchInputChange={setSearchInput}
            onSearchEnter={handleSearchEnter}
            onClearSearch={handleClearSearch}
            currency={currencyFilter}
            onCurrencyChange={handleCurrencyChange}
            range={range}
            onRangeChange={handleRangeChange}
          />

          {paginatedQuery.isError ? (
            <ErrorState
              onRetry={() => void paginatedQuery.refetch()}
              code={errorCodeLabel}
            />
          ) : isListLoading ? (
            <FXConversionListShimmer />
          ) : fxConversions.length > 0 ? (
            <>
              <Card flush className="hidden overflow-hidden md:block">
                <div className="overflow-x-auto">
                  <FXConversionTable
                    fxConversions={fxConversions}
                    tags={tags}
                    selectedIds={selectedIds}
                    onToggleSelect={handleToggleSelect}
                    selectAllChecked={
                      fxConversions.length > 0 &&
                      fxConversions.every((fx) => selectedIds.has(fx.id))
                    }
                    selectAllIndeterminate={
                      selectedIds.size > 0 &&
                      !fxConversions.every((fx) => selectedIds.has(fx.id))
                    }
                    onSelectAllChange={(checked) => {
                      if (checked) {
                        setSelectedIds(
                          new Set(fxConversions.map((fx) => fx.id)),
                        );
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
                {fxConversions.map((fxConversion) => (
                  <FXConversionCard
                    key={fxConversion.id}
                    fxConversion={fxConversion}
                    tags={tags}
                    onEdit={() => handleEditDialog(fxConversion)}
                    onDelete={() => handleDelete(fxConversion.id)}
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
              title={t('fxConversions.noMatchTitle')}
              description={t('fxConversions.noMatchDescription')}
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
              icon={<ArrowRightLeft className="h-6 w-6" />}
              title={t('fxConversions.noRecorded')}
              description={t('fxConversions.noRecordedDescription')}
              actions={[
                {
                  label: t('actions.addFXConversion'),
                  icon: <Plus className="h-4 w-4" />,
                  onClick: handleOpenAddDialog,
                },
              ]}
            />
          )}
        </div>
      ) : (
        <RecurringFXConversionManager
          tags={tags}
          currency={currency}
          openAddDialog={openAddRecurring}
          onAddDialogClose={() => setOpenAddRecurring(false)}
        />
      )}

      <BulkActionBar
        selectedCount={selectedIds.size}
        selectionText={t('fxConversions.selectedCount', {
          count: selectedIds.size,
        })}
        onClear={() => setSelectedIds(new Set())}
        onDelete={handleBulkDelete}
        isDeleting={bulkDeleteMutation.isPending}
      />
    </div>
  );
}
