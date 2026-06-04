import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RecurringFXConversion, Tag } from '../../types';
import {
  useRecurringFXConversions,
  useUpdateRecurringFXConversion,
  useDeleteRecurringFXConversion,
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
import { Plus, Pencil, Trash2, Repeat, ArrowRightLeft } from 'lucide-react';
import { errorReferenceCode } from '../../utils/api';
import { ErrorState } from '../ErrorState';
import { formatCurrency } from '../../utils/calculations';
import { formatDate } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { Badge } from '../ds-primitives/badge';
import { Switch } from '../ds-primitives/switch';
import { Skeleton } from '../ds-primitives/skeleton';
import { RecurringFXConversionFormDialog } from './RecurringFXConversionFormDialog';

interface RecurringFXConversionManagerProps {
  tags: Tag[];
  currency: string;
}

export function RecurringFXConversionManager({
  tags,
  currency,
}: RecurringFXConversionManagerProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const dialog = useDialog();
  const recurringQuery = useRecurringFXConversions();
  const updateMutation = useUpdateRecurringFXConversion();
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
    setEditingRecurring(recurring || null);
    setIsDialogOpen(true);
  };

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

  const handleToggleActive = async (recurring: RecurringFXConversion) => {
    try {
      await updateMutation.mutateAsync({
        id: recurring.id,
        data: { ...recurring, isActive: !recurring.isActive },
      });
    } catch (error) {
      console.error('Error toggling recurring FX conversion:', error);
      dialog.error(t('fxConversions.toggleFailed'));
    }
  };

  const getFrequencyText = (recurring: RecurringFXConversion) => {
    const intervalText = recurring.interval > 1 ? `${recurring.interval} ` : '';
    const frequencyMap: Record<string, string> = {
      DAILY: t('recurring.daily').toLowerCase(),
      WEEKLY: t('recurring.weekly').toLowerCase(),
      MONTHLY: t('recurring.monthly').toLowerCase(),
      YEARLY: t('recurring.yearly').toLowerCase(),
    };
    return `${t('recurring.repeatEvery')} ${intervalText}${frequencyMap[recurring.frequency]}`;
  };

  const getEndText = (recurring: RecurringFXConversion) => {
    if (recurring.endType === 'NEVER') return t('recurring.neverEnds');
    if (recurring.endType === 'AFTER_COUNT')
      return t('recurring.afterCount', { count: recurring.endCount });
    if (recurring.endType === 'ON_DATE')
      return t('recurring.untilDate', {
        date: formatDate(recurring.endDate!, tz),
      });
    return '';
  };

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <div>
            <CardTitle className="text-lg md:text-xl">
              {t('fxConversions.recurringTitle')}
            </CardTitle>
            <CardDescription className="hidden md:block">
              {t('fxConversions.recurringDescription')}
            </CardDescription>
          </div>
          <Button
            onClick={() => handleOpenDialog()}
            size="sm"
            className="bg-primary hover:bg-primary/90 hidden md:flex"
          >
            <Plus className="w-4 h-4 mr-2" />
            {t('fxConversions.addRecurring')}
          </Button>
        </CardHeader>
        <CardContent>
          {recurringQuery.isError ? (
            <ErrorState
              onRetry={() => void recurringQuery.refetch()}
              code={errorCodeLabel}
            />
          ) : isLoading ? (
            <div className="space-y-3">
              {[...Array(2)].map((_, i) => (
                <Card key={i} className="border">
                  <CardContent className="pt-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1 space-y-2">
                        <Skeleton className="h-6 w-48" />
                        <Skeleton className="h-4 w-32" />
                        <Skeleton className="h-4 w-64" />
                      </div>
                      <div className="flex items-center gap-2">
                        <Skeleton className="h-6 w-10" />
                        <Skeleton className="h-8 w-8" />
                        <Skeleton className="h-8 w-8" />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : recurringFXConversions.length > 0 ? (
            <div className="space-y-3">
              {recurringFXConversions.map((recurring) => (
                <Card
                  key={recurring.id}
                  className={`border ${!recurring.isActive ? 'opacity-60' : ''}`}
                >
                  <CardContent className="pt-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1 space-y-2">
                        <div className="flex items-center gap-2">
                          <Repeat className="w-4 h-4 text-primary" />
                          <div className="flex items-center gap-2">
                            <span className="text-red-600">
                              -
                              {formatCurrency(
                                recurring.fromAmount,
                                recurring.fromCurrency,
                              )}
                            </span>
                            <ArrowRightLeft className="w-3 h-3 text-gray-400" />
                            <span className="text-green-600">
                              +
                              {formatCurrency(
                                recurring.toAmount,
                                recurring.toCurrency,
                              )}
                            </span>
                          </div>
                        </div>
                        {recurring.transactionCost.gt(0) && (
                          <div className="text-sm text-gray-600">
                            {t('fxConversions.costLabel', {
                              amount: formatCurrency(
                                recurring.transactionCost,
                                recurring.transactionCostCurrency,
                              ),
                            })}
                          </div>
                        )}
                        <div className="text-sm text-gray-600">
                          {getFrequencyText(recurring)} &bull;{' '}
                          {t('recurring.startsOn', {
                            date: formatDate(recurring.startDate, tz),
                          })}
                        </div>
                        <div className="text-sm text-gray-600">
                          {getEndText(recurring)}
                        </div>
                        {recurring.remarks && (
                          <div className="text-sm text-gray-600">
                            {recurring.remarks}
                          </div>
                        )}
                        {recurring.tags && recurring.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {recurring.tags.map((tagId: string) => {
                              const tag = tags.find((t) => t.id === tagId);
                              return tag ? (
                                <Badge
                                  key={tagId}
                                  style={{ backgroundColor: tag.color }}
                                  className="text-white text-xs"
                                >
                                  {tag.name}
                                </Badge>
                              ) : null;
                            })}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={recurring.isActive}
                          onCheckedChange={() => handleToggleActive(recurring)}
                        />
                        <Button
                          variant="quiet"
                          size="sm"
                          onClick={() => handleOpenDialog(recurring)}
                        >
                          <Pencil className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="quiet"
                          size="sm"
                          onClick={() => handleDelete(recurring.id)}
                        >
                          <Trash2 className="w-4 h-4 text-red-600" />
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <div className="text-center py-8 text-gray-500">
              <p>{t('fxConversions.noRecurring')}</p>
              <p className="text-sm mt-2">
                {t('fxConversions.noRecurringDescription')}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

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
