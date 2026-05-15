import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Position, Tag } from '../types';
import { Card, CardContent } from './ui/card';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { TrendingUp, TrendingDown, ArrowLeftRight } from 'lucide-react';
import { formatNumberClean, formatPriceCompact } from '../utils/calculations';
import { Decimal, formatDecimal } from '../utils/decimal';
import { TagDisplay } from './TagDisplay';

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

interface PositionCardProps {
  position: Position;
  tags: Tag[];
  currency: string;
  positionCurrency?: string;
  baseCurrency: string;
  fxRates: Record<string, number> | null;
  entryDate: Date | null;
  onView: () => void;
  onAddTransaction: () => void;
}

export const PositionCard = memo(function PositionCard({
  position,
  tags,
  currency: _currency,
  positionCurrency,
  baseCurrency,
  fxRates,
  entryDate,
  onView,
  onAddTransaction,
}: PositionCardProps) {
  const { t } = useTranslation();

  return (
    <Card
      className="hover:shadow-md transition-shadow cursor-pointer active:scale-[0.99]"
      onClick={onView}
    >
      <CardContent className="p-4">
        <div className="flex justify-between items-start mb-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-lg">{position.ticker}</span>
              <Badge variant="outline" className="text-xs">
                {position.assetType}
              </Badge>
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">
              {positionCurrency && <>{positionCurrency} &middot; </>}
              {entryDate ? entryDate.toLocaleDateString() : ''}
            </div>
          </div>
          <div className="flex items-center gap-1">
            <div className="text-right">
              {(() => {
                const posCurrency = positionCurrency ?? position.currency;
                const pnlInBase = toBaseCurrency(position.totalPnl, posCurrency, baseCurrency, fxRates);
                const showSecondary = posCurrency !== baseCurrency;
                const displayPnl = pnlInBase ?? position.totalPnl;
                const displayCurrency = pnlInBase !== null ? baseCurrency : posCurrency;
                return (
                  <>
                    <div
                      className={`font-semibold flex items-center gap-1 justify-end ${position.totalPnl.gte(0) ? 'text-green-600' : 'text-red-600'}`}
                    >
                      {position.totalPnl.gte(0) ? (
                        <TrendingUp className="w-3 h-3" />
                      ) : (
                        <TrendingDown className="w-3 h-3" />
                      )}
                      {formatPriceCompact(displayPnl)} {displayCurrency}
                    </div>
                    {showSecondary && pnlInBase !== null && (
                      <div className="text-xs text-muted-foreground text-right">
                        {formatPriceCompact(position.totalPnl)} {posCurrency}
                      </div>
                    )}
                  </>
                );
              })()}
              <div className="text-xs text-muted-foreground">
                {formatDecimal(position.percentOfNav, {
                  minDp: 2,
                  maxDp: 2,
                  grouping: false,
                })}
                {t('common.percentOfNav')}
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

        <div className="grid grid-cols-3 gap-3 text-sm">
          <div>
            <div className="text-muted-foreground text-xs">
              {t('positions.qty')}
            </div>
            <div className="font-medium">
              {formatNumberClean(position.quantity)}
            </div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">
              {t('positions.avgEntry')}
            </div>
            <div className="font-medium">
              {formatPriceCompact(position.avgEntry)}
            </div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">
              {t('positions.current')}
            </div>
            <div className="font-medium">
              {formatPriceCompact(position.currentPrice)}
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
