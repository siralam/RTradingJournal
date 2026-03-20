import { Position, Tag } from '../../types'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'
import { Checkbox } from '../ui/checkbox'
import { formatNumberClean } from '../../utils/calculations'

interface PositionTableProps {
  positions: Position[]
  tags: Tag[]
  selectedIds: Set<string>
  onToggleSelect: (ticker: string, checked: boolean) => void
  selectAllChecked: boolean
  selectAllIndeterminate?: boolean
  onSelectAllChange: (checked: boolean) => void
  onView: (position: Position) => void
  getEntryDateTime: (ticker: string) => Date | null
  positionMetadata: Record<string, any>
}

export function PositionTable({
  positions, tags, selectedIds, onToggleSelect,
  selectAllChecked, selectAllIndeterminate, onSelectAllChange,
  onView, getEntryDateTime, positionMetadata,
}: PositionTableProps) {
  return (
    <div className="overflow-x-auto hidden md:block -mx-6">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10 pl-6">
              <Checkbox
                checked={selectAllIndeterminate ? "indeterminate" : selectAllChecked}
                onCheckedChange={(checked) => onSelectAllChange(!!checked)}
              />
            </TableHead>
            <TableHead>Ticker</TableHead>
            <TableHead className="text-right">Qty</TableHead>
            <TableHead className="text-right">Current</TableHead>
            <TableHead className="text-right">Total P&L</TableHead>
            <TableHead className="text-right">% NAV</TableHead>
            <TableHead className="text-right">Size (R)</TableHead>
            <TableHead className="text-right pr-6">Curr. Stop</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {positions.map(position => {
            const entryDate = getEntryDateTime(position.ticker)
            const isSelected = selectedIds.has(position.ticker)
            const metadata = positionMetadata[position.ticker]
            const currentStop = metadata?.currentStopLoss ?? metadata?.initialStopLoss

            return (
              <TableRow
                key={position.ticker}
                className={`cursor-pointer transition-colors ${isSelected ? 'bg-blue-50' : 'hover:bg-muted/50'}`}
                onClick={() => onView(position)}
              >
                <TableCell className="w-10 pl-6" onClick={(e) => e.stopPropagation()}>
                  <Checkbox
                    checked={isSelected}
                    onCheckedChange={(checked) => onToggleSelect(position.ticker, !!checked)}
                  />
                </TableCell>
                <TableCell>
                  <div>
                    <div className="font-medium">{position.ticker}</div>
                    <div className="text-xs text-muted-foreground">
                      {position.assetType}
                      {metadata?.currency && <> &middot; {metadata.currency}</>}
                      {entryDate && (
                        <> &middot; {entryDate.toLocaleDateString()}</>
                      )}
                    </div>
                  </div>
                </TableCell>
                <TableCell className="text-right">{formatNumberClean(position.units)}</TableCell>
                <TableCell className="text-right">{formatNumberClean(position.currentPrice)}</TableCell>
                <TableCell className="text-right">
                  <span className={position.totalPnl >= 0 ? 'text-green-600' : 'text-red-600'}>
                    {formatNumberClean(position.totalPnl)}
                  </span>
                </TableCell>
                <TableCell className="text-right">
                  {formatNumberClean(position.percentOfNav, 2)}%
                </TableCell>
                <TableCell className="text-right">
                  {position.positionSizeInR !== null ? `${formatNumberClean(position.positionSizeInR, 2)}R` : '-'}
                </TableCell>
                <TableCell className="text-right pr-6">
                  {currentStop ? formatNumberClean(currentStop) : '-'}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
