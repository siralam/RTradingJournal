import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RecurringCashflow, Tag } from '../../types';
import { useRecurringCashflows, useDeleteRecurringCashflow } from '../../hooks';
import { errorReferenceCode } from '../../utils/api';
import { useDialog } from '../DialogProvider';
import { Button } from '../ds-primitives/button';
import { Card } from '../ds';
import { Plus, Repeat } from 'lucide-react';
import { RecurringListShimmer } from '../LoadingShimmers';
import { ErrorState } from '../ErrorState';
import { PositionState } from '../positions/PositionState';
import { RecurringCashflowCard } from './RecurringCashflowCard';
import { RecurringCashflowTable } from './RecurringCashflowTable';
import { RecurringCashflowFormDialog } from './RecurringCashflowFormDialog';

interface RecurringCashflowManagerProps {
  tags: Tag[];
  currency: string;
}

/**
 * Recurring-cashflow tab — a simple, bounded list (capped at 100 templates per
 * portfolio, so no search / filter / pagination). Keeps its own "Add recurring"
 * button; rows are design-system `RecurringCashflowCard`s.
 */
export function RecurringCashflowManager({
  tags,
  currency,
}: RecurringCashflowManagerProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const recurringQuery = useRecurringCashflows();
  const deleteMutation = useDeleteRecurringCashflow();
  const recurringCashflows = recurringQuery.data ?? [];
  const isLoading = recurringQuery.isLoading;
  const errorCode = errorReferenceCode(recurringQuery.error);
  const errorCodeLabel = errorCode
    ? t('errors.referenceCode', { code: errorCode })
    : undefined;
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingRecurring, setEditingRecurring] =
    useState<RecurringCashflow | null>(null);

  const handleOpenDialog = (recurring?: RecurringCashflow) => {
    setEditingRecurring(recurring ?? null);
    setIsDialogOpen(true);
  };

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: t('cashflows.deleteRecurringTitle'),
      message: t('cashflows.deleteRecurringMessage'),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });
    if (!confirmed) return;
    try {
      await deleteMutation.mutateAsync(id);
    } catch (error) {
      console.error('Error deleting recurring cashflow:', error);
      dialog.error(t('cashflows.deleteRecurringFailed'));
    }
  };

  return (
    <>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <p className="hidden text-sm text-fg-muted md:block">
            {t('cashflows.recurringDescription')}
          </p>
          <Button onClick={() => handleOpenDialog()} className="ml-auto">
            <Plus className="mr-2 h-4 w-4" />
            {t('cashflows.addRecurring')}
          </Button>
        </div>

        {recurringQuery.isError ? (
          <ErrorState
            onRetry={() => void recurringQuery.refetch()}
            code={errorCodeLabel}
          />
        ) : isLoading ? (
          <RecurringListShimmer />
        ) : recurringCashflows.length > 0 ? (
          <>
            {/* Desktop: ledger table. Mobile: stacked cards. */}
            <Card flush className="hidden overflow-hidden md:block">
              <div className="overflow-x-auto">
                <RecurringCashflowTable
                  recurring={recurringCashflows}
                  tags={tags}
                  onEdit={handleOpenDialog}
                  onDelete={handleDelete}
                />
              </div>
            </Card>

            <div className="space-y-3 md:hidden">
              {recurringCashflows.map((rec) => (
                <RecurringCashflowCard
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
            title={t('cashflows.noRecurring')}
            description={t('cashflows.noRecurringDescription')}
            actions={[
              {
                label: t('cashflows.addRecurring'),
                icon: <Plus className="h-4 w-4" />,
                onClick: () => handleOpenDialog(),
              },
            ]}
          />
        )}
      </div>

      <RecurringCashflowFormDialog
        isOpen={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        editingRecurring={editingRecurring}
        tags={tags}
        currency={currency}
      />
    </>
  );
}
