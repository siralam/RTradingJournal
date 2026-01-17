import { useState, useEffect } from 'react'
import { Position, Tag, Transaction, PositionRecord } from '../types'
import { addTransaction, updatePosition, deletePosition, bulkDeletePositions, createPosition } from '../utils/api'
import { useDialog } from './DialogProvider'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs'
import { Plus, Pencil, Trash2, Building2, TrendingUp, TrendingDown, Search, X } from 'lucide-react'
import { formatNumberClean, formatCurrency } from '../utils/calculations'
import { DateTimePicker } from '@mui/x-date-pickers/DateTimePicker'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFnsV3'
import { Textarea } from './ui/textarea'
import { TagSelector } from './TagSelector'
import { PositionCard } from './PositionCard'
import { TagDisplay } from './TagDisplay'
import { PositionListShimmer } from './LoadingShimmers'
import { EmptyState } from './EmptyState'
import { Checkbox } from './ui/checkbox'
import { motion, AnimatePresence } from 'motion/react'

interface PositionListProps {
  positions: Position[]
  tags: Tag[]
  currency: string
  rPercentage: number
  nav: number
  positionRecords: any[]
  positionMetadata: Record<string, any>
  transactions: Transaction[]
  onUpdate: () => void
  openAddDialog?: boolean
  onAddDialogClose?: () => void
  isLoading?: boolean
}

