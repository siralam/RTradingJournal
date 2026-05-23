import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RecurringCashflow, Tag } from '../../types';
import { useRecurringCashflows, useDeleteRecurringCashflow } from '../../hooks';
import { useDialog } from '../DialogProvider';
import { Button } from '../ds-primitives/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../ds-primitives/card';
import { Plus, Pencil, Trash2, Repeat, Clock } from 'lucide-react';
import { formatNumberClean } from '../../utils/calculations';
import { format } from 'date-fns';
import { Badge } from '../ds-primitives/badge';
import { RecurringListShimmer } from '../LoadingShimmers';
import { RecurringCashflowFormDialog } from './RecurringCashflowFormDialog';

interface RecurringCashflowManagerProps {
  tags: Tag[];
  currency: string;
}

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
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingRecurring, setEditingRecurring] =
    useState<RecurringCashflow | null>(null);

  const handleOpenDialog = (recurring?: RecurringCashflow) => {
    setEditingRecurring(recurring || null);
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

  const getFrequencyText = (rec: RecurringCashflow) => {
    const intervalNum = rec.interval;
    const freq = rec.frequency.toLowerCase();
    if (intervalNum === 1) {
      return freq === 'daily'
        ? t('recurring.daily')
        : freq === 'weekly'
          ? t('recurring.weekly')
          : freq === 'monthly'
            ? t('recurring.monthly')
            : t('recurring.yearly');
    }
    const unitMap: Record<string, string> = {
      daily: t('recurring.daily').toLowerCase(),
      weekly: t('recurring.weekly').toLowerCase(),
      monthly: t('recurring.monthly').toLowerCase(),
      yearly: t('recurring.yearly').toLowerCase(),
    };
    return `${t('recurring.repeatEvery')} ${intervalNum} ${unitMap[freq] || freq}`;
  };

  const getEndText = (rec: RecurringCashflow) => {
    if (rec.endType === 'NEVER') return t('recurring.neverEnds');
    if (rec.endType === 'AFTER_COUNT') {
      if (rec.remainingCount != null) {
        return t('recurring.endsAfterCountWithRemaining', {
          total: rec.endCount,
          remaining: rec.remainingCount,
        });
      }
      return t('recurring.endsAfterCount', { count: rec.endCount });
    }
    if (rec.endType === 'ON_DATE')
      return t('recurring.endsOnDate', {
        date: format(new Date(rec.endDate!), 'MMM d, yyyy'),
      });
    return '';
  };

  return (
    <>
      <Card className="mt-6">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <div>
            <CardTitle className="text-xl md:text-2xl flex items-center gap-2">
              <Repeat className="w-5 h-5" />
              {t('cashflows.recurringTitle')}
            </CardTitle>
            <CardDescription className="hidden md:block">
              {t('cashflows.recurringDescription')}
            </CardDescription>
          </div>
          <Button
            onClick={() => handleOpenDialog()}
            className="bg-primary hover:bg-primary/90"
          >
            <Plus className="w-4 h-4 mr-2" />
            {t('cashflows.addRecurring')}
          </Button>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <RecurringListShimmer />
          ) : recurringCashflows.length > 0 ? (
            <div className="space-y-3">
              {recurringCashflows.map((rec) => (
                <div
                  key={rec.id}
                  className="border rounded-lg p-4 hover:bg-surface-sunken/50 transition-colors"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-2">
                        <Badge
                          variant={
                            rec.type === 'DEPOSIT'
                              ? 'default'
                              : rec.type === 'WITHDRAWAL'
                                ? 'destructive'
                                : 'secondary'
                          }
                        >
                          {rec.type}
                        </Badge>
                        <span className="text-lg">
                          {formatNumberClean(rec.amount)} {rec.currency}
                        </span>
                        {!rec.isActive && (
                          <Badge variant="outline" className="text-xs">
                            {t('recurring.inactive')}
                          </Badge>
                        )}
                      </div>

                      <div className="space-y-1 text-sm text-fg-muted">
                        <div className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" />
                          <span>{getFrequencyText(rec)}</span>
                        </div>
                        <div>
                          {t('recurring.startsOn', {
                            date: format(
                              new Date(rec.startDate),
                              'MMM d, yyyy',
                            ),
                          })}
                        </div>
                        <div>{getEndText(rec)}</div>
                        {rec.remarks && (
                          <div className="text-xs mt-2 italic">
                            {rec.remarks}
                          </div>
                        )}
                        {rec.tags && rec.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-2">
                            {rec.tags.map((tagId: string) => {
                              const tag = tags.find((t) => t.id === tagId);
                              return tag ? (
                                <Badge
                                  key={tagId}
                                  variant="outline"
                                  className="text-xs"
                                >
                                  <div
                                    className="w-2 h-2 rounded-full mr-1"
                                    style={{ backgroundColor: tag.color }}
                                  />
                                  {tag.name}
                                </Badge>
                              ) : null;
                            })}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex gap-1">
                      <Button
                        variant="quiet"
                        size="icon"
                        onClick={() => handleOpenDialog(rec)}
                      >
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="quiet"
                        size="icon"
                        onClick={() => handleDelete(rec.id)}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-8 text-fg-muted">
              <Repeat className="w-12 h-12 mx-auto mb-3 opacity-50" />
              <p>{t('cashflows.noRecurring')}</p>
              <p className="text-sm mt-1">
                {t('cashflows.noRecurringDescription')}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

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
