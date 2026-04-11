import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Position, Tag } from '../types'
import { Card, CardContent } from './ui/card'
import { Badge } from './ui/badge'
import { TrendingUp, TrendingDown } from 'lucide-react'
import { formatNumberClean } from '../utils/calculations'
import { TagDisplay } from './TagDisplay'

interface PositionCardProps {
  position: Position
  tags: Tag[]
  currency: string
  positionCurrency?: string
  entryDate: Date | null
  onView: () => void
}

export const PositionCard = memo(function PositionCard({ position, tags, currency, positionCurrency, entryDate, onView }: PositionCardProps) {
  const { t } = useTranslation()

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
              <Badge variant="outline" className="text-xs">{position.assetType}</Badge>
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">
              {positionCurrency && <>{positionCurrency} &middot; </>}
              {entryDate ? entryDate.toLocaleDateString() : ''}
            </div>
          </div>
          <div className="text-right">
            <div className={`font-semibold flex items-center gap-1 justify-end ${position.totalPnl >= 0 ? 'text-green-600' : 'text-red-600'}`}>
              {position.totalPnl >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
              {formatNumberClean(position.totalPnl)}
            </div>
            <div className="text-xs text-muted-foreground">
              {formatNumberClean(position.percentOfNav, 2)}{t('common.percentOfNav')}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 text-sm">
          <div>
            <div className="text-muted-foreground text-xs">{t('positions.qty')}</div>
            <div className="font-medium">{formatNumberClean(position.units)}</div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">{t('positions.avgEntry')}</div>
            <div className="font-medium">{formatNumberClean(position.avgEntry)}</div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">{t('positions.current')}</div>
            <div className="font-medium">{formatNumberClean(position.currentPrice)}</div>
          </div>
        </div>

        {position.tags.length > 0 && (
          <div className="mt-3 pt-2 border-t">
            <TagDisplay tags={tags} selectedTagIds={position.tags} maxVisible={4} size="sm" />
          </div>
        )}
      </CardContent>
    </Card>
  )
})
