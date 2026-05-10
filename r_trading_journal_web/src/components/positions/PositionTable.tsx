import { useTranslation } from 'react-i18next';
import { ArrowLeftRight } from 'lucide-react';
import { Position, PositionMetadata, Tag } from '../../types';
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
import {
  formatNumberClean,
  formatPriceCompact,
} from '../../utils/calculations';
import { formatDecimal } from '../../utils/decimal';
import { TagDisplay } from '../TagDisplay';

interface PositionTableProps {
  positions: Position[];
  tags: Tag[];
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
  onAddTransaction: (ticker: string) => void;
  positionMetadata: Record<string, PositionMetadata>;
}

export function PositionTable({
  positions,
  tags,
  selectedIds,
  onToggleSelect,
  selectAllChecked,
  selectAllIndeterminate,
  onSelectAllChange,
  onView,
  onAddTransaction,
  positionMetadata,
}: PositionTableProps) {
  const { t } = useTranslation();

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
            <TableHead>{t('positions.ticker')}</TableHead>
            <TableHead className="text-right">{t('positions.qty')}</TableHead>
            <TableHead className="text-right w-[110px]">
              {t('positions.entry')}
            </TableHead>
            <TableHead className="text-right w-[110px]">
              {t('positions.current')}
            </TableHead>
            <TableHead className="text-right w-[110px]">
              {t('positions.totalPnl')}
            </TableHead>
            <TableHead className="text-right">
              {t('positions.percentNAV')}
            </TableHead>
            <TableHead className="text-right">{t('positions.sizeR')}</TableHead>
            <TableHead className="text-right">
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
                className={`cursor-pointer transition-colors ${isSelected ? 'bg-blue-50' : 'hover:bg-muted/50'}`}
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
                <TableCell>
                  <div>
                    <div className="font-medium">{position.ticker}</div>
                    <div className="text-xs text-muted-foreground">
                      {position.assetType}
                      {metadata?.currency && <> &middot; {metadata.currency}</>}
                      <> &middot; {entryDate.toLocaleDateString()}</>
                    </div>
                    {position.tags.length > 0 && (
                      <div className="mt-1.5">
                        <TagDisplay
                          tags={tags}
                          selectedTagIds={position.tags}
                          maxVisible={3}
                          size="sm"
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
                  <span
                    className={
                      position.totalPnl.gte(0)
                        ? 'text-green-600'
                        : 'text-red-600'
                    }
                  >
                    {formatNumberClean(position.totalPnl)}
                  </span>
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
