import React from 'react';
import { useTranslation } from 'react-i18next';
import { Cashflow, Tag } from '../../types';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Checkbox } from '../ui/checkbox';
import {
  Pencil,
  Trash2,
  ArrowDownCircle,
  ArrowUpCircle,
  Repeat,
} from 'lucide-react';
import { formatNumberClean } from '../../utils/calculations';
import { format } from 'date-fns';
import { TagDisplay } from '../TagDisplay';

interface CashflowTableProps {
  cashflows: Cashflow[];
  tags: Tag[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string, checked: boolean) => void;
  selectAllChecked: boolean;
  selectAllIndeterminate?: boolean;
  onSelectAllChange: (checked: boolean) => void;
  onEdit: (cashflow: Cashflow) => void;
  onDelete: (id: string) => void;
}

export function CashflowTable({
  cashflows,
  tags,
  selectedIds,
  onToggleSelect,
  selectAllChecked,
  selectAllIndeterminate,
  onSelectAllChange,
  onEdit,
  onDelete,
}: CashflowTableProps) {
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
            <TableHead>{t('common.dateTime')}</TableHead>
            <TableHead>{t('common.type')}</TableHead>
            <TableHead className="text-right">{t('common.amount')}</TableHead>
            <TableHead>{t('common.remarks')}</TableHead>
            <TableHead className="text-right pr-6">
              {t('common.actions')}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {cashflows.map((cashflow) => {
            const isInflow =
              cashflow.type === 'DEPOSIT' || cashflow.type === 'PROFIT';
            const IconComponent = isInflow ? ArrowDownCircle : ArrowUpCircle;
            const colorClass = isInflow ? 'text-green-600' : 'text-red-600';
            const hasTags = cashflow.tags && cashflow.tags.length > 0;
            const isSelected = selectedIds.has(cashflow.id);

            return (
              <React.Fragment key={cashflow.id}>
                <TableRow
                  className={`${hasTags ? 'border-b-0' : ''} ${isSelected ? 'bg-blue-50' : ''} transition-colors`}
                >
                  <TableCell className="w-4 pl-6">
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={(checked) =>
                        onToggleSelect(cashflow.id, !!checked)
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <div>
                      <div>
                        {format(new Date(cashflow.date), 'MMM dd, yyyy')}
                      </div>
                      <div className="text-xs text-gray-500">
                        {format(new Date(cashflow.date), 'hh:mm a')}
                      </div>
                      {cashflow.recurringCashflowId && (
                        <Badge variant="outline" className="text-xs mt-1">
                          <Repeat className="w-3 h-3 mr-1" />
                          {t('common.recurring')}
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <IconComponent className={`w-4 h-4 ${colorClass}`} />
                      <span className={colorClass}>{cashflow.type}</span>
                    </div>
                  </TableCell>
                  <TableCell className={`text-right ${colorClass}`}>
                    {!isInflow && '-'}
                    {formatNumberClean(cashflow.amount)} {cashflow.currency}
                  </TableCell>
                  <TableCell>
                    <div className="max-w-xs truncate text-sm text-gray-600">
                      {cashflow.remarks || '-'}
                    </div>
                  </TableCell>
                  <TableCell className="text-right pr-6">
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onEdit(cashflow)}
                      >
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onDelete(cashflow.id)}
                      >
                        <Trash2 className="w-4 h-4 text-red-600" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
                {hasTags && (
                  <TableRow className="border-b">
                    <TableCell
                      colSpan={6}
                      className="py-2 bg-gray-50/50 pl-6 pr-6"
                    >
                      <TagDisplay
                        tags={tags}
                        selectedTagIds={cashflow.tags!}
                        maxVisible={10}
                        size="sm"
                      />
                    </TableCell>
                  </TableRow>
                )}
              </React.Fragment>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
