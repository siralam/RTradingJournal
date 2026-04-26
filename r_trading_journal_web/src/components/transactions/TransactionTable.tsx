import { useTranslation } from 'react-i18next';
import { Transaction, Tag, Position } from '../../types';
import { Button } from '../ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import { Checkbox } from '../ui/checkbox';
import { TagDisplay } from '../TagDisplay';
import { Pencil, Trash2 } from 'lucide-react';
import { formatNumberClean } from '../../utils/calculations';
import { ZERO } from '../../utils/decimal';

interface TransactionTableProps {
  transactions: Transaction[];
  positions: Position[];
  tags: Tag[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string, checked: boolean) => void;
  selectAllChecked: boolean;
  selectAllIndeterminate?: boolean;
  onSelectAllChange: (checked: boolean) => void;
  onEdit: (transaction: Transaction) => void;
  onDelete: (id: string) => void;
}

export function TransactionTable({
  transactions,
  positions,
  tags,
  selectedIds,
  onToggleSelect,
  selectAllChecked,
  selectAllIndeterminate,
  onSelectAllChange,
  onEdit,
  onDelete,
}: TransactionTableProps) {
  const { t } = useTranslation();

  return (
    <div className="overflow-x-auto hidden md:block -mx-6">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-4 pl-6">
              <Checkbox
                checked={
                  selectAllIndeterminate ? 'indeterminate' : selectAllChecked
                }
                onCheckedChange={(checked) => onSelectAllChange(!!checked)}
              />
            </TableHead>
            <TableHead>{t('common.date')}</TableHead>
            <TableHead>{t('common.type')}</TableHead>
            <TableHead>{t('transactions.position')}</TableHead>
            <TableHead className="text-right">{t('common.quantity')}</TableHead>
            <TableHead className="text-right">
              {t('transactions.price')}
            </TableHead>
            <TableHead className="text-right">
              {t('transactions.value')}
            </TableHead>
            <TableHead className="text-right">{t('common.fees')}</TableHead>
            <TableHead className="text-right pr-6">
              {t('common.actions')}
            </TableHead>
          </TableRow>
        </TableHeader>
        {transactions.map((txn) => {
          const position = positions.find((p) => p.ticker === txn.ticker);
          const hasTags = txn.tags && txn.tags.length > 0;
          const isSelected = selectedIds.has(txn.id);
          const rowBg = isSelected ? 'bg-blue-50' : 'group-hover:bg-muted/50';

          return (
            <TableBody key={txn.id} className="group border-b [&_tr]:border-0">
              <TableRow
                className={`${rowBg} ${hasTags ? 'border-b-0' : ''} transition-colors`}
              >
                <TableCell className="w-4 pl-6">
                  <Checkbox
                    checked={isSelected}
                    onCheckedChange={(checked) =>
                      onToggleSelect(txn.id, !!checked)
                    }
                  />
                </TableCell>
                <TableCell>
                  <div>
                    <div>{new Date(txn.date).toLocaleDateString()}</div>
                    <div className="text-xs text-gray-500">
                      {new Date(txn.date).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <span
                    className={
                      txn.type === 'BUY'
                        ? 'text-green-600 font-medium'
                        : txn.type === 'SELL'
                          ? 'text-red-600 font-medium'
                          : txn.type === 'DIVIDEND'
                            ? 'text-purple-600 font-medium'
                            : txn.type === 'OTHERS'
                              ? 'text-gray-600 font-medium'
                              : ''
                    }
                  >
                    {txn.type}
                  </span>
                </TableCell>
                <TableCell>
                  {txn.ticker ? (
                    <div>
                      <div>{txn.ticker}</div>
                      {position && (
                        <div className="text-xs text-gray-500">
                          {position.assetType}
                          {!position.isOpen && ` • ${t('positions.closed')}`}
                        </div>
                      )}
                    </div>
                  ) : (
                    '-'
                  )}
                </TableCell>
                <TableCell className="text-right">
                  {txn.quantity ? formatNumberClean(txn.quantity) : '-'}
                </TableCell>
                <TableCell className="text-right">
                  {txn.price ? formatNumberClean(txn.price) : '-'}
                </TableCell>
                <TableCell className="text-right">
                  {txn.type === 'BUY' || txn.type === 'SELL'
                    ? formatNumberClean(
                        (txn.quantity ?? ZERO).times(txn.price ?? ZERO),
                      )
                    : txn.type === 'OTHERS' && txn.amount.lt(0)
                      ? `(${formatNumberClean(txn.amount.abs())})`
                      : formatNumberClean(txn.amount)}
                </TableCell>
                <TableCell className="text-right">
                  {formatNumberClean(txn.fees)}
                </TableCell>
                <TableCell className="text-right pr-6">
                  <div className="flex gap-1 justify-end">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onEdit(txn)}
                    >
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onDelete(txn.id)}
                    >
                      <Trash2 className="w-4 h-4 text-red-600" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
              {hasTags && (
                <TableRow className={`${rowBg} transition-colors`}>
                  <TableCell colSpan={9} className="pt-0 pb-2 pl-6 pr-6">
                    <TagDisplay
                      tags={tags}
                      selectedTagIds={txn.tags!}
                      maxVisible={10}
                      size="sm"
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          );
        })}
      </Table>
    </div>
  );
}
