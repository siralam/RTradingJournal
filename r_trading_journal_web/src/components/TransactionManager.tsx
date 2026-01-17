import { useState, useEffect } from 'react'
import { Transaction, Tag, Position } from '../types'
import { addTransaction, updateTransaction, deleteTransaction, getTransactionsPaginated, bulkDeleteTransactions } from '../utils/api'
import { useDialog } from './DialogProvider'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'
import { Card, CardContent, CardHeader, CardTitle } from './ui/card'
import { Plus, Pencil, Trash2, ArrowLeftRight, Search, X } from 'lucide-react'
import { formatNumberClean } from '../utils/calculations'
import { DateTimePicker } from '@mui/x-date-pickers/DateTimePicker'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFnsV3'
import { Textarea } from './ui/textarea'
import { Badge } from './ui/badge'
import { TagSelector } from './TagSelector'
import { TransactionCard } from './TransactionCard'
import { TagDisplay } from './TagDisplay'
import { TransactionListShimmer } from './LoadingShimmers'
import { EmptyState } from './EmptyState'
import { DataPagination } from './DataPagination'
import { Checkbox } from './ui/checkbox'
import { motion, AnimatePresence } from 'motion/react'

interface TransactionManagerProps {
  transactions: Transaction[]
  positions: Position[]
  tags: Tag[]
  onTransactionsChange: () => void
  currency: string
  openAddDialog?: boolean
  onAddDialogClose?: () => void
  isLoading?: boolean
}

