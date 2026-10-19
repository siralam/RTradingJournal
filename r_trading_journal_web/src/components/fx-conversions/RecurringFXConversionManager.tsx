import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { RecurringFXConversion, Tag } from '../../types';
import {
  useRecurringFXConversions,
  useDeleteRecurringFXConversion,
} from '../../hooks';
import { errorReferenceCode } from '../../utils/api';
import { useDialog } from '../DialogProvider';
import { Card } from '../ds';
import { Plus, Repeat } from 'lucide-react';
import { RecurringListShimmer } from '../LoadingShimmers';
import { ErrorState } from '../ErrorState';
import { PositionState } from '../positions/PositionState';
import { RecurringFXConversionCard } from './RecurringFXConversionCard';
import { RecurringFXConversionTable } from './RecurringFXConversionTable';
import { RecurringFXConversionFormDialog } from './RecurringFXConversionFormDialog';

interface RecurringFXConversionManagerProps {
  tags: Tag[];
  currency: string;
  /** External "add" trigger — the "Add recurring" button now lives up in the
   *  FXConversionManager tab row, so it signals an add through this prop. */
  openAddDialog?: boolean;
  onAddDialogClose?: () => void;
}

/**
 * Recurring-FX-conversion tab — a bounded list (capped at 100 templates per
 * portfolio, so no search / filter / pagination). Desktop = `RecurringFXConversionTable`
 * ledger; mobile = `RecurringFXConversionCard`s. The "Add recurring" button lives
 * in the parent tab row and opens this tab's dialog via `openAddDialog`. Mirrors
 * `RecurringCashflowManager`.
 */
export function RecurringFXConversionManager({
  tags,
  currency,
  openAddDialog = false,
  onAddDialogClose,
}: RecurringFXConversionManagerProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const recurringQuery = useRecurringFXConversions();
  const deleteMutation = useDeleteRecurringFXConversion();
  const recurringFXConversions = recurringQuery.data ?? [];
  const isLoading = recurringQuery.isLoading;
  const errorCode = errorReferenceCode(recurringQuery.error);
  const errorCodeLabel = errorCode
    ? t('errors.referenceCode', { code: errorCode })
    : undefined;
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingRecurring, setEditingRecurring] =
    useState<RecurringFXConversion | null>(null);

  const handleOpenDialog = (recurring?: RecurringFXConversion) => {
    setEditingRecurring(recurring ?? null);
    setIsDialogOpen(true);
  };

  // Open the add dialog when the parent's tab-row button fires; report close
  // back so the parent can reset its trigger (mirrors FXConversionManager).
  useEffect(() => {
    if (openAddDialog) {
      setEditingRecurring(null);
      setIsDialogOpen(true);
    }
  }, [openAddDialog]);

  useEffect(() => {
    if (!isDialogOpen && onAddDialogClose) onAddDialogClose();
  }, [isDialogOpen, onAddDialogClose]);

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: t('fxConversions.deleteRecurringTitle'),
      message: t('fxConversions.deleteRecurringMessage'),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });
    if (!confirmed) return;
    try {
      await deleteMutation.mutateAsync(id);
    } catch (error) {
      console.error('Error deleting recurring FX conversion:', error);
      dialog.error(t('fxConversions.deleteRecurringFailed'));
    }
  };

  return (
    <>
      {recurringQuery.isError ? (
        <ErrorState
          onRetry={() => void recurringQuery.refetch()}
          code={errorCodeLabel}
        />
      ) : isLoading ? (
        <RecurringListShimmer />
      ) : recurringFXConversions.length > 0 ? (
        <>
          {/* Desktop: ledger table. Mobile: stacked cards. */}
          <Card flush className="hidden overflow-hidden md:block">
            <div className="overflow-x-auto">
              <RecurringFXConversionTable
                recurring={recurringFXConversions}
                tags={tags}
                onEdit={handleOpenDialog}
                onDelete={handleDelete}
              />
            </div>
          </Card>

          <div className="space-y-3 md:hidden">
            {recurringFXConversions.map((rec) => (
              <RecurringFXConversionCard
                key={rec.id}
                recurring={rec}
                tags={tags}
                onEdit={() => handleOpenDialog(rec)}
                onDelete={() => handleDelete(rec.id)}
              />
            ))}
          </div>
        </>
      ) : (
        <PositionState
          variant="empty"
          icon={<Repeat className="h-6 w-6" />}
          title={t('fxConversions.noRecurring')}
          description={t('fxConversions.noRecurringDescription')}
          actions={[
            {
              label: t('fxConversions.addRecurring'),
              icon: <Plus className="h-4 w-4" />,
              onClick: () => handleOpenDialog(),
            },
          ]}
        />
      )}

      <RecurringFXConversionFormDialog
        isOpen={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        editingRecurring={editingRecurring}
        tags={tags}
        currency={currency}
      />
    </>
  );
}
