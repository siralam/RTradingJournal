import { useState, useEffect } from 'react'
import { Position, Tag, Transaction } from '../../types'
import { useBulkDeletePositions, useDeletePosition } from '../../hooks'
import { useDialog } from '../DialogProvider'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs'
import { Plus, TrendingUp, TrendingDown, Search, X } from 'lucide-react'
import { PositionCard } from '../PositionCard'
import { PositionListShimmer } from '../LoadingShimmers'
import { EmptyState } from '../EmptyState'
import { PositionTable } from './PositionTable'
import { PositionDetailDialog } from './PositionDetailDialog'
import { AddPositionDialog } from './AddPositionDialog'
import { EditPositionDialog } from './EditPositionDialog'
import { PositionBulkActions } from './PositionBulkActions'

interface PositionListProps {
  positions: Position[]
  tags: Tag[]
  currency: string
  rPercentage: number
  nav: number
  positionRecords: any[]
  positionMetadata: Record<string, any>
  transactions: Transaction[]
  openAddDialog?: boolean
  onAddDialogClose?: () => void
  isLoading?: boolean
}

export function PositionList({
  positions, tags, currency, rPercentage, nav,
  positionRecords, positionMetadata, transactions,
  openAddDialog = false, onAddDialogClose, isLoading = false,
}: PositionListProps) {
  const dialog = useDialog()
  const bulkDeletePositionsMutation = useBulkDeletePositions()
  const deletePositionMutation = useDeletePosition()

  const [editingPosition, setEditingPosition] = useState<Position | null>(null)
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false)
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false)

  const [viewingPosition, setViewingPosition] = useState<Position | null>(null)
  const [isDetailDialogOpen, setIsDetailDialogOpen] = useState(false)

  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (openAddDialog) setIsAddDialogOpen(true)
  }, [openAddDialog])

  useEffect(() => {
    if (!isAddDialogOpen && onAddDialogClose) onAddDialogClose()
  }, [isAddDialogOpen, onAddDialogClose])

  const getPositionRecord = (ticker: string) =>
    positionRecords.find((p: any) => p.ticker === ticker)

  const getEntryDateTime = (ticker: string): Date | null => {
    const metadata = positionMetadata[ticker]
    if (metadata?.entryDateTime) return new Date(metadata.entryDateTime)

    const firstBuy = transactions
      .filter(t => t.type === 'BUY' && t.ticker === ticker)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())[0]

    return firstBuy ? new Date(firstBuy.date) : null
  }

  const filterPositions = (positionList: Position[]) => {
    if (!searchQuery) return positionList
    const query = searchQuery.toLowerCase()
    return positionList.filter(position => {
      if (position.ticker.toLowerCase().includes(query)) return true
      if (position.assetType.toLowerCase().includes(query)) return true
      const metadata = positionMetadata[position.ticker]
      if (metadata?.remarks && metadata.remarks.toLowerCase().includes(query)) return true
      return false
    })
  }

  const sortPositionsByLatest = (positionList: Position[]) => {
    return [...positionList].sort((a, b) => {
      const aDate = getEntryDateTime(a.ticker)
      const bDate = getEntryDateTime(b.ticker)
      if (!aDate && !bDate) return 0
      if (!aDate) return 1
      if (!bDate) return -1
      return bDate.getTime() - aDate.getTime()
    })
  }

  const handleSearch = () => setSearchQuery(searchInput.trim())
  const handleClearSearch = () => { setSearchInput(''); setSearchQuery('') }

  const filteredPositions = filterPositions(positions)
  const sortedPositions = sortPositionsByLatest(filteredPositions)
  const openPositions = sortedPositions.filter(p => p.isOpen)
  const closedPositions = sortedPositions.filter(p => !p.isOpen)

  const handleViewPosition = (position: Position) => {
    setViewingPosition(position)
    setIsDetailDialogOpen(true)
  }

  const handleEditFromDetail = () => {
    if (!viewingPosition) return
    setIsDetailDialogOpen(false)
    setEditingPosition(viewingPosition)
    setIsEditDialogOpen(true)
  }

  const handleDeleteFromDetail = async () => {
    if (!viewingPosition) return

    const record = getPositionRecord(viewingPosition.ticker)
    if (!record) {
      dialog.error('Position not found. Please try again.')
      return
    }

    const txnCount = transactions.filter(t => t.ticker === viewingPosition.ticker).length

    const confirmed = await dialog.showDialog({
      title: 'Delete Position',
      message: `Are you sure you want to delete ${viewingPosition.ticker}? This will permanently delete the position and all ${txnCount} associated transaction(s). This action cannot be undone.`,
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })

    if (!confirmed) return

    try {
      await deletePositionMutation.mutateAsync(record.id)
      setIsDetailDialogOpen(false)
      setViewingPosition(null)
    } catch (error) {
      console.error('Error deleting position:', error)
      dialog.error('Failed to delete position. Please try again.')
    }
  }

  const handleToggleSelect = (ticker: string, checked: boolean) => {
    if (checked) {
      setSelectedIds(prev => new Set([...prev, ticker]))
    } else {
      setSelectedIds(prev => new Set([...prev].filter(id => id !== ticker)))
    }
  }

  const handleBulkDelete = async () => {
    const tickers = Array.from(selectedIds)
    const positionIds = tickers
      .map(ticker => getPositionRecord(ticker)?.id)
      .filter((id): id is string => id !== undefined)

    if (positionIds.length === 0) {
      dialog.error('No positions found to delete.')
      return
    }

    const totalTransactions = tickers.reduce((sum, ticker) => {
      return sum + transactions.filter(t => t.ticker === ticker).length
    }, 0)

    const confirmed = await dialog.showDialog({
      title: 'Delete Positions',
      message: `Are you sure you want to delete ${tickers.length} position${tickers.length > 1 ? 's' : ''}? This will permanently delete ${totalTransactions} associated transaction${totalTransactions > 1 ? 's' : ''}. This action cannot be undone.`,
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })

    if (!confirmed) return

    try {
      await bulkDeletePositionsMutation.mutateAsync(positionIds)
      setSelectedIds(new Set())
    } catch (error) {
      console.error('Error deleting positions:', error)
      dialog.error('Failed to delete positions. Please try again.')
    }
  }

  const editMetadata = editingPosition ? positionMetadata[editingPosition.ticker] : null
  const editRecordId = editingPosition ? getPositionRecord(editingPosition.ticker)?.id : undefined
  const editTransactionCount = editingPosition ? transactions.filter(t => t.ticker === editingPosition.ticker).length : 0
  const editEntryDateTime = editingPosition ? getEntryDateTime(editingPosition.ticker) : null

  const viewMetadata = viewingPosition ? positionMetadata[viewingPosition.ticker] : null
  const viewRecord = viewingPosition ? getPositionRecord(viewingPosition.ticker) : null
  const viewTransactionCount = viewingPosition ? transactions.filter(t => t.ticker === viewingPosition.ticker).length : 0
  const viewEntryDateTime = viewingPosition ? getEntryDateTime(viewingPosition.ticker) : null

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="hidden md:flex justify-between items-start">
        <div>
          <h2 className="text-gray-900 text-2xl">Positions</h2>
          <p className="text-gray-600 mt-1 text-sm">View and manage your open and closed positions</p>
        </div>
        <Button onClick={() => setIsAddDialogOpen(true)} className="bg-primary hover:bg-primary/90">
          <Plus className="w-4 h-4 mr-2" />
          Add Position
        </Button>
      </div>

      <Tabs defaultValue="open">
        <TabsList>
          <TabsTrigger value="open">Open Positions ({openPositions.length})</TabsTrigger>
          <TabsTrigger value="closed">Closed Positions ({closedPositions.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="open">
          <Card>
            <CardHeader>
              <CardTitle>Open Positions</CardTitle>
              <CardDescription className="hidden md:block">Currently active positions in your portfolio</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex gap-2 mb-4">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <Input
                    type="text"
                    placeholder="Search by ticker, asset type, or remarks..."
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    onKeyPress={(e) => e.key === 'Enter' && handleSearch()}
                    className="pl-10 pr-10"
                  />
                  {searchInput && (
                    <button
                      onClick={handleClearSearch}
                      className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <Button onClick={handleSearch}>Search</Button>
              </div>

              {searchQuery && (
                <div className="mb-4 text-sm text-gray-600">
                  Showing results for: <span className="font-medium">"{searchQuery}"</span>
                </div>
              )}

              {isLoading ? (
                <PositionListShimmer />
              ) : openPositions.length > 0 ? (
                <>
                  <PositionTable
                    positions={openPositions}
                    tags={tags}
                    selectedIds={selectedIds}
                    onToggleSelect={handleToggleSelect}
                    selectAllChecked={selectedIds.size > 0}
                    onSelectAllChange={(checked) => {
                      if (checked) {
                        setSelectedIds(new Set(openPositions.map(p => p.ticker)))
                      } else {
                        setSelectedIds(new Set())
                      }
                    }}
                    onView={handleViewPosition}
                    getEntryDateTime={getEntryDateTime}
                    positionMetadata={positionMetadata}
                  />

                  <div className="md:hidden space-y-3">
                    {openPositions.map(position => (
                      <PositionCard
                        key={position.ticker}
                        position={position}
                        tags={tags}
                        currency={currency}
                        positionCurrency={positionMetadata[position.ticker]?.currency}
                        entryDate={getEntryDateTime(position.ticker)}
                        onView={() => handleViewPosition(position)}
                      />
                    ))}
                  </div>
                </>
              ) : (
                <EmptyState
                  icon={TrendingUp}
                  title="No open positions"
                  description="Add your first position to start tracking your portfolio performance and P&L"
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="closed">
          <Card>
            <CardHeader>
              <CardTitle>Closed Positions</CardTitle>
              <CardDescription className="hidden md:block">Historical positions that have been fully exited</CardDescription>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <PositionListShimmer />
              ) : closedPositions.length > 0 ? (
                <>
                  <PositionTable
                    positions={closedPositions}
                    tags={tags}
                    selectedIds={selectedIds}
                    onToggleSelect={handleToggleSelect}
                    selectAllChecked={selectedIds.size > 0 && closedPositions.every(p => selectedIds.has(p.ticker))}
                    selectAllIndeterminate={selectedIds.size > 0 && !closedPositions.every(p => selectedIds.has(p.ticker))}
                    onSelectAllChange={(checked) => {
                      if (checked) {
                        setSelectedIds(new Set([...selectedIds, ...closedPositions.map(p => p.ticker)]))
                      } else {
                        setSelectedIds(new Set([...selectedIds].filter(id => !closedPositions.find(p => p.ticker === id))))
                      }
                    }}
                    onView={handleViewPosition}
                    getEntryDateTime={getEntryDateTime}
                    positionMetadata={positionMetadata}
                  />

                  <div className="md:hidden space-y-3">
                    {closedPositions.map(position => (
                      <PositionCard
                        key={position.ticker}
                        position={position}
                        tags={tags}
                        currency={currency}
                        positionCurrency={positionMetadata[position.ticker]?.currency}
                        entryDate={getEntryDateTime(position.ticker)}
                        onView={() => handleViewPosition(position)}
                      />
                    ))}
                  </div>
                </>
              ) : (
                <EmptyState
                  icon={TrendingDown}
                  title="No closed positions"
                  description="Positions will appear here after you fully exit them by selling all shares"
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <PositionDetailDialog
        isOpen={isDetailDialogOpen}
        onOpenChange={setIsDetailDialogOpen}
        position={viewingPosition}
        positionRecord={viewRecord}
        metadata={viewMetadata}
        tags={tags}
        currency={currency}
        entryDateTime={viewEntryDateTime}
        transactionCount={viewTransactionCount}
        onEdit={handleEditFromDetail}
        onDelete={handleDeleteFromDetail}
        isDeleting={deletePositionMutation.isPending}
      />

      <EditPositionDialog
        position={editingPosition}
        isOpen={isEditDialogOpen}
        onOpenChange={setIsEditDialogOpen}
        tags={tags}
        rPercentage={rPercentage}
        positionRecordId={editRecordId}
        metadata={editMetadata}
        transactionCount={editTransactionCount}
        entryDateTime={editEntryDateTime}
      />

      <AddPositionDialog
        isOpen={isAddDialogOpen}
        onOpenChange={setIsAddDialogOpen}
        tags={tags}
        currency={currency}
        rPercentage={rPercentage}
      />

      <PositionBulkActions
        selectedCount={selectedIds.size}
        onClear={() => setSelectedIds(new Set())}
        onDelete={handleBulkDelete}
        isDeleting={bulkDeletePositionsMutation.isPending}
      />
    </div>
  )
}
