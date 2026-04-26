import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Transaction, Position, Tag } from '../types';
import { Card, CardContent } from './ui/card';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Pencil, Trash2 } from 'lucide-react';
import { formatNumberClean } from '../utils/calculations';
import { ZERO } from '../utils/decimal';
import { TagDisplay } from './TagDisplay';

interface TransactionCardProps {
  transaction: Transaction;
  position: Position | undefined;
  tags: Tag[];
  currency: string;
  onEdit: () => void;
  onDelete: () => void;
}

export const TransactionCard = memo(function TransactionCard({
  transaction,
  position,
  tags,
  currency: _currency,
  onEdit,
  onDelete,
}: TransactionCardProps) {
  const { t } = useTranslation();
  const isProfit =
    transaction.type === 'DIVIDEND' ||
    (transaction.type === 'OTHERS' && transaction.amount.gt(0));
  const isCost = transaction.type === 'OTHERS' && transaction.amount.lt(0);

  return (
    <Card className="border hover:shadow-md transition-shadow">
      <CardContent className="pt-4 space-y-3">
        <div className="flex justify-between items-start">
          <div>
            <div className="text-sm">
              {new Date(transaction.date).toLocaleDateString()}
            </div>
            <div className="text-xs text-gray-500">
              {new Date(transaction.date).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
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
          <Badge
            className={
              transaction.type === 'BUY'
                ? 'bg-green-600 text-white'
                : transaction.type === 'SELL'
                  ? 'bg-red-600 text-white'
                  : transaction.type === 'DIVIDEND'
                    ? 'bg-purple-600 text-white'
                    : transaction.type === 'OTHERS'
                      ? 'bg-gray-600 text-white'
                      : ''
            }
          >
            {transaction.type}
          </Badge>
          {transaction.ticker && (
            <div>
              <span className="font-medium">{transaction.ticker}</span>
              {position && (
                <span className="text-xs text-gray-500 ml-2">
                  {position.assetType}
                  {!position.isOpen && ` • ${t('positions.closed')}`}
                </span>
              )}
            </div>
          )}
        </div>

        {transaction.tags && transaction.tags.length > 0 && (
          <div className="mb-3">
            <TagDisplay
              tags={tags}
              selectedTagIds={transaction.tags}
              maxVisible={6}
              size="sm"
            />
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 text-sm">
          {(transaction.type === 'BUY' || transaction.type === 'SELL') && (
            <>
              <div>
                <div className="text-gray-500 text-xs">
                  {t('common.quantity')}
                </div>
                <div className="font-medium">
                  {formatNumberClean(transaction.quantity || 0)}
                </div>
              </div>
              <div>
                <div className="text-gray-500 text-xs">
                  {t('transactions.price')}
                </div>
                <div className="font-medium">
                  {formatNumberClean(transaction.price || 0)}
                </div>
              </div>
              <div>
                <div className="text-gray-500 text-xs">
                  {t('transactions.value')}
                </div>
                <div className="font-medium">
                  {formatNumberClean(
                    (transaction.quantity ?? ZERO).times(
                      transaction.price ?? ZERO,
                    ),
                  )}
                </div>
              </div>
              <div>
                <div className="text-gray-500 text-xs">{t('common.fees')}</div>
                <div className="font-medium">
                  {formatNumberClean(transaction.fees)}
                </div>
              </div>
            </>
          )}

          {(transaction.type === 'DIVIDEND' ||
            transaction.type === 'OTHERS') && (
            <div className="col-span-2">
              <div className="text-gray-500 text-xs">{t('common.amount')}</div>
              <div
                className={`font-medium ${
                  isProfit ? 'text-green-600' : isCost ? 'text-red-600' : ''
                }`}
              >
                {isCost && '-'}
                {formatNumberClean(transaction.amount.abs())}
              </div>
            </div>
          )}
        </div>

        {transaction.remarks && (
          <div className="text-sm text-gray-600 pt-2 border-t">
            {transaction.remarks}
          </div>
        )}
      </CardContent>
    </Card>
  );
});