export function TransactionManager({ transactions, positions, tags, onTransactionsChange, currency, openAddDialog = false, onAddDialogClose, isLoading = false }: TransactionManagerProps) {
  const dialog = useDialog()
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  
  // Bulk operations state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [isDeletingBulk, setIsDeletingBulk] = useState(false)
  
  // Pagination state
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize] = useState(50)
  const [paginatedTransactions, setPaginatedTransactions] = useState<Transaction[]>([])
  const [totalItems, setTotalItems] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [isPaginationLoading, setIsPaginationLoading] = useState(false)
  
  // Search state
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  
  // Handle external trigger to open add dialog
  useEffect(() => {
    if (openAddDialog) {
      handleOpenDialog()
    }
  }, [openAddDialog])
  
  // Notify parent when dialog closes
  useEffect(() => {
    if (!isDialogOpen && onAddDialogClose) {
      onAddDialogClose()
    }
  }, [isDialogOpen, onAddDialogClose])
  
  // Form state
  const [selectedPosition, setSelectedPosition] = useState('')
  const [type, setType] = useState<'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS'>('BUY')
  const [transactionDateTime, setTransactionDateTime] = useState<Date | null>(new Date())
  const [quantity, setQuantity] = useState('')
  const [price, setPrice] = useState('')
  const [fees, setFees] = useState('0')
  const [remarks, setRemarks] = useState('')
  const [selectedTags, setSelectedTags] = useState<string[]>([])

  const resetForm = () => {
    setSelectedPosition('')
    setType('BUY')
    setTransactionDateTime(new Date())
    setQuantity('')
    setPrice('')
    setFees('0')
    setRemarks('')
    setSelectedTags([])
    setEditingTransaction(null)
  }

  const toggleTag = (tagId: string) => {
    setSelectedTags(prev =>
      prev.includes(tagId)
        ? prev.filter(id => id !== tagId)
        : [...prev, tagId]
    )
  }
  
  // Get all positions for the dropdown (including closed ones for editing)
  // Users should be able to select closed positions when correcting mistakes
  const allPositions = positions
  
  // Check if form is valid
  const isFormValid = () => {
    if (!selectedPosition || !type || !transactionDateTime) return false
    if (type === 'BUY' || type === 'SELL') {
      return quantity && parseFloat(quantity) > 0 && price && parseFloat(price) > 0
    }
    if (type === 'DIVIDEND' || type === 'OTHERS') {
      return price // Can be negative for OTHERS
    }
    return false
  }

  const handleOpenDialog = (transaction?: Transaction) => {
    if (transaction) {
      setEditingTransaction(transaction)
      setSelectedPosition(transaction.ticker || '')
      setType(transaction.type as 'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS')
      setTransactionDateTime(new Date(transaction.date))
      setQuantity(transaction.units?.toString() || '')
      setPrice(transaction.price?.toString() || transaction.amount?.toString() || '')
      setFees(transaction.fees?.toString() || '0')
      setRemarks(transaction.remarks || '')
      setSelectedTags(transaction.tags || [])
    } else {
      resetForm()
    }
    setIsDialogOpen(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isFormValid()) return
    
    if (!transactionDateTime) {
      dialog.error('Please select transaction date and time', 'Validation Error')
      return
    }
    
    setIsSubmitting(true)

    try {
      // Find the selected position to get ticker and assetType
      const position = positions.find(p => p.ticker === selectedPosition)
      if (!position) {
        throw new Error('Selected position not found')
      }

      const transactionData: any = {
        type,
        ticker: position.ticker,
        assetType: position.assetType,
        date: transactionDateTime.toISOString(),
        fees: (type === 'DIVIDEND' || type === 'OTHERS') ? 0 : (parseFloat(fees) || 0),
        remarks: remarks || undefined,
        tags: selectedTags
      }

      if (type === 'BUY' || type === 'SELL') {
        transactionData.units = parseFloat(quantity)
        transactionData.price = parseFloat(price)
        transactionData.amount = 0
      } else if (type === 'DIVIDEND' || type === 'OTHERS') {
        transactionData.units = 0
        transactionData.price = 0
        transactionData.amount = parseFloat(price) // Using price field for dividend/others amount
      }

      if (editingTransaction) {
        await updateTransaction(editingTransaction.id, transactionData)
      } else {
        await addTransaction(transactionData)
      }

      onTransactionsChange()
      setIsDialogOpen(false)
      resetForm()
    } catch (error) {
      console.error('Error saving transaction:', error)
      dialog.error('Failed to save transaction. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: 'Delete Transaction',
      message: 'Are you sure you want to delete this transaction? This action cannot be undone.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    try {
      await deleteTransaction(id)
      onTransactionsChange()
      // Refresh current page after deletion
      fetchTransactions(currentPage)
    } catch (error) {
      console.error('Error deleting transaction:', error)
      dialog.error('Failed to delete transaction. Please try again.')
    }
  }

  const handleBulkDelete = async () => {
    const confirmed = await dialog.showDialog({
      title: 'Delete Transactions',
      message: 'Are you sure you want to delete the selected transactions? This action cannot be undone.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    setIsDeletingBulk(true)

    try {
      const idsArray = Array.from(selectedIds)
      await bulkDeleteTransactions(idsArray)
      onTransactionsChange()
      // Refresh current page after deletion
      fetchTransactions(currentPage)
      setSelectedIds(new Set())
    } catch (error) {
      console.error('Error deleting transactions:', error)
      dialog.error('Failed to delete transactions. Please try again.')
    } finally {
      setIsDeletingBulk(false)
    }
  }

  // Pagination functions
  const fetchTransactions = async (page: number) => {
    setIsPaginationLoading(true)
    try {
      const response = await getTransactionsPaginated(page, pageSize, searchQuery)
      setPaginatedTransactions(response.data)
      setTotalItems(response.pagination.totalItems)
      setTotalPages(response.pagination.totalPages)
      setCurrentPage(response.pagination.page)
    } catch (error) {
      console.error('Error fetching transactions:', error)
      dialog.error('Failed to fetch transactions. Please try again.')
    } finally {
      setIsPaginationLoading(false)
    }
  }
  
  const handleSearch = () => {
    setSearchQuery(searchInput.trim())
    setCurrentPage(1) // Reset to first page on new search
  }
  
  const handleClearSearch = () => {
    setSearchInput('')
    setSearchQuery('')
    setCurrentPage(1)
  }

  // Fetch paginated data when page changes or search query changes
  useEffect(() => {
    if (!isLoading) {
      fetchTransactions(currentPage)
    }
  }, [currentPage, pageSize, searchQuery])
  
  // Reset to page 1 when transactions change (after add/edit/delete)
  useEffect(() => {
    if (!isLoading && transactions.length > 0) {
      fetchTransactions(1)
    }
  }, [transactions.length])

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="hidden md:flex justify-between items-center">
        <div>
          <h2 className="text-gray-900 text-2xl">Transactions</h2>
          <p className="text-gray-600 mt-1 text-sm">Log all trades and dividends for your positions</p>
        </div>
        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <DialogTrigger asChild>
            <Button onClick={() => handleOpenDialog()} className="bg-primary hover:bg-primary/90 hidden md:flex">
              <Plus className="w-4 h-4 mr-2" />
              Add Transaction
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editingTransaction ? 'Edit Transaction' : 'Add Transaction'}</DialogTitle>
              <DialogDescription>
                {editingTransaction ? 'Update transaction details' : 'Log a trade or dividend for an existing position'}
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="type">
                  Type <span className="text-red-500">*</span>
                </Label>
                <Select value={type} onValueChange={(v) => setType(v as 'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS')}>
                  <SelectTrigger id="type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BUY">Buy</SelectItem>
                    <SelectItem value="SELL">Sell</SelectItem>
                    <SelectItem value="DIVIDEND">Dividend</SelectItem>
                    <SelectItem value="OTHERS">Others</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="position">
                  Existing Position <span className="text-red-500">*</span>
                </Label>
                <Select value={selectedPosition} onValueChange={setSelectedPosition}>
                  <SelectTrigger id="position">
                    <SelectValue placeholder="Select a position" />
                  </SelectTrigger>
                  <SelectContent>
                    {allPositions.length === 0 ? (
                      <div className="px-2 py-6 text-center text-sm text-gray-500">
                        No positions available
                      </div>
                    ) : (
                      allPositions.map((pos) => (
                        <SelectItem key={pos.ticker} value={pos.ticker}>
                          {pos.ticker} ({pos.assetType}){!pos.isOpen && ' - Closed'}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>

              {(type === 'BUY' || type === 'SELL') && (
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="quantity">
                      Quantity <span className="text-red-500">*</span>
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
                      Price <span className="text-red-500">*</span>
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
                </div>
              )}

              {type === 'DIVIDEND' && (
                <div className="space-y-2">
                  <Label htmlFor="dividendAmount">
                    Amount <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="dividendAmount"
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                  />
                </div>
              )}

              {type === 'OTHERS' && (
                <div className="space-y-2">
                  <Label htmlFor="othersAmount">
                    Amount <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="othersAmount"
                    type="number"
                    step="0.01"
                    placeholder="0.00 (can be negative)"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                  />
                  <p className="text-xs text-gray-500">
                    Enter positive for gains, negative for costs
                  </p>
                </div>
              )}

              <div className="space-y-2">
                <Label>
                  Date & Time <span className="text-red-500">*</span>
                </Label>
                <LocalizationProvider dateAdapter={AdapterDateFns}>
                  <DateTimePicker
                    value={transactionDateTime}
                    onChange={(newValue) => setTransactionDateTime(newValue)}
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

              {(type === 'BUY' || type === 'SELL') && (
                <div className="space-y-2">
                  <Label htmlFor="fees">Transaction Fees</Label>
                  <Input
                    id="fees"
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={fees}
                    onChange={(e) => setFees(e.target.value)}
                  />
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="remarks">Remarks</Label>
                <Textarea
                  id="remarks"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Optional notes about this transaction..."
                  rows={2}
                />
              </div>

              <TagSelector
                tags={tags}
                selectedTags={selectedTags}
                onToggle={toggleTag}
              />

              <div className="flex gap-2 pt-4">
                <Button type="submit" className="flex-1 bg-primary hover:bg-primary/90" disabled={isSubmitting || !isFormValid()}>
                  {isSubmitting ? 'Saving...' : editingTransaction ? 'Update' : 'Add Transaction'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsDialogOpen(false)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Transaction History ({totalItems})</CardTitle>
        </CardHeader>
        <CardContent>
          {/* Search Bar */}
          <div className="flex gap-2 mb-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input
                type="text"
                placeholder="Search by ticker, remarks, or type..."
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
            <Button onClick={handleSearch} disabled={isPaginationLoading}>
              Search
            </Button>
          </div>
          
          {searchQuery && (
            <div className="mb-4 text-sm text-gray-600">
              Showing results for: <span className="font-medium">"{searchQuery}"</span>
            </div>
          )}
          
          {isLoading || isPaginationLoading ? (
            <TransactionListShimmer />
          ) : paginatedTransactions.length > 0 ? (
            <>
              {/* Desktop Table View */}
              <div className="overflow-x-auto hidden md:block -mx-6">
                <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-4 pl-6">
                      <Checkbox
                        checked={selectedIds.size > 0}
                        indeterminate={selectedIds.size > 0 && selectedIds.size < paginatedTransactions.length}
                        onCheckedChange={(checked) => {
                          if (checked) {
                            setSelectedIds(new Set(paginatedTransactions.map(txn => txn.id)))
                          } else {
                            setSelectedIds(new Set())
                          }
                        }}
                      />
                    </TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Position</TableHead>
                    <TableHead className="text-right">Quantity</TableHead>
                    <TableHead className="text-right">Price</TableHead>
                    <TableHead className="text-right">Value</TableHead>
                    <TableHead className="text-right">Fees</TableHead>
                    <TableHead className="text-right pr-6">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedTransactions.map((txn) => {
                    // Find the position this transaction belongs to
                    const position = positions.find(p => p.ticker === txn.ticker)
                    const hasTags = txn.tags && txn.tags.length > 0
                    const isSelected = selectedIds.has(txn.id)
                    
                    return (
                      <>
                        <TableRow 
                          key={txn.id} 
                          className={`${hasTags ? 'border-b-0' : ''} ${isSelected ? 'bg-blue-50' : ''} transition-colors`}
                        >
                          <TableCell className="w-4 pl-6">
                            <Checkbox
                              checked={selectedIds.has(txn.id)}
                              onCheckedChange={(checked) => {
                                if (checked) {
                                  setSelectedIds(prev => new Set([...prev, txn.id]))
                                } else {
                                  setSelectedIds(prev => new Set([...prev].filter(id => id !== txn.id)))
                                }
                              }}
                            />
                          </TableCell>
                          <TableCell>
                            <div>
                              <div>{new Date(txn.date).toLocaleDateString()}</div>
                              <div className="text-xs text-gray-500">
                                {new Date(txn.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <span className={
                              txn.type === 'BUY' ? 'text-green-600 font-medium' :
                              txn.type === 'SELL' ? 'text-red-600 font-medium' :
                              txn.type === 'DIVIDEND' ? 'text-purple-600 font-medium' :
                              txn.type === 'OTHERS' ? 'text-gray-600 font-medium' :
                              ''
                            }>
                              {txn.type}
                            </span>
                          </TableCell>
                          <TableCell>
                            {txn.ticker ? (
                              <div>
                                <div>{txn.ticker}</div>
                                {position && (
                                  <div className="text-xs text-gray-500">
                                    {position.assetType}{!position.isOpen && ' • Closed'}
                                  </div>
                                )}
                              </div>
                            ) : '-'}
                          </TableCell>
                          <TableCell className="text-right">
                            {txn.units ? formatNumberClean(txn.units) : '-'}
                          </TableCell>
                          <TableCell className="text-right">
                            {txn.price ? formatNumberClean(txn.price) : '-'}
                          </TableCell>
                          <TableCell className="text-right">
                            {txn.type === 'BUY' || txn.type === 'SELL'
                              ? formatNumberClean((txn.units || 0) * (txn.price || 0))
                              : txn.type === 'OTHERS' && txn.amount < 0
                              ? `(${formatNumberClean(Math.abs(txn.amount))})`
                              : formatNumberClean(txn.amount)}
                          </TableCell>
                          <TableCell className="text-right">
                            {formatNumberClean(txn.fees)}
                          </TableCell>
                          <TableCell className="text-right pr-6">
                            <div className="flex gap-1 justify-end">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleOpenDialog(txn)}
                              >
                                <Pencil className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleDelete(txn.id)}
                              >
                                <Trash2 className="w-4 h-4 text-red-600" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                        {hasTags && (
                          <TableRow key={`${txn.id}-tags`} className="border-b">
                            <TableCell colSpan={9} className="py-2 bg-gray-50/50 pl-6 pr-6">
                              <TagDisplay 
                                tags={tags} 
                                selectedTagIds={txn.tags!}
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
              
              {/* Mobile Card View */}
              <div className="md:hidden space-y-3">
                {paginatedTransactions.map((txn) => {
                  const position = positions.find(p => p.ticker === txn.ticker)
                  return (
                    <TransactionCard
                      key={txn.id}
                      transaction={txn}
                      position={position}
                      tags={tags}
                      currency={currency}
                      onEdit={() => handleOpenDialog(txn)}
                      onDelete={() => handleDelete(txn.id)}
                    />
                  )
                })}
              </div>
            </>
          ) : (
            <EmptyState
              icon={ArrowLeftRight}
              title="No transactions yet"
              description="Transactions track buy/sell trades, dividends, and other position activities. Add a position first, then log transactions for it."
            />
          )}
        </CardContent>
      </Card>
      
      {paginatedTransactions.length > 0 && (
        <DataPagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          isLoading={isPaginationLoading}
        />
      )}
      
      {/* Bulk Actions Bar - Sticky at top */}
      <AnimatePresence>
        {selectedIds.size > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.2 }}
            className="fixed top-0 left-0 right-0 z-50 bg-primary text-white shadow-lg"
          >
            <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="font-medium">
                  {selectedIds.size} {selectedIds.size === 1 ? 'transaction' : 'transactions'} selected
                </span>
              </div>
              
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setSelectedIds(new Set())}
                  className="bg-white/10 hover:bg-white/20 text-white border-0"
                >
                  Clear Selection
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