import React from 'react';
import { useTranslation } from 'react-i18next';
import { FXConversion, Tag } from '../../types';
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
import { Pencil, Trash2, ArrowRightLeft, Repeat } from 'lucide-react';
import { formatNumberClean } from '../../utils/calculations';
import { format } from 'date-fns';
import { TagDisplay } from '../TagDisplay';

interface FXConversionTableProps {
  fxConversions: FXConversion[];
  tags: Tag[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string, checked: boolean) => void;
  selectAllChecked: boolean;
  selectAllIndeterminate?: boolean;
  onSelectAllChange: (checked: boolean) => void;
  onEdit: (fxConversion: FXConversion) => void;
  onDelete: (id: string) => void;
}

export function FXConversionTable({
  fxConversions,
  tags,
  selectedIds,
  onToggleSelect,
  selectAllChecked,
  selectAllIndeterminate,
  onSelectAllChange,
  onEdit,
  onDelete,
}: FXConversionTableProps) {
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
            <TableHead>{t('common.from')}</TableHead>
            <TableHead className="text-center">&rarr;</TableHead>
            <TableHead>{t('common.to')}</TableHead>
            <TableHead>{t('common.transactionCost')}</TableHead>
            <TableHead>{t('common.remarks')}</TableHead>
            <TableHead className="text-right pr-6">
              {t('common.actions')}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {fxConversions.map((fxConversion) => {
            const hasTags = fxConversion.tags && fxConversion.tags.length > 0;
            const isSelected = selectedIds.has(fxConversion.id);

            return (
              <React.Fragment key={fxConversion.id}>
                <TableRow
                  className={`${hasTags ? 'border-b-0' : ''} ${isSelected ? 'bg-blue-50' : ''} transition-colors`}
                >
                  <TableCell className="w-4 pl-6">
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={(checked) =>
                        onToggleSelect(fxConversion.id, !!checked)
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <div>
                      <div>
                        {format(new Date(fxConversion.date), 'MMM dd, yyyy')}
                      </div>
                      <div className="text-xs text-gray-500">
                        {format(new Date(fxConversion.date), 'hh:mm a')}
                      </div>
                      {fxConversion.recurringFXConversionId && (
                        <Badge variant="outline" className="text-xs mt-1">
                          <Repeat className="w-3 h-3 mr-1" />
                          {t('common.recurring')}
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="text-red-600">
                      -{formatNumberClean(fxConversion.fromAmount)}{' '}
                      {fxConversion.fromCurrency}
                    </div>
                  </TableCell>
                  <TableCell className="text-center">
                    <ArrowRightLeft className="w-4 h-4 mx-auto text-gray-400" />
                  </TableCell>
                  <TableCell>
                    <div className="text-green-600">
                      +{formatNumberClean(fxConversion.toAmount)}{' '}
                      {fxConversion.toCurrency}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="text-gray-600">
                      {fxConversion.transactionCost.gt(0) ? (
                        <>
                          -{formatNumberClean(fxConversion.transactionCost)}{' '}
                          {fxConversion.transactionCostCurrency}
                        </>
                      ) : (
                        '-'
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="max-w-xs truncate text-sm text-gray-600">
                      {fxConversion.remarks || '-'}
                    </div>
                  </TableCell>
                  <TableCell className="text-right pr-6">
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onEdit(fxConversion)}
                      >
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onDelete(fxConversion.id)}
                      >
                        <Trash2 className="w-4 h-4 text-red-600" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
                {hasTags && (
                  <TableRow className="border-b">
                    <TableCell
                      colSpan={8}
                      className="py-2 bg-gray-50/50 pl-6 pr-6"
                    >
                      <TagDisplay
                        tags={tags}
                        selectedTagIds={fxConversion.tags!}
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
