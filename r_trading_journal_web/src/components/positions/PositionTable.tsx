import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowLeftRight, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Position, PositionMetadata, Tag } from '../../types';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ds-primitives/table';
import { Checkbox } from '../ds-primitives/checkbox';
import { Button } from '../ds-primitives/button';
import {
  formatCurrency,
  formatNumberClean,
  formatPriceCompact,
  toBaseCurrency,
} from '../../utils/calculations';
import { formatDecimal } from '../../utils/decimal';
import { formatDate } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { TagDisplay } from '../TagDisplay';

export type OpenPositionSortBy =
  | 'entryDate'
  | 'totalPnl'
  | 'percentOfNav'
  | 'positionSizeInR';
export type OpenPositionSortDir = 'asc' | 'desc';

interface PositionTableProps {
  positions: Position[];
  tags: Tag[];
  baseCurrency: string;
  fxRates: Record<string, number> | null;
  /**
   * Selected position IDs (NOT tickers — multiple positions can share a
   * ticker, e.g. a long-term and a swing position on AAPL, or a closed
   * AAPL alongside a fresh re-buy).
   */
  selectedIds: Set<string>;
  onToggleSelect: (id: string, checked: boolean) => void;
  selectAllChecked: boolean;
  selectAllIndeterminate?: boolean;
  onSelectAllChange: (checked: boolean) => void;
  onView: (position: Position) => void;
  onAddTransaction: (positionId: string) => void;
  positionMetadata: Record<string, PositionMetadata>;
  /** `null` → no explicit sort; rows render in the parent's default order. */
  sortBy: OpenPositionSortBy | null;
  sortDir: OpenPositionSortDir;
  onSortChange: (sortBy: OpenPositionSortBy) => void;
}

export function PositionTable({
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
  positionMetadata,
  sortBy,
  sortDir,
  onSortChange,
}: PositionTableProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';

  const renderSortIcon = (column: OpenPositionSortBy) => {
    if (column !== sortBy) {
      return <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3.5 w-3.5" />
    ) : (
      <ArrowDown className="h-3.5 w-3.5" />
    );
  };

  const renderSortableHeader = (
    column: OpenPositionSortBy,
    label: string,
    align: 'left' | 'right' = 'right',
  ) => (
    <button
      type="button"
      onClick={() => onSortChange(column)}
      className={`inline-flex items-center gap-1 hover:text-fg transition-colors ${align === 'right' ? 'justify-end w-full' : ''}`}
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
            <TableHead className="w-[90px]">
              {renderSortableHeader(
                'entryDate',
                t('positions.entryDate'),
                'left',
              )}
            </TableHead>
            <TableHead>{t('positions.ticker')}</TableHead>
            <TableHead className="text-right">{t('positions.qty')}</TableHead>
            <TableHead className="text-right w-[110px]">
              {t('positions.entry')}
            </TableHead>
            <TableHead className="text-right w-[110px]">
              {t('positions.current')}
            </TableHead>
            <TableHead className="text-right w-[140px]">
              {renderSortableHeader('totalPnl', t('positions.totalPnl'))}
            </TableHead>
            <TableHead className="text-right w-[100px]">
              {renderSortableHeader('percentOfNav', t('positions.percentNAV'))}
            </TableHead>
            <TableHead className="text-right w-[100px]">
              {renderSortableHeader('positionSizeInR', t('positions.sizeR'))}
            </TableHead>
            <TableHead className="text-right w-[100px]">
              {t('positions.currStop')}
            </TableHead>
            <TableHead className="w-12 pr-6"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {positions.map((position) => {
            const entryDate = new Date(position.entryDate);
            const isSelected = selectedIds.has(position.id);
            const metadata = positionMetadata[position.ticker];
            const currentStop =
              metadata?.currentStopLoss ?? metadata?.initialStopLoss;

            return (
              <TableRow
                key={position.id}
                className={`cursor-pointer transition-colors ${isSelected ? 'bg-blue-50' : 'hover:bg-surface-sunken/50'}`}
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
                <TableCell className="whitespace-nowrap">
                  {formatDate(entryDate, tz)}
                </TableCell>
                <TableCell>
                  <div>
                    <div className="font-medium">{position.ticker}</div>
                    <div className="text-xs text-fg-muted">
                      {position.assetType}
                      {metadata?.currency && <> &middot; {metadata.currency}</>}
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
                <TableCell className="text-right">
                  {formatNumberClean(position.quantity)}
                </TableCell>
                <TableCell className="text-right">
                  {formatPriceCompact(position.avgEntry)}
                </TableCell>
                <TableCell className="text-right">
                  {formatPriceCompact(position.currentPrice)}
                </TableCell>
                <TableCell className="text-right">
                  {(() => {
                    const pnlInBase = toBaseCurrency(
                      position.totalPnl,
                      position.currency,
                      baseCurrency,
                      fxRates,
                    );
                    const showSecondary = position.currency !== baseCurrency;
                    const displayPnl = pnlInBase ?? position.totalPnl;
                    const displayCurrency =
                      pnlInBase !== null ? baseCurrency : position.currency;
                    return (
                      <>
                        <span
                          className={
                            position.totalPnl.gte(0)
                              ? 'text-green-600'
                              : 'text-red-600'
                          }
                        >
                          {formatCurrency(displayPnl, displayCurrency)}
                        </span>
                        {showSecondary && pnlInBase !== null && (
                          <div className="text-xs text-fg-muted">
                            {formatCurrency(
                              position.totalPnl,
                              position.currency,
                            )}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </TableCell>
                <TableCell className="text-right">
                  {formatDecimal(position.percentOfNav, {
                    minDp: 2,
                    maxDp: 2,
                    grouping: false,
                  })}
                  %
                </TableCell>
                <TableCell className="text-right">
                  {position.positionSizeInR !== null
                    ? `${formatNumberClean(position.positionSizeInR, 2)}R`
                    : '-'}
                </TableCell>
                <TableCell className="text-right">
                  {currentStop ? formatNumberClean(currentStop) : '-'}
                </TableCell>
                <TableCell
                  className="w-12 pr-6"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Button
                    variant="quiet"
                    size="icon"
                    className="h-8 w-8 text-fg-muted hover:text-fg"
                    onClick={() => onAddTransaction(position.id)}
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
