import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { FXConversion, Tag } from '../../types';
import { Card, CardContent } from '../ds-primitives/card';
import { Badge } from '../ds-primitives/badge';
import { Button } from '../ds-primitives/button';
import { Pencil, Trash2, ArrowRightLeft, Repeat } from 'lucide-react';
import { formatCurrency } from '../../utils/calculations';
import { formatDate, formatTime } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { TagDisplay } from '../TagDisplay';

interface FXConversionCardProps {
  fxConversion: FXConversion;
  tags: Tag[];
  onEdit: () => void;
  onDelete: () => void;
}

export const FXConversionCard = memo(function FXConversionCard({
  fxConversion,
  tags,
  onEdit,
  onDelete,
}: FXConversionCardProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';

  return (
    <Card className="border">
      <CardContent className="pt-4 space-y-3">
        <div className="flex justify-between items-start">
          <div>
            <div className="text-sm">{formatDate(fxConversion.date, tz)}</div>
            <div className="text-xs text-gray-500">
              {formatTime(fxConversion.date, tz)}
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="quiet" onClick={onEdit} className="h-8 w-8 p-0">
              <Pencil className="w-4 h-4" />
            </Button>
            <Button variant="quiet" onClick={onDelete} className="h-8 w-8 p-0">
              <Trash2 className="w-4 h-4 text-red-600" />
            </Button>
          </div>
        </div>

        {fxConversion.tags && fxConversion.tags.length > 0 && (
          <div className="mb-3">
            <TagDisplay
              tags={tags}
              selectedTagIds={fxConversion.tags}
              maxVisible={6}
            />
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-red-600">
              -
              {formatCurrency(
                fxConversion.fromAmount,
                fxConversion.fromCurrency,
              )}
            </div>
            <ArrowRightLeft className="w-4 h-4 text-gray-400" />
            <div className="text-green-600">
              +{formatCurrency(fxConversion.toAmount, fxConversion.toCurrency)}
            </div>
          </div>

          {fxConversion.transactionCost.gt(0) && (
            <div className="text-sm text-gray-600">
              {t('fxConversions.costLabel', {
                amount: formatCurrency(
                  fxConversion.transactionCost,
                  fxConversion.transactionCostCurrency,
                ),
              })}
            </div>
          )}
        </div>

        {fxConversion.recurringFXConversionId && (
          <Badge variant="outline" className="text-xs">
            <Repeat className="w-3 h-3 mr-1" />
            {t('common.recurring')}
          </Badge>
        )}

        {fxConversion.remarks && (
          <div className="text-sm text-gray-600 pt-2 border-t">
            {' '}
            {fxConversion.remarks}
          </div>
        )}
      </CardContent>
    </Card>
  );
});
