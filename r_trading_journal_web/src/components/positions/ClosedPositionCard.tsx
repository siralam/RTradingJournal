import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeftRight, TrendingDown, TrendingUp } from 'lucide-react';
import { ClosedPosition, Tag } from '../../types';
import { Card, CardContent } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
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

  const entryDate = new Date(position.entryDate);
  const lastTxn = position.lastTransactionDate
    ? new Date(position.lastTransactionDate)
    : null;
  const isPositive = position.realisedPnl.gte(0);
  const pnlInBase = toBaseCurrency(position.realisedPnl, position.currency, baseCurrency, fxRates);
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
          <div className="flex-1">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-lg">{position.ticker}</span>
              <Badge variant="outline" className="text-xs">
                {position.assetType}
              </Badge>
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">
              {position.currency && <>{position.currency} &middot; </>}
              {entryDate.toLocaleDateString()}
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
                {formatPriceCompact(displayPnl)} {displayCurrency}
              </div>
              {showSecondary && pnlInBase !== null && (
                <div className="text-xs text-muted-foreground text-right">
                  {formatPriceCompact(position.realisedPnl)} {position.currency}
                </div>
              )}
              <div className="text-xs text-muted-foreground">
                {t('positions.realisedPnl')}
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 -mr-1 text-muted-foreground hover:text-foreground"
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
            <div className="text-muted-foreground text-xs">
              {t('positions.entryDate')}
            </div>
            <div className="font-medium">{entryDate.toLocaleDateString()}</div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">
              {t('positions.lastTransactionDate')}
            </div>
            <div className="font-medium">
              {lastTxn ? lastTxn.toLocaleDateString() : '-'}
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
