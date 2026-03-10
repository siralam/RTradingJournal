import { memo } from 'react'
import { Position, Tag } from '../types'
import { Card, CardContent } from './ui/card'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Pencil, TrendingUp, TrendingDown } from 'lucide-react'
import { formatNumberClean } from '../utils/calculations'
import { TagDisplay } from './TagDisplay'

interface PositionCardProps {
  position: Position
  tags: Tag[]
  currency: string
  entryDate: Date | null
  onEdit: () => void
}

export const PositionCard = memo(function PositionCard({ position, tags, currency, entryDate, onEdit }: PositionCardProps) {
  return (
    <Card className="hover:shadow-md transition-shadow">
      <CardContent className="p-4">
        <div className="flex justify-between items-start mb-3">
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-1">
              <span className="font-semibold text-lg">{position.ticker}</span>
              <Badge variant="outline" className="text-xs">{position.assetType}</Badge>
            </div>
            {entryDate && (
              <div className="text-xs text-gray-500">
                Entry: {entryDate.toLocaleDateString()} {entryDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </div>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={onEdit}
            className="h-8 w-8 p-0"
          >
            <Pencil className="w-4 h-4" />
          </Button>
        </div>

        {position.tags.length > 0 && (
          <div className="mb-3">
            <TagDisplay 
              tags={tags} 
              selectedTagIds={position.tags}
              maxVisible={6}
              size="sm"
            />
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <div className="text-gray-500 text-xs">Quantity</div>
            <div className="font-medium">{formatNumberClean(position.units)}</div>
          </div>
          <div>
            <div className="text-gray-500 text-xs">Avg Entry</div>
            <div className="font-medium">{formatNumberClean(position.avgEntry)}</div>
          </div>
          <div>
            <div className="text-gray-500 text-xs">Current Price</div>
            <div className="font-medium">{formatNumberClean(position.currentPrice)}</div>
          </div>
          <div>
            <div className="text-gray-500 text-xs">Market Value</div>
            <div className="font-medium">{formatNumberClean(position.marketValue)}</div>
          </div>
          <div>
            <div className="text-gray-500 text-xs">% of NAV</div>
            <div className="font-medium">{formatNumberClean(position.percentOfNav, 2)}%</div>
          </div>
          <div>
            <div className="text-gray-500 text-xs">Total P&L</div>
            <div className={`font-medium flex items-center gap-1 ${position.totalPnl >= 0 ? 'text-green-600' : 'text-red-600'}`}>
              {position.totalPnl >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
              {formatNumberClean(position.totalPnl)}
            </div>
          </div>
          <div>
            <div className="text-gray-500 text-xs">Unrealised P&L</div>
            <div className="font-medium">{formatNumberClean(position.unrealisedPnl)}</div>
          </div>
          <div>
            <div className="text-gray-500 text-xs">Realised P&L</div>
            <div className="font-medium">{formatNumberClean(position.realisedPnl)}</div>
          </div>
          {position.positionSizeInR !== null && (
            <div>
              <div className="text-gray-500 text-xs">Size</div>
              <div className="font-medium">{formatNumberClean(position.positionSizeInR, 2)}R</div>
            </div>
          )}
          {position.riskInR !== null && (
            <div>
              <div className="text-gray-500 text-xs">Risk</div>
              <div className="font-medium">{formatNumberClean(position.riskInR, 2)}R</div>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
})