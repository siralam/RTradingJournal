import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Position, Tag } from '../types';
import { Card, CardContent } from './ds-primitives/card';
import { Badge } from './ds-primitives/badge';
import { Button } from './ds-primitives/button';
import { TrendingUp, TrendingDown, ArrowLeftRight } from 'lucide-react';
import {
  formatCurrency,
  formatNumberClean,
  formatPriceCompact,
  toBaseCurrency,
} from '../utils/calculations';
import { formatDecimal } from '../utils/decimal';
import { formatDate } from '../utils/datetime';
import { useUserTimezone } from '../hooks';
import { TagDisplay } from './TagDisplay';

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
  const tz = useUserTimezone() ?? 'UTC';

  return (
    <Card
      className="hover:shadow-md transition-shadow cursor-pointer active:scale-[0.99]"
      onClick={onView}
    >
      <CardContent className="p-4">
        <div className="flex justify-between items-start mb-3">
          <div className="min-w-0 flex-1 pr-2">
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
              {positionCurrency && <>{positionCurrency} &middot; </>}
              {entryDate ? formatDate(entryDate, tz) : ''}
            </div>
          </div>
          <div className="flex items-center gap-1">
            <div className="text-right">
              {(() => {
                const posCurrency = positionCurrency ?? position.currency;
                const pnlInBase = toBaseCurrency(
                  position.totalPnl,
                  posCurrency,
                  baseCurrency,
                  fxRates,
                );
                const showSecondary = posCurrency !== baseCurrency;
                const displayPnl = pnlInBase ?? position.totalPnl;
                const displayCurrency =
                  pnlInBase !== null ? baseCurrency : posCurrency;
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
                      {formatCurrency(displayPnl, displayCurrency)}
                    </div>
                    {showSecondary && pnlInBase !== null && (
                      <div className="text-xs text-fg-muted text-right">
                        {formatCurrency(position.totalPnl, posCurrency)}
                      </div>
                    )}
                  </>
                );
              })()}
              <div className="text-xs text-fg-muted">
                {formatDecimal(position.percentOfNav, {
                  minDp: 2,
                  maxDp: 2,
                  grouping: false,
                })}
                {t('common.percentOfNav')}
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

        <div className="grid grid-cols-3 gap-3 text-sm">
          <div>
            <div className="text-fg-muted text-xs">{t('positions.qty')}</div>
            <div className="font-medium">
              {formatNumberClean(position.quantity)}
            </div>
          </div>
          <div>
            <div className="text-fg-muted text-xs">
              {t('positions.avgEntry')}
            </div>
            <div className="font-medium">
              {formatPriceCompact(position.avgEntry)}
            </div>
          </div>
          <div>
            <div className="text-fg-muted text-xs">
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
