import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Cashflow, Tag } from '../../types';
import {
  useCashflowsPaginated,
  useDeleteCashflow,
  useBulkDeleteCashflows,
} from '../../hooks';
import { useDialog } from '../DialogProvider';
import { Button } from '../ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../ui/card';
import { Plus, DollarSign } from 'lucide-react';
import { CashflowCard } from '../CashflowCard';
import { CashflowListShimmer } from '../LoadingShimmers';
import { EmptyState } from '../EmptyState';
import { DataPagination } from '../DataPagination';
import { CashflowFormDialog } from './CashflowFormDialog';
import { CashflowTable } from './CashflowTable';
import { RecurringCashflowManager } from './RecurringCashflowManager';
import { BulkActionBar } from '../BulkActionBar';

interface CashflowManagerProps {
  cashflows: Cashflow[];
  tags: Tag[];
  currency: string;
  openAddDialog?: boolean;
  onAddDialogClose?: () => void;
  isLoading?: boolean;
}

export function CashflowManager({
  cashflows: _cashflows,
  tags,
  currency,
  openAddDialog = false,
  onAddDialogClose,
  isLoading = false,
}: CashflowManagerProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingCashflow, setEditingCashflow] = useState<Cashflow | null>(null);

  const deleteMutation = useDeleteCashflow();
  const bulkDeleteMutation = useBulkDeleteCashflows();

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize] = useState(50);

  const paginatedQuery = useCashflowsPaginated(
    currentPage,
    pageSize,
    !isLoading,
  );
  const paginatedCashflows = paginatedQuery.data?.data ?? [];
  const totalItems = paginatedQuery.data?.pagination.totalItems ?? 0;
  const totalPages = paginatedQuery.data?.pagination.totalPages ?? 0;
  const isPaginationLoading =
    paginatedQuery.isLoading || paginatedQuery.isFetching;

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (openAddDialog) {
      setEditingCashflow(null);
      setIsDialogOpen(true);
    }
  }, [openAddDialog]);

  useEffect(() => {
    if (!isDialogOpen && onAddDialogClose) {
      onAddDialogClose();
    }
  }, [isDialogOpen, onAddDialogClose]);

  const handleOpenDialog = (cashflow?: Cashflow) => {
    setEditingCashflow(cashflow || null);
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

    try {
      await deleteMutation.mutateAsync(id);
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

    try {
      await bulkDeleteMutation.mutateAsync(Array.from(selectedIds));
      setSelectedIds(new Set());
    } catch (error) {
      console.error('Error deleting cashflows:', error);
      dialog.error(t('cashflows.bulkDeleteFailed'));
    }
  };

  const handleToggleSelect = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedIds((prev) => new Set([...prev, id]));
    } else {
      setSelectedIds((prev) => new Set([...prev].filter((i) => i !== id)));
    }
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <div>
            <CardTitle className="text-xl md:text-2xl">
              {t('cashflows.cardTitle')}
            </CardTitle>
            <CardDescription className="hidden md:block">
              {t('cashflows.cardDescription')}
            </CardDescription>
          </div>
          <Button
            onClick={() => handleOpenDialog()}
            className="bg-primary hover:bg-primary/90 hidden md:flex"
          >
            <Plus className="w-4 h-4 mr-2" />
            {t('actions.addCashflow')}
          </Button>
        </CardHeader>
        <CardContent>
          {isLoading || isPaginationLoading ? (
            <CashflowListShimmer />
          ) : paginatedCashflows.length > 0 ? (
            <>
              <CashflowTable
                cashflows={paginatedCashflows}
                tags={tags}
                selectedIds={selectedIds}
                onToggleSelect={handleToggleSelect}
                selectAllChecked={selectedIds.size > 0}
                selectAllIndeterminate={
                  selectedIds.size > 0 &&
                  selectedIds.size < paginatedCashflows.length
                }
                onSelectAllChange={(checked) => {
                  if (checked) {
                    setSelectedIds(
                      new Set(paginatedCashflows.map((cf) => cf.id)),
                    );
                  } else {
                    setSelectedIds(new Set());
                  }
                }}
                onEdit={handleOpenDialog}
                onDelete={handleDelete}
              />

              <div className="md:hidden space-y-3">
                {paginatedCashflows.map((cashflow) => (
                  <CashflowCard
                    key={cashflow.id}
                    cashflow={cashflow}
                    tags={tags}
                    currency={currency}
                    onEdit={() => handleOpenDialog(cashflow)}
                    onDelete={() => handleDelete(cashflow.id)}
                  />
                ))}
              </div>
            </>
          ) : (
            <EmptyState
              icon={DollarSign}
              title={t('cashflows.noRecorded')}
              description={t('cashflows.noRecordedDescription')}
            />
          )}
        </CardContent>
      </Card>

      <RecurringCashflowManager tags={tags} currency={currency} />

      {paginatedCashflows.length > 0 && (
        <DataPagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          isLoading={isPaginationLoading}
        />
      )}

      <CashflowFormDialog
        isOpen={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        editingCashflow={editingCashflow}
        tags={tags}
        currency={currency}
        onAddSuccess={() => setCurrentPage(1)}
      />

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
