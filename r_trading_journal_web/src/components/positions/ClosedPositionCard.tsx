import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeftRight, TrendingDown, TrendingUp } from 'lucide-react';
import { ClosedPosition, Tag } from '../../types';
import { Card, CardContent } from '../ds-primitives/card';
import { Badge } from '../ds-primitives/badge';
import { Button } from '../ds-primitives/button';
import { Checkbox } from '../ds-primitives/checkbox';
import { formatCurrency, toBaseCurrency } from '../../utils/calculations';
import { formatDate } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { TagDisplay } from '../TagDisplay';

interface ClosedPositionCardProps {
  position: ClosedPosition;
  tags: Tag[];
  baseCurrency: string;
  fxRates: Record<string, number> | null;
  isSelected: boolean;
  onToggleSelect: (checked: boolean) => void;
  onView: () => void;
  onAddTransaction: () => void;
}

export const ClosedPositionCard = memo(function ClosedPositionCard({
  position,
  tags,
  baseCurrency,
  fxRates,
  isSelected,
  onToggleSelect,
  onView,
  onAddTransaction,
}: ClosedPositionCardProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';

  const entryDate = new Date(position.entryDate);
  const lastTxn = position.lastTransactionDate
    ? new Date(position.lastTransactionDate)
    : null;
  const isPositive = position.realisedPnl.gte(0);
  const pnlInBase = toBaseCurrency(
    position.realisedPnl,
    position.currency,
    baseCurrency,
    fxRates,
  );
  const showSecondary = position.currency !== baseCurrency;
  const displayPnl = pnlInBase ?? position.realisedPnl;
  const displayCurrency = pnlInBase !== null ? baseCurrency : position.currency;

  return (
    <Card
      className={`hover:shadow-md transition-shadow cursor-pointer active:scale-[0.99] ${
        isSelected ? 'ring-2 ring-primary' : ''
      }`}
      onClick={onView}
    >
      <CardContent className="p-4">
        <div className="flex justify-between items-start mb-3 gap-2">
          <div className="pt-0.5" onClick={(e) => e.stopPropagation()}>
            <Checkbox
              checked={isSelected}
              onCheckedChange={(checked) => onToggleSelect(!!checked)}
              aria-label={position.ticker}
            />
          </div>
          <div className="flex-1 min-w-0 pr-2">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-lg">{position.ticker}</span>
              <Badge variant="outline" className="text-xs">
                {position.assetType}
              </Badge>
            </div>
            {position.assetName && (
              <div
                className="truncate text-xs text-fg-muted mt-0.5"
                title={position.assetName}
              >
                {position.assetName}
              </div>
            )}
            <div className="text-xs text-fg-muted mt-0.5">
              {position.currency && <>{position.currency} &middot; </>}
              {formatDate(entryDate, tz)}
            </div>
          </div>
          <div className="flex items-center gap-1">
            <div className="text-right">
              <div
                className={`font-semibold flex items-center gap-1 justify-end ${
                  isPositive ? 'text-green-600' : 'text-red-600'
                }`}
              >
                {isPositive ? (
                  <TrendingUp className="w-3 h-3" />
                ) : (
                  <TrendingDown className="w-3 h-3" />
                )}
                {formatCurrency(displayPnl, displayCurrency)}
              </div>
              {showSecondary && pnlInBase !== null && (
                <div className="text-xs text-fg-muted text-right">
                  {formatCurrency(position.realisedPnl, position.currency)}
                </div>
              )}
              <div className="text-xs text-fg-muted">
                {t('positions.realisedPnl')}
              </div>
            </div>
            <Button
              variant="quiet"
              size="icon"
              className="h-8 w-8 -mr-1 text-fg-muted hover:text-fg"
              onClick={(e) => {
                e.stopPropagation();
                onAddTransaction();
              }}
              title={t('actions.addTransaction')}
              aria-label={t('actions.addTransaction')}
            >
              <ArrowLeftRight className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <div className="text-fg-muted text-xs">
              {t('positions.entryDate')}
            </div>
            <div className="font-medium">{formatDate(entryDate, tz)}</div>
          </div>
          <div>
            <div className="text-fg-muted text-xs">
              {t('positions.lastTransactionDate')}
            </div>
            <div className="font-medium">
              {lastTxn ? formatDate(lastTxn, tz) : '-'}
            </div>
          </div>
        </div>

        {position.tags.length > 0 && (
          <div className="mt-3 pt-2 border-t">
            <TagDisplay
              tags={tags}
              selectedTagIds={position.tags}
              maxVisible={4}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
});