export function PositionList({ 
  positions, 
  tags, 
  currency, 
  rPercentage, 
  nav,
  positionRecords,
  positionMetadata,
  transactions,
  onUpdate,
  openAddDialog = false,
  onAddDialogClose,
  isLoading = false
}: PositionListProps) {
  // Helper to get position record by ticker
  const getPositionRecord = (ticker: string) => {
    return positionRecords.find((p: any) => p.ticker === ticker)
  }
  const dialog = useDialog()
  const [editingPosition, setEditingPosition] = useState<Position | null>(null)
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false)
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false)
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [initialStopLoss, setInitialStopLoss] = useState('')
  const [currentStopLoss, setCurrentStopLoss] = useState('')
  const [editExchange, setEditExchange] = useState('')
  const [editEntryDateTime, setEditEntryDateTime] = useState<Date | null>(null)
  const [editRemarks, setEditRemarks] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  
  // Add Position form state
  const [ticker, setTicker] = useState('')
  const [assetType, setAssetType] = useState<'STOCK' | 'CRYPTO'>('STOCK')
  const [exchange, setExchange] = useState('')
  const [isDetectingExchange, setIsDetectingExchange] = useState(false)
  const [entryDateTime, setEntryDateTime] = useState<Date | null>(new Date())
  const [quantity, setQuantity] = useState('')
  const [price, setPrice] = useState('')
  const [transactionCost, setTransactionCost] = useState('0')
  const [stopLossPrice, setStopLossPrice] = useState('')
  const [newPositionTags, setNewPositionTags] = useState<string[]>([])
  const [positionRemarks, setPositionRemarks] = useState('')
  
  // Search state
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  
  // Bulk delete state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [isDeletingBulk, setIsDeletingBulk] = useState(false)
  
  // Handle external trigger to open add dialog
  useEffect(() => {
    if (openAddDialog) {
      setIsAddDialogOpen(true)
    }
  }, [openAddDialog])
  
  // Notify parent when dialog closes
  useEffect(() => {
    if (!isAddDialogOpen && onAddDialogClose) {
      onAddDialogClose()
    }
  }, [isAddDialogOpen, onAddDialogClose])

  // Helper function to get entry date/time for a position
  const getEntryDateTime = (ticker: string): Date | null => {
    const metadata = positionMetadata[ticker]
    if (metadata?.entryDateTime) {
      return new Date(metadata.entryDateTime)
    }
    
    // Fallback to first BUY transaction
    const firstBuy = transactions
      .filter(t => t.type === 'BUY' && t.ticker === ticker)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())[0]
    
    return firstBuy ? new Date(firstBuy.date) : null
  }

  // Filter positions by search query
  const filterPositions = (positionList: Position[]) => {
    if (!searchQuery) return positionList
    
    const query = searchQuery.toLowerCase()
    return positionList.filter(position => {
      // Search by ticker
      if (position.ticker.toLowerCase().includes(query)) return true
      
      // Search by asset type
      if (position.assetType.toLowerCase().includes(query)) return true
      
      // Search by remarks in metadata
      const metadata = positionMetadata[position.ticker]
      if (metadata?.remarks && metadata.remarks.toLowerCase().includes(query)) return true
      
      return false
    })
  }
  
  // Sort positions by latest created (based on entry date from metadata or first transaction)
  const sortPositionsByLatest = (positionList: Position[]) => {
    return [...positionList].sort((a, b) => {
      const aDate = getEntryDateTime(a.ticker)
      const bDate = getEntryDateTime(b.ticker)
      
      if (!aDate && !bDate) return 0
      if (!aDate) return 1
      if (!bDate) return -1
      
      return bDate.getTime() - aDate.getTime() // Newest first
    })
  }
  
  const handleSearch = () => {
    setSearchQuery(searchInput.trim())
  }
  
  const handleClearSearch = () => {
    setSearchInput('')
    setSearchQuery('')
  }

  // Filter and sort positions
  const filteredPositions = filterPositions(positions)
  const sortedPositions = sortPositionsByLatest(filteredPositions)
  const openPositions = sortedPositions.filter(p => p.isOpen)
  const closedPositions = sortedPositions.filter(p => !p.isOpen)

  const handleEditPosition = (position: Position) => {
    setEditingPosition(position)
    setSelectedTags(position.tags)
    const metadata = positionMetadata[position.ticker]
    setInitialStopLoss(metadata?.initialStopLoss?.toString() || '')
    setCurrentStopLoss(metadata?.currentStopLoss?.toString() || '')
    setEditExchange(metadata?.exchange || '')
    setEditEntryDateTime(getEntryDateTime(position.ticker))
    setEditRemarks(metadata?.remarks || '')
    setIsEditDialogOpen(true)
  }

  const handleSavePosition = async () => {
    if (!editingPosition) return

    // Get the position record to get the ID
    const posRecord = getPositionRecord(editingPosition.ticker)
    if (!posRecord) {
      dialog.error('Position not found. Please try again.')
      return
    }

    setIsSubmitting(true)
    try {
      // Update position with all fields using the position ID
      const updateData: any = {
        tags: selectedTags
      }
      if (initialStopLoss) updateData.initialStopLoss = parseFloat(initialStopLoss)
      if (currentStopLoss) updateData.currentStopLoss = parseFloat(currentStopLoss)
      if (editExchange) updateData.exchange = editExchange
      if (editEntryDateTime) updateData.entryDate = editEntryDateTime.toISOString()
      if (editRemarks !== undefined) updateData.remarks = editRemarks
      
      await updatePosition(posRecord.id, updateData)

      onUpdate()
      setIsEditDialogOpen(false)
    } catch (error) {
      console.error('Error updating position:', error)
      dialog.error('Failed to update position. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDeletePosition = async () => {
    if (!editingPosition) return
    
    // Get the position record to get the ID
    const posRecord = getPositionRecord(editingPosition.ticker)
    if (!posRecord) {
      dialog.error('Position not found. Please try again.')
      return
    }
    
    const transactionCount = transactions.filter(t => t.ticker === editingPosition.ticker).length
    
    const confirmed = await dialog.showDialog({
      title: 'Delete Position',
      message: `Are you sure you want to delete ${editingPosition.ticker}? This will permanently delete the position and all ${transactionCount} associated transaction(s). This action cannot be undone.`,
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    setIsSubmitting(true)
    try {
      await deletePosition(posRecord.id)
      onUpdate()
      setIsEditDialogOpen(false)
    } catch (error) {
      console.error('Error deleting position:', error)
      dialog.error('Failed to delete position. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleBulkDelete = async () => {
    const tickers = Array.from(selectedIds)
    
    // Get position IDs from tickers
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

    setIsDeletingBulk(true)
    try {
      await bulkDeletePositions(positionIds)
      onUpdate()
      setSelectedIds(new Set())
    } catch (error) {
      console.error('Error deleting positions:', error)
      dialog.error('Failed to delete positions. Please try again.')
    } finally {
      setIsDeletingBulk(false)
    }
  }
  
  const toggleTag = (tagId: string) => {
    setSelectedTags(prev =>
      prev.includes(tagId)
        ? prev.filter(id => id !== tagId)
        : [...prev, tagId]
    )
  }
  
  const toggleNewPositionTag = (tagId: string) => {
    setNewPositionTags(prev =>
      prev.includes(tagId)
        ? prev.filter(id => id !== tagId)
        : [...prev, tagId]
    )
  }
  
  const resetAddPositionForm = () => {
    setTicker('')
    setAssetType('STOCK')
    setExchange('')
    setEntryDateTime(new Date())
    setQuantity('')
    setPrice('')
    setTransactionCost('0')
    setStopLossPrice('')
    setNewPositionTags([])
    setPositionRemarks('')
  }
  
  const handleTickerBlur = async () => {
    // Only auto-detect exchange for stocks when ticker is not empty
    if (assetType === 'STOCK' && ticker.trim() && !exchange) {
      setIsDetectingExchange(true)
      // Simulate exchange detection with 1000ms delay
      await new Promise(resolve => setTimeout(resolve, 1000))
      setExchange('NASDAQ')
      setIsDetectingExchange(false)
    }
  }
  
  const handleAssetTypeChange = (newAssetType: 'STOCK' | 'CRYPTO') => {
    setAssetType(newAssetType)
    // Clear exchange when switching to crypto
    if (newAssetType === 'CRYPTO') {
      setExchange('')
    }
  }
  
  const handleAddPosition = async () => {
    // Validation
    if (!ticker.trim()) {
      dialog.error('Please enter a ticker symbol', 'Validation Error')
      return
    }
    if (assetType === 'STOCK' && !exchange.trim()) {
      dialog.error('Please enter an exchange', 'Validation Error')
      return
    }
    if (!quantity || parseFloat(quantity) <= 0) {
      dialog.error('Please enter a valid quantity', 'Validation Error')
      return
    }
    if (!price || parseFloat(price) <= 0) {
      dialog.error('Please enter a valid price', 'Validation Error')
      return
    }
    if (!entryDateTime) {
      dialog.error('Please select entry date and time', 'Validation Error')
      return
    }
    
    setIsSubmitting(true)
    try {
      // Calculate the total amount for the transaction
      const units = parseFloat(quantity)
      const pricePerUnit = parseFloat(price)
      const fees = parseFloat(transactionCost || '0')
      const totalAmount = (units * pricePerUnit) + fees
      
      // First create the Position record
      const positionData: any = {
        ticker: ticker.toUpperCase(),
        assetType: assetType,
        exchange: assetType === 'STOCK' ? exchange : '',
        entryDate: entryDateTime.toISOString(),
        tags: newPositionTags,
        remarks: positionRemarks || ''
      }
      
      if (stopLossPrice && parseFloat(stopLossPrice) > 0) {
        positionData.initialStopLoss = parseFloat(stopLossPrice)
      }
      
      const newPosition = await createPosition(positionData)
      
      // Create the BUY transaction linked to the new position
      await addTransaction({
        type: 'BUY',
        ticker: ticker.toUpperCase(),
        assetType: assetType,
        date: entryDateTime.toISOString(),
        units: units,
        price: pricePerUnit,
        fees: fees,
        amount: totalAmount,
        remarks: undefined,
        positionId: newPosition.id
      })
      
      // Refresh data and close dialog
      onUpdate()
      setIsAddDialogOpen(false)
      resetAddPositionForm()
    } catch (error) {
      console.error('Error adding position:', error)
      dialog.error('Failed to add position. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const getTagById = (tagId: string) => tags.find(t => t.id === tagId)
  
  const renderPositionRow = (position: Position) => {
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
              checked={selectedIds.has(position.ticker)}
              onCheckedChange={(checked) => {
                if (checked) {
                  setSelectedIds(prev => new Set([...prev, position.ticker]))
                } else {
                  setSelectedIds(prev => new Set([...prev].filter(id => id !== position.ticker)))
                }
              }}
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
              onClick={() => handleEditPosition(position)}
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
  }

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
          <TabsTrigger value="open">
            Open Positions ({openPositions.length})
          </TabsTrigger>
          <TabsTrigger value="closed">
            Closed Positions ({closedPositions.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="open">
          <Card>
            <CardHeader>
              <CardTitle>Open Positions</CardTitle>
              <CardDescription className="hidden md:block">Currently active positions in your portfolio</CardDescription>
            </CardHeader>
            <CardContent>
              {/* Search Bar */}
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
                <Button onClick={handleSearch}>
                  Search
                </Button>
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
                  {/* Desktop Table View */}
                  <div className="overflow-x-auto hidden md:block -mx-6">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-4 pl-6">
                            <Checkbox
                              checked={selectedIds.size > 0}
                              onCheckedChange={(checked) => {
                                if (checked) {
                                  setSelectedIds(new Set(openPositions.map(p => p.ticker)))
                                } else {
                                  setSelectedIds(new Set())
                                }
                              }}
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
                        {openPositions.map(renderPositionRow)}
                      </TableBody>
                    </Table>
                  </div>
                  
                  {/* Mobile Card View */}
                  <div className="md:hidden space-y-3">
                    {openPositions.map(position => (
                      <PositionCard
                        key={position.ticker}
                        position={position}
                        tags={tags}
                        currency={currency}
                        entryDate={getEntryDateTime(position.ticker)}
                        onEdit={() => handleEditPosition(position)}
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
                  {/* Desktop Table View */}
                  <div className="overflow-x-auto hidden md:block -mx-6">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-4 pl-6">
                            <Checkbox
                              checked={selectedIds.size > 0 && closedPositions.every(p => selectedIds.has(p.ticker))}
                              indeterminate={selectedIds.size > 0 && !closedPositions.every(p => selectedIds.has(p.ticker))}
                              onCheckedChange={(checked) => {
                                if (checked) {
                                  // Add all closed position tickers to selection
                                  setSelectedIds(new Set([...selectedIds, ...closedPositions.map(p => p.ticker)]))
                                } else {
                                  // Remove all closed position tickers from selection
                                  setSelectedIds(new Set([...selectedIds].filter(id => !closedPositions.find(p => p.ticker === id))))
                                }
                              }}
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
                        {closedPositions.map(renderPositionRow)}
                      </TableBody>
                    </Table>
                  </div>
                  
                  {/* Mobile Card View */}
                  <div className="md:hidden space-y-3">
                    {closedPositions.map(position => (
                      <PositionCard
                        key={position.ticker}
                        position={position}
                        tags={tags}
                        currency={currency}
                        entryDate={getEntryDateTime(position.ticker)}
                        onEdit={() => handleEditPosition(position)}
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

      {/* Edit Position Dialog */}
      <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Position: {editingPosition?.ticker}</DialogTitle>
            <DialogDescription>Update position details, tags, and risk parameters</DialogDescription>
          </DialogHeader>
          <div className="space-y-6">
            {/* Exchange field */}
            {editingPosition?.assetType === 'STOCK' && (
              <div className="space-y-2">
                <Label htmlFor="editExchange">Exchange</Label>
                <Input
                  id="editExchange"
                  placeholder="e.g. NASDAQ, NYSE"
                  value={editExchange}
                  onChange={(e) => setEditExchange(e.target.value)}
                />
              </div>
            )}
            
            {/* Entry Date & Time */}
            <div className="space-y-2">
              <Label>Entry Date & Time</Label>
              <LocalizationProvider dateAdapter={AdapterDateFns}>
                <DateTimePicker
                  value={editEntryDateTime}
                  onChange={(newValue) => setEditEntryDateTime(newValue)}
                  slotProps={{
                    textField: {
                      fullWidth: true,
                      size: 'small',
                      sx: {
                        '& .MuiOutlinedInput-root': {
                          borderRadius: '0.375rem',
                          '&:hover fieldset': {
                            borderColor: '#2563eb',
                          },
                          '&.Mui-focused fieldset': {
                            borderColor: '#2563eb',
                            borderWidth: '2px',
                          },
                        },
                      },
                    },
                    popper: {
                      disablePortal: true,
                      sx: {
                        zIndex: 9999,
                      },
                    },
                  }}
                />
              </LocalizationProvider>
            </div>

            {/* Tags */}
            <TagSelector
              tags={tags}
              selectedTags={selectedTags}
              onToggle={toggleTag}
            />

            {/* Initial Stop Loss */}
            <div className="space-y-2">
              <Label htmlFor="initialStopLoss">Initial Stop Loss Price</Label>
              <Input
                id="initialStopLoss"
                type="number"
                step="0.01"
                placeholder="0.00"
                value={initialStopLoss}
                onChange={(e) => setInitialStopLoss(e.target.value)}
              />
              <p className="text-xs text-gray-500">
                Used to calculate position size in R units at entry
              </p>
            </div>

            {/* Current Stop Loss */}
            <div className="space-y-2">
              <Label htmlFor="currentStopLoss">Current Stop Loss Price</Label>
              <Input
                id="currentStopLoss"
                type="number"
                step="0.01"
                placeholder="0.00"
                value={currentStopLoss}
                onChange={(e) => setCurrentStopLoss(e.target.value)}
              />
              <p className="text-xs text-gray-500">
                Used to calculate current risk in R units. R = {rPercentage}% of NAV
              </p>
            </div>

            {/* Remarks */}
            <div className="space-y-2">
              <Label htmlFor="editRemarks">Remarks</Label>
              <Textarea
                id="editRemarks"
                value={editRemarks}
                onChange={(e) => setEditRemarks(e.target.value)}
                placeholder="Optional notes about this position..."
                rows={3}
              />
            </div>

            <div className="flex gap-2">
              <Button onClick={handleSavePosition} className="flex-1 bg-primary hover:bg-primary/90" disabled={isSubmitting}>
                {isSubmitting ? 'Saving...' : 'Save Changes'}
              </Button>
              <Button variant="outline" onClick={() => setIsEditDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleDeletePosition}
                disabled={isSubmitting}
              >
                {isSubmitting ? 'Deleting...' : 'Delete'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      
      {/* Add Position Dialog */}
      <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add New Position</DialogTitle>
            <DialogDescription>Enter position details and first transaction</DialogDescription>
          </DialogHeader>
          <div className="space-y-6">
            {/* Position Details Section */}
            <div className="space-y-4">
              <h3 className="font-medium text-gray-900">Position Details</h3>
              
              <div className="space-y-2">
                <Label htmlFor="ticker">
                  Symbol <span className="text-red-600">*</span>
                </Label>
                <Input
                  id="ticker"
                  placeholder="e.g. QQQ, AAPL, BTC"
                  value={ticker}
                  onChange={(e) => setTicker(e.target.value)}
                  onBlur={handleTickerBlur}
                  className="uppercase"
                />
              </div>
              
              <div className="space-y-2">
                <Label htmlFor="assetType">
                  Asset Type <span className="text-red-600">*</span>
                </Label>
                <Select value={assetType} onValueChange={handleAssetTypeChange}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="STOCK">Stock</SelectItem>
                    <SelectItem value="CRYPTO">Cryptocurrency</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              
              {assetType === 'STOCK' && (
                <div className="space-y-2">
                  <Label htmlFor="exchange">
                    Exchange <span className="text-red-600">*</span>
                  </Label>
                  <Input
                    id="exchange"
                    placeholder="e.g. NASDAQ, NYSE"
                    value={exchange}
                    onChange={(e) => setExchange(e.target.value)}
                    disabled={isDetectingExchange}
                  />
                  {isDetectingExchange && (
                    <p className="text-xs text-gray-500">Detecting exchange...</p>
                  )}
                </div>
              )}
              
              <div className="space-y-2">
                <Label>
                  Entry Date & Time <span className="text-red-600">*</span>
                </Label>
                <LocalizationProvider dateAdapter={AdapterDateFns}>
                  <DateTimePicker
                    value={entryDateTime}
                    onChange={(newValue) => setEntryDateTime(newValue)}
                    slotProps={{
                      textField: {
                        fullWidth: true,
                        size: 'small',
                        sx: {
                          '& .MuiOutlinedInput-root': {
                            borderRadius: '0.375rem',
                            '&:hover fieldset': {
                              borderColor: '#2563eb',
                            },
                            '&.Mui-focused fieldset': {
                              borderColor: '#2563eb',
                              borderWidth: '2px',
                            },
                          },
                        },
                      },
                      popper: {
                        disablePortal: true,
                        sx: {
                          zIndex: 9999,
                        },
                      },
                    }}
                  />
                </LocalizationProvider>
              </div>
              
              <div className="space-y-2">
                <Label htmlFor="stopLossPrice">Stop Loss Price</Label>
                <Input
                  id="stopLossPrice"
                  type="number"
                  step="0.01"
                  placeholder="0.00"
                  value={stopLossPrice}
                  onChange={(e) => setStopLossPrice(e.target.value)}
                />
                <p className="text-xs text-gray-500">
                  Used to calculate risk in R units. R = {rPercentage}% of NAV
                </p>
              </div>
              
              <TagSelector
                tags={tags}
                selectedTags={newPositionTags}
                onToggle={toggleNewPositionTag}
              />
            </div>
            
            {/* First Transaction Section */}
            <div className="space-y-4 pt-4 border-t">
              <h3 className="font-medium text-gray-900">First Transaction</h3>
              
              <div className="space-y-2">
                <Label htmlFor="quantity">
                  Quantity <span className="text-red-600">*</span>
                </Label>
                <Input
                  id="quantity"
                  type="number"
                  step="0.00000001"
                  placeholder="0.00"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </div>
              
              <div className="space-y-2">
                <Label htmlFor="price">
                  Price <span className="text-red-600">*</span>
                </Label>
                <Input
                  id="price"
                  type="number"
                  step="0.01"
                  placeholder="0.00"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </div>
              
              <div className="space-y-2">
                <Label htmlFor="transactionCost">Transaction Cost</Label>
                <Input
                  id="transactionCost"
                  type="number"
                  step="0.01"
                  placeholder="0.00"
                  value={transactionCost}
                  onChange={(e) => setTransactionCost(e.target.value)}
                />
                <p className="text-xs text-gray-500">
                  Fees and commissions
                </p>
              </div>
              
              {quantity && price && (
                <div className="bg-gray-50 p-3 rounded-md">
                  <p className="text-sm text-gray-600">
                    Total Cost: {formatCurrency(
                      (parseFloat(quantity) * parseFloat(price)) + parseFloat(transactionCost || '0'),
                      currency
                    )}
                  </p>
                </div>
              )}
              
              <div className="space-y-2">
                <Label htmlFor="positionRemarks">Remarks</Label>
                <Textarea
                  id="positionRemarks"
                  value={positionRemarks}
                  onChange={(e) => setPositionRemarks(e.target.value)}
                  placeholder="Optional notes about this position..."
                  rows={3}
                />
              </div>
            </div>

            <div className="flex gap-2 pt-4">
              <Button onClick={handleAddPosition} className="flex-1 bg-primary hover:bg-primary/90" disabled={isSubmitting}>
                {isSubmitting ? 'Adding...' : 'Add Position'}
              </Button>
              <Button variant="outline" onClick={() => {
                setIsAddDialogOpen(false)
                resetAddPositionForm()
              }}>
                Cancel
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      
      {/* Bulk Action Bar */}
      <AnimatePresence>
        {selectedIds.size > 0 && (
          <motion.div
            initial={{ y: 100, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 100, opacity: 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 30 }}
            className="fixed bottom-6 left-1/2 transform -translate-x-1/2 z-50"
          >
            <div className="bg-white border border-gray-200 rounded-lg shadow-lg px-6 py-4 flex items-center gap-4">
              <span className="text-sm text-gray-700">
                {selectedIds.size} position{selectedIds.size > 1 ? 's' : ''} selected
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedIds(new Set())}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={handleBulkDelete}
                  disabled={isDeletingBulk}
                  className="bg-red-600 hover:bg-red-700"
                >
                  <Trash2 className="w-4 h-4 mr-2" />
                  {isDeletingBulk ? 'Deleting...' : 'Delete'}
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}