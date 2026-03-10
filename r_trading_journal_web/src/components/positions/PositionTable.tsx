import { Position, Tag } from '../../types'
import { Button } from '../ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'
import { Checkbox } from '../ui/checkbox'
import { TagDisplay } from '../TagDisplay'
import { Pencil } from 'lucide-react'
import { formatNumberClean } from '../../utils/calculations'

interface PositionTableProps {
  positions: Position[]
  tags: Tag[]
  selectedIds: Set<string>
  onToggleSelect: (ticker: string, checked: boolean) => void
  selectAllChecked: boolean
  selectAllIndeterminate?: boolean
  onSelectAllChange: (checked: boolean) => void

  onEdit: (position: Position) => void
  getEntryDateTime: (ticker: string) => Date | null
}

export function PositionTable({
  positions, tags, selectedIds, onToggleSelect,
  selectAllChecked, selectAllIndeterminate, onSelectAllChange,
  onEdit, getEntryDateTime,
}: PositionTableProps) {
  return (
    <div className="overflow-x-auto hidden md:block -mx-6">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-4 pl-6">
              <Checkbox
                checked={selectAllIndeterminate ? "indeterminate" : selectAllChecked}
                onCheckedChange={(checked) => onSelectAllChange(!!checked)}
              />
            </TableHead>
            <TableHead>Ticker</TableHead>
            <TableHead className="text-right">Quantity</TableHead>
            <TableHead className="text-right">Avg. Entry</TableHead>
            <TableHead className="text-right">Current</TableHead>
            <TableHead className="text-right">Market Value</TableHead>
            <TableHead className="text-right">% of NAV</TableHead>
            <TableHead className="text-right">Total P&L</TableHead>
            <TableHead className="text-right">Unrealised</TableHead>
            <TableHead className="text-right">Realised</TableHead>
            <TableHead className="text-right">Size (R)</TableHead>
            <TableHead className="text-right">Risk (R)</TableHead>
            <TableHead className="pr-6"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {positions.map(position => {
            const entryDate = getEntryDateTime(position.ticker)
            const hasTags = position.tags.length > 0
            const isSelected = selectedIds.has(position.ticker)

            return (
              <>
                <TableRow
                  key={position.ticker}
                  className={`${hasTags ? 'border-b-0' : ''} ${isSelected ? 'bg-blue-50' : ''} transition-colors`}
                >
                  <TableCell className="w-4 pl-6">
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={(checked) => onToggleSelect(position.ticker, !!checked)}
                    />
                  </TableCell>
                  <TableCell>
                    <div>
                      <div>{position.ticker}</div>
                      <div className="text-xs text-gray-500">
                        {position.assetType}
                        {entryDate && (
                          <> • {entryDate.toLocaleDateString()} {entryDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</>
                        )}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-right">{formatNumberClean(position.units)}</TableCell>
                  <TableCell className="text-right">{formatNumberClean(position.avgEntry)}</TableCell>
                  <TableCell className="text-right">{formatNumberClean(position.currentPrice)}</TableCell>
                  <TableCell className="text-right">{formatNumberClean(position.marketValue)}</TableCell>
                  <TableCell className="text-right">{formatNumberClean(position.percentOfNav, 2)}%</TableCell>
                  <TableCell className="text-right">
                    <div className={position.totalPnl >= 0 ? 'text-green-600' : 'text-red-600'}>
                      {formatNumberClean(position.totalPnl)}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="text-gray-700">{formatNumberClean(position.unrealisedPnl)}</div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="text-gray-700">{formatNumberClean(position.realisedPnl)}</div>
                  </TableCell>
                  <TableCell className="text-right">
                    {position.positionSizeInR !== null ? `${formatNumberClean(position.positionSizeInR, 2)}R` : '-'}
                  </TableCell>
                  <TableCell className="text-right">
                    {position.riskInR !== null ? `${formatNumberClean(position.riskInR, 2)}R` : '-'}
                  </TableCell>
                  <TableCell className="pr-6">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onEdit(position)}
                    >
                      <Pencil className="w-4 h-4" />
                    </Button>
                  </TableCell>
                </TableRow>
                {hasTags && (
                  <TableRow key={`${position.ticker}-tags`} className="border-b">
                    <TableCell colSpan={13} className="py-2 bg-gray-50/50 pl-6 pr-6">
                      <TagDisplay
                        tags={tags}
                        selectedTagIds={position.tags}
                        maxVisible={10}
                        size="sm"
                      />
                    </TableCell>
                  </TableRow>
                )}
              </>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
