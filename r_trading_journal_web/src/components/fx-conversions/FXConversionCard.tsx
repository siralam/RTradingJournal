import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { FXConversion, Tag } from '../../types';
import { Card, CardContent } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Pencil, Trash2, ArrowRightLeft, Repeat } from 'lucide-react';
import { formatNumberClean } from '../../utils/calculations';
import { format } from 'date-fns';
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

  return (
    <Card className="border">
      <CardContent className="pt-4 space-y-3">
        <div className="flex justify-between items-start">
          <div>
            <div className="text-sm">
              {format(new Date(fxConversion.date), 'MMM dd, yyyy')}
            </div>
            <div className="text-xs text-gray-500">
              {format(new Date(fxConversion.date), 'hh:mm a')}
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={onEdit}
              className="h-8 w-8 p-0"
            >
              <Pencil className="w-4 h-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={onDelete}
              className="h-8 w-8 p-0"
            >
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
              size="sm"
            />
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-red-600">
              -{formatNumberClean(fxConversion.fromAmount)}{' '}
              {fxConversion.fromCurrency}
            </div>
            <ArrowRightLeft className="w-4 h-4 text-gray-400" />
            <div className="text-green-600">
              +{formatNumberClean(fxConversion.toAmount)}{' '}
              {fxConversion.toCurrency}
            </div>
          </div>

          {fxConversion.transactionCost.gt(0) && (
            <div className="text-sm text-gray-600">
              {t('fxConversions.costLabel', {
                amount: formatNumberClean(fxConversion.transactionCost),
                currency: fxConversion.transactionCostCurrency,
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
