import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Cashflow, Tag } from '../types';
import { Card, CardContent } from './ui/card';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import {
  Pencil,
  Trash2,
  ArrowDownCircle,
  ArrowUpCircle,
  Repeat,
} from 'lucide-react';
import { formatNumberClean } from '../utils/calculations';
import { format } from 'date-fns';
import { TagDisplay } from './TagDisplay';

interface CashflowCardProps {
  cashflow: Cashflow;
  tags: Tag[];
  currency: string;
  onEdit: () => void;
  onDelete: () => void;
}

export const CashflowCard = memo(function CashflowCard({
  cashflow,
  tags,
  currency: _currency,
  onEdit,
  onDelete,
}: CashflowCardProps) {
  const { t } = useTranslation();
  const isInflow = cashflow.type === 'DEPOSIT' || cashflow.type === 'PROFIT';
  const IconComponent = isInflow ? ArrowDownCircle : ArrowUpCircle;
  const colorClass = isInflow ? 'text-green-600' : 'text-red-600';

  return (
    <Card className="border hover:shadow-md transition-shadow">
      <CardContent className="pt-4 space-y-3">
        <div className="flex justify-between items-start">
          <div>
            <div className="text-sm">
              {format(new Date(cashflow.date), 'MMM dd, yyyy')}
            </div>
            <div className="text-xs text-gray-500">
              {format(new Date(cashflow.date), 'hh:mm a')}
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

        <div className="flex items-center gap-2">
          <IconComponent className={`w-5 h-5 ${colorClass}`} />
          <Badge
            className={
              isInflow ? 'bg-green-600 text-white' : 'bg-red-600 text-white'
            }
          >
            {cashflow.type}
          </Badge>
        </div>

        {cashflow.tags && cashflow.tags.length > 0 && (
          <div className="mb-3">
            <TagDisplay
              tags={tags}
              selectedTagIds={cashflow.tags}
              maxVisible={6}
              size="sm"
            />
          </div>
        )}

        <div className={`text-2xl font-semibold ${colorClass}`}>
          {!isInflow && '-'}
          {formatNumberClean(cashflow.amount)} {cashflow.currency}
        </div>

        {cashflow.recurringCashflowId && (
          <Badge variant="outline" className="text-xs">
            <Repeat className="w-3 h-3 mr-1" />
            {t('common.recurring')}
          </Badge>
        )}

        {cashflow.remarks && (
          <div className="text-sm text-gray-600 pt-2 border-t">
            {cashflow.remarks}
          </div>
        )}
      </CardContent>
    </Card>
  );
});
