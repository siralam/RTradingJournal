import { Position, Tag } from '../../types'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Separator } from '../ui/separator'
import { TagDisplay } from '../TagDisplay'
import { formatNumberClean } from '../../utils/calculations'
import { Pencil, Trash2, TrendingUp, TrendingDown, Calendar, Building2 } from 'lucide-react'

interface PositionDetailDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  position: Position | null
  positionRecord: any | null
  metadata: any
  tags: Tag[]
  currency: string
  entryDateTime: Date | null
  transactionCount: number
  onEdit: () => void
  onDelete: () => Promise<void>
  isDeleting: boolean
}

function MetricItem({
  label,
  value,
  className = '',
  icon,
}: {
  label: string
  value: string
  className?: string
  icon?: React.ReactNode
}) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-sm font-semibold flex items-center gap-1 ${className}`}>
        {icon}
        {value}
      </div>
    </div>
  )
}

export function PositionDetailDialog({
  isOpen, onOpenChange, position, positionRecord, metadata, tags, currency,
  entryDateTime, transactionCount, onEdit, onDelete, isDeleting,
}: PositionDetailDialogProps) {
  if (!position) return null

  const exchange = metadata?.exchange || positionRecord?.exchange || ''
  const positionCurrency = metadata?.currency || positionRecord?.currency || ''
  const initialStopLoss = metadata?.initialStopLoss ?? positionRecord?.initialStopLoss
  const currentStopLoss = metadata?.currentStopLoss ?? positionRecord?.currentStopLoss
  const remarks = metadata?.remarks ?? positionRecord?.remarks ?? ''
  const exitDate = positionRecord?.exitDate

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <DialogTitle className="text-2xl font-bold">{position.ticker}</DialogTitle>
            <Badge variant="outline">{position.assetType}</Badge>
            <Badge variant={position.isOpen ? 'default' : 'secondary'}>
              {position.isOpen ? 'Open' : 'Closed'}
            </Badge>
          </div>
          <div className="flex items-center gap-4 text-sm text-muted-foreground mt-1">
            {exchange && (
              <span className="flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5" />
                {exchange}
              </span>
            )}
            {positionCurrency && (
              <span className="font-medium">{positionCurrency}</span>
            )}
            {entryDateTime && (
              <span className="flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" />
                {entryDateTime.toLocaleDateString()}{' '}
                {entryDateTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>
        </DialogHeader>

        {position.tags.length > 0 && (
          <div className="mt-1">
            <TagDisplay tags={tags} selectedTagIds={position.tags} maxVisible={10} size="sm" />
          </div>
        )}

        <Separator />

        <div>
          <h4 className="text-sm font-medium text-muted-foreground mb-3">Position Summary</h4>
          <div className="grid grid-cols-3 gap-4">
            <MetricItem label="Quantity" value={formatNumberClean(position.units)} />
            <MetricItem label="Avg Entry" value={formatNumberClean(position.avgEntry)} />
            <MetricItem label="Current Price" value={formatNumberClean(position.currentPrice)} />
            <MetricItem label="Market Value" value={formatNumberClean(position.marketValue)} />
            <MetricItem label="% of NAV" value={`${formatNumberClean(position.percentOfNav, 2)}%`} />
            <MetricItem label="Transactions" value={transactionCount.toString()} />
          </div>
        </div>

        <Separator />

        <div>
          <h4 className="text-sm font-medium text-muted-foreground mb-3">Performance</h4>
          <div className="grid grid-cols-3 gap-4">
            <MetricItem
              label="Total P&L"
              value={formatNumberClean(position.totalPnl)}
              className={position.totalPnl >= 0 ? 'text-green-600' : 'text-red-600'}
              icon={position.totalPnl >= 0 ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
            />
            <MetricItem
              label="Unrealised"
              value={formatNumberClean(position.unrealisedPnl)}
              className={position.unrealisedPnl >= 0 ? 'text-green-600' : 'text-red-600'}
            />
            <MetricItem
              label="Realised"
              value={formatNumberClean(position.realisedPnl)}
              className={position.realisedPnl >= 0 ? 'text-green-600' : 'text-red-600'}
            />
          </div>
        </div>

        <Separator />

        <div>
          <h4 className="text-sm font-medium text-muted-foreground mb-3">Risk</h4>
          <div className="grid grid-cols-2 gap-4">
            <MetricItem
              label="Position Size (R)"
              value={position.positionSizeInR !== null ? `${formatNumberClean(position.positionSizeInR, 2)}R` : '-'}
            />
            <MetricItem
              label="Current Risk (R)"
              value={position.riskInR !== null ? `${formatNumberClean(position.riskInR, 2)}R` : '-'}
            />
            <MetricItem
              label="Initial Stop Loss"
              value={initialStopLoss ? formatNumberClean(initialStopLoss) : '-'}
            />
            <MetricItem
              label="Current Stop Loss"
              value={currentStopLoss ? formatNumberClean(currentStopLoss) : '-'}
            />
          </div>
        </div>

        {exitDate && (
          <>
            <Separator />
            <div>
              <h4 className="text-sm font-medium text-muted-foreground mb-3">Dates</h4>
              <div className="grid grid-cols-2 gap-4">
                {entryDateTime && (
                  <MetricItem label="Entry Date" value={entryDateTime.toLocaleDateString()} />
                )}
                <MetricItem label="Exit Date" value={new Date(exitDate).toLocaleDateString()} />
              </div>
            </div>
          </>
        )}

        {remarks && (
          <>
            <Separator />
            <div>
              <h4 className="text-sm font-medium text-muted-foreground mb-2">Remarks</h4>
              <p className="text-sm text-foreground whitespace-pre-wrap">{remarks}</p>
            </div>
          </>
        )}

        <Separator />

        <div className="flex gap-2">
          <Button onClick={onEdit} className="flex-1" variant="outline">
            <Pencil className="w-4 h-4 mr-2" />
            Edit
          </Button>
          <Button
            onClick={onDelete}
            variant="destructive"
            disabled={isDeleting}
          >
            <Trash2 className="w-4 h-4 mr-2" />
            {isDeleting ? 'Deleting...' : 'Delete'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
