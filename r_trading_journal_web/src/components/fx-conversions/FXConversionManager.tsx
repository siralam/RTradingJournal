import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { FXConversion, Tag } from '../../types';
import {
  useFXConversionsPaginated,
  useDeleteFXConversion,
  useBulkDeleteFXConversions,
} from '../../hooks';
import { useDialog } from '../DialogProvider';
import { Button } from '../ds-primitives/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../ds-primitives/card';
import { Plus, Repeat } from 'lucide-react';
import { errorReferenceCode } from '../../utils/api';
import { EmptyState } from '../EmptyState';
import { ErrorState } from '../ErrorState';
import { DataPagination } from '../DataPagination';
import { FXConversionFormDialog } from './FXConversionFormDialog';
import { FXConversionTable } from './FXConversionTable';
import { FXConversionCard } from './FXConversionCard';
import { RecurringFXConversionManager } from './RecurringFXConversionManager';
import { BulkActionBar } from '../BulkActionBar';

interface FXConversionManagerProps {
  tags: Tag[];
  currency: string;
  openAddDialog?: boolean;
  onAddDialogClose?: () => void;
  isLoading?: boolean;
}

export function FXConversionManager({
  tags,
  currency,
  openAddDialog = false,
  onAddDialogClose,
  isLoading = false,
}: FXConversionManagerProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingFXConversion, setEditingFXConversion] =
    useState<FXConversion | null>(null);

  const deleteMutation = useDeleteFXConversion();
  const bulkDeleteMutation = useBulkDeleteFXConversions();

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize] = useState(50);

  const paginatedQuery = useFXConversionsPaginated(
    currentPage,
    pageSize,
    !isLoading,
  );
  const paginatedFXConversions = paginatedQuery.data?.data ?? [];
  const totalItems = paginatedQuery.data?.pagination.totalItems ?? 0;
  const totalPages = paginatedQuery.data?.pagination.totalPages ?? 0;
  const isPaginationLoading =
    paginatedQuery.isLoading || paginatedQuery.isFetching;
  // Localized "Error · <code>" pill for the error state (mirrors PositionList).
  const errorCode = errorReferenceCode(paginatedQuery.error);
  const errorCodeLabel = errorCode
    ? t('errors.referenceCode', { code: errorCode })
    : undefined;

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (openAddDialog) {
      setEditingFXConversion(null);
      setIsDialogOpen(true);
    }
  }, [openAddDialog]);

  useEffect(() => {
    if (!isDialogOpen && onAddDialogClose) {
      onAddDialogClose();
    }
  }, [isDialogOpen, onAddDialogClose]);

  const handleOpenDialog = (fxConversion?: FXConversion) => {
    setEditingFXConversion(fxConversion || null);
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

    try {
      await deleteMutation.mutateAsync(id);
    } catch (error) {
      console.error('Error deleting FX conversion:', error);
      dialog.error(t('fxConversions.deleteFailed'));
    }
  };

  const handleBulkDelete = async () => {
    const confirmed = await dialog.showDialog({
      title: t('fxConversions.bulkDeleteTitle'),
      message: t('fxConversions.bulkDeleteMessage'),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });

    if (!confirmed) return;

    try {
      await bulkDeleteMutation.mutateAsync(Array.from(selectedIds));
      setSelectedIds(new Set());
    } catch (error) {
      console.error('Error deleting FX conversions:', error);
      dialog.error(t('fxConversions.bulkDeleteFailed'));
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
              {t('fxConversions.cardTitle')}
            </CardTitle>
            <CardDescription className="hidden md:block">
              {t('fxConversions.cardDescription')}
            </CardDescription>
          </div>
          <Button
            onClick={() => handleOpenDialog()}
            className="bg-primary hover:bg-primary/90 hidden md:flex"
          >
            <Plus className="w-4 h-4 mr-2" />
            {t('actions.addFXConversion')}
          </Button>
        </CardHeader>
        <CardContent>
          {paginatedQuery.isError ? (
            <ErrorState
              onRetry={() => void paginatedQuery.refetch()}
              code={errorCodeLabel}
            />
          ) : isPaginationLoading ? (
            <div className="flex justify-center items-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
            </div>
          ) : paginatedFXConversions.length > 0 ? (
            <>
              <FXConversionTable
                fxConversions={paginatedFXConversions}
                tags={tags}
                selectedIds={selectedIds}
                onToggleSelect={handleToggleSelect}
                selectAllChecked={selectedIds.size > 0}
                selectAllIndeterminate={
                  selectedIds.size > 0 &&
                  selectedIds.size < paginatedFXConversions.length
                }
                onSelectAllChange={(checked) => {
                  if (checked) {
                    setSelectedIds(
                      new Set(paginatedFXConversions.map((fx) => fx.id)),
                    );
                  } else {
                    setSelectedIds(new Set());
                  }
                }}
                onEdit={handleOpenDialog}
                onDelete={handleDelete}
              />

              <div className="md:hidden space-y-3">
                {paginatedFXConversions.map((fxConversion) => (
                  <FXConversionCard
                    key={fxConversion.id}
                    fxConversion={fxConversion}
                    tags={tags}
                    onEdit={() => handleOpenDialog(fxConversion)}
                    onDelete={() => handleDelete(fxConversion.id)}
                  />
                ))}
              </div>
            </>
          ) : (
            <EmptyState
              icon={Repeat}
              title={t('fxConversions.noRecorded')}
              description={t('fxConversions.noRecordedDescription')}
            />
          )}
        </CardContent>
      </Card>

      <RecurringFXConversionManager tags={tags} currency={currency} />

      {paginatedFXConversions.length > 0 && (
        <DataPagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          isLoading={isPaginationLoading}
        />
      )}

      <FXConversionFormDialog
        isOpen={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        editingFXConversion={editingFXConversion}
        tags={tags}
        currency={currency}
        onAddSuccess={() => setCurrentPage(1)}
      />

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
