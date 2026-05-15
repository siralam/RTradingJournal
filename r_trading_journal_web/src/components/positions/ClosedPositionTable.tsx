import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowLeftRight } from 'lucide-react';
import { ClosedPosition, Tag } from '../../types';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import { Checkbox } from '../ui/checkbox';
import { Button } from '../ui/button';
import { formatNumberClean, formatPriceCompact } from '../../utils/calculations';
import { Decimal } from '../../utils/decimal';
import { TagDisplay } from '../TagDisplay';

function toBaseCurrency(
  value: Decimal,
  currency: string,
  baseCurrency: string,
  fxRates: Record<string, number> | null,
): Decimal | null {
  if (currency === baseCurrency) return value;
  if (!fxRates || fxRates[currency] === undefined) return null;
  return value.times(fxRates[currency]);
}

export type ClosedPositionSortBy =
  | 'entryDate'
  | 'lastTransactionDate'
  | 'realisedPnl';
export type ClosedPositionSortDir = 'asc' | 'desc';
/** null = no explicit sort; backend uses default (entryDate desc, createdAt desc). */
export type ClosedPositionSortByOrNull = ClosedPositionSortBy | null;

interface ClosedPositionTableProps {
  positions: ClosedPosition[];
  tags: Tag[];
  baseCurrency: string;
  fxRates: Record<string, number> | null;
  selectedIds: Set<string>;
  onToggleSelect: (id: string, checked: boolean) => void;
  selectAllChecked: boolean;
  selectAllIndeterminate?: boolean;
  onSelectAllChange: (checked: boolean) => void;
  onView: (position: ClosedPosition) => void;
  onAddTransaction: (ticker: string) => void;
  sortBy: ClosedPositionSortByOrNull;
  sortDir: ClosedPositionSortDir;
  onSortChange: (sortBy: ClosedPositionSortBy) => void;
}

export function ClosedPositionTable({
  positions,
  tags,
  baseCurrency,
  fxRates,
  selectedIds,
  onToggleSelect,
  selectAllChecked,
  selectAllIndeterminate,
  onSelectAllChange,
  onView,
  onAddTransaction,
  sortBy,
  sortDir,
  onSortChange,
}: ClosedPositionTableProps) {
  const { t } = useTranslation();

  const renderSortIcon = (column: ClosedPositionSortBy) => {
    if (column !== sortBy) {
      return <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3.5 w-3.5" />
    ) : (
      <ArrowDown className="h-3.5 w-3.5" />
    );
  };

  const ariaSortFor = (
    column: ClosedPositionSortBy,
  ): 'ascending' | 'descending' | 'none' => {
    if (sortBy === null || column !== sortBy) return 'none';
    return sortDir === 'asc' ? 'ascending' : 'descending';
  };

  const sortLabelFor = (column: ClosedPositionSortBy, label: string) => {
    const state = ariaSortFor(column);
    if (state === 'ascending')
      return t('a11y.sortByAscending', { label });
    if (state === 'descending')
      return t('a11y.sortByDescending', { label });
    return t('a11y.sortByNone', { label });
  };

  const renderSortableHeader = (
    column: ClosedPositionSortBy,
    label: string,
    align: 'left' | 'right' = 'left',
  ) => (
    <button
      type="button"
      onClick={() => onSortChange(column)}
      aria-label={sortLabelFor(column, label)}
      className={`inline-flex items-center gap-1 hover:text-foreground transition-colors ${
        align === 'right' ? 'justify-end w-full' : ''
      }`}
    >
      {label}
      {renderSortIcon(column)}
    </button>
  );

  return (
    <div className="overflow-x-auto hidden md:block -mx-6">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-10 pl-6">
              <Checkbox
                checked={
                  selectAllIndeterminate ? 'indeterminate' : selectAllChecked
                }
                onCheckedChange={(checked) => onSelectAllChange(!!checked)}
              />
            </TableHead>
            <TableHead className="w-[90px]" aria-sort={ariaSortFor('entryDate')}>
              {renderSortableHeader('entryDate', t('positions.entryDate'))}
            </TableHead>
            <TableHead>{t('positions.ticker')}</TableHead>
            <TableHead aria-sort={ariaSortFor('lastTransactionDate')}>
              {renderSortableHeader(
                'lastTransactionDate',
                t('positions.lastTransactionDate'),
              )}
            </TableHead>
            <TableHead
              aria-sort={ariaSortFor('realisedPnl')}
              className="text-right w-[140px]"
            >
              {renderSortableHeader(
                'realisedPnl',
                t('positions.realisedPnl'),
                'right',
              )}
            </TableHead>
            <TableHead className="w-12 pr-6"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {positions.map((position) => {
            const isSelected = selectedIds.has(position.id);
            const entryDate = new Date(position.entryDate);
            const lastTxn = position.lastTransactionDate
              ? new Date(position.lastTransactionDate)
              : null;

            return (
              <TableRow
                key={position.id}
                className={`cursor-pointer transition-colors ${
                  isSelected ? 'bg-blue-50' : 'hover:bg-muted/50'
                }`}
                onClick={() => onView(position)}
              >
                <TableCell
                  className="w-10 pl-6"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Checkbox
                    checked={isSelected}
                    onCheckedChange={(checked) =>
                      onToggleSelect(position.id, !!checked)
                    }
                  />
                </TableCell>
                <TableCell>{entryDate.toLocaleDateString()}</TableCell>
                <TableCell>
                  <div>
                    <div className="font-medium">{position.ticker}</div>
                    <div className="text-xs text-muted-foreground">
                      {position.assetType}
                      {position.currency && <> &middot; {position.currency}</>}
                    </div>
                    {position.tags.length > 0 && (
                      <div className="mt-1.5">
                        <TagDisplay
                          tags={tags}
                          selectedTagIds={position.tags}
                          maxVisible={3}
                         
                        />
                      </div>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  {lastTxn ? lastTxn.toLocaleDateString() : '-'}
                </TableCell>
                <TableCell className="text-right">
                  {(() => {
                    const pnlInBase = toBaseCurrency(position.realisedPnl, position.currency, baseCurrency, fxRates);
                    const showSecondary = position.currency !== baseCurrency;
                    const displayPnl = pnlInBase ?? position.realisedPnl;
                    const displayCurrency = pnlInBase !== null ? baseCurrency : position.currency;
                    return (
                      <>
                        <span
                          className={
                            position.realisedPnl.gte(0)
                              ? 'text-green-600'
                              : 'text-red-600'
                          }
                        >
                          {formatPriceCompact(displayPnl)} {displayCurrency}
                        </span>
                        {showSecondary && pnlInBase !== null && (
                          <div className="text-xs text-muted-foreground">
                            {formatPriceCompact(position.realisedPnl)} {position.currency}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </TableCell>
                <TableCell
                  className="w-12 pr-6"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground hover:text-foreground"
                    onClick={() => onAddTransaction(position.ticker)}
                    title={t('actions.addTransaction')}
                    aria-label={t('actions.addTransaction')}
                  >
                    <ArrowLeftRight className="h-4 w-4" />
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
