import { useState, useEffect } from 'react'
import { FXConversion, Tag } from '../types'
import { addFXConversion, updateFXConversion, deleteFXConversion, getFXConversionsPaginated, bulkDeleteFXConversions } from '../utils/api'
import { useDialog } from './DialogProvider'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Plus, Pencil, Trash2, ArrowRightLeft, Repeat } from 'lucide-react'
import { formatNumberClean } from '../utils/calculations'
import { format } from 'date-fns'
import { DateTimePicker } from '@mui/x-date-pickers/DateTimePicker'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFnsV3'
import { Textarea } from './ui/textarea'
import { Badge } from './ui/badge'
import { TagSelector } from './TagSelector'
import { RecurringFXConversionManager } from './RecurringFXConversionManager'
import { TagDisplay } from './TagDisplay'
import { EmptyState } from './EmptyState'
import { DataPagination } from './DataPagination'
import { Checkbox } from './ui/checkbox'
import { motion, AnimatePresence } from 'motion/react'

interface FXConversionManagerProps {
  fxConversions: FXConversion[]
  tags: Tag[]
  onFXConversionsChange: () => void
  currency: string
  openAddDialog?: boolean
  onAddDialogClose?: () => void
}

export function FXConversionManager({ 
  fxConversions, 
  tags,
  onFXConversionsChange, 
  currency,
  openAddDialog = false,
  onAddDialogClose 
}: FXConversionManagerProps) {
  const dialog = useDialog()
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editingFXConversion, setEditingFXConversion] = useState<FXConversion | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  
  // Pagination state
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize] = useState(50)
  const [paginatedFXConversions, setPaginatedFXConversions] = useState<FXConversion[]>([])
  const [totalItems, setTotalItems] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [isPaginationLoading, setIsPaginationLoading] = useState(false)
  
  // Bulk delete state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [isDeletingBulk, setIsDeletingBulk] = useState(false)
  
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
  const [fxDateTime, setFXDateTime] = useState<Date | null>(new Date())
  const [fromCurrency, setFromCurrency] = useState(currency)
  const [fromAmount, setFromAmount] = useState('')
  const [toCurrency, setToCurrency] = useState('')
  const [toAmount, setToAmount] = useState('')
  const [transactionCostCurrency, setTransactionCostCurrency] = useState(currency)
  const [transactionCost, setTransactionCost] = useState('0')
  const [remarks, setRemarks] = useState('')
  const [selectedTags, setSelectedTags] = useState<string[]>([])

  const resetForm = () => {
    setFXDateTime(new Date())
    setFromCurrency(currency)
    setFromAmount('')
    setToCurrency('')
    setToAmount('')
    setTransactionCostCurrency(currency)
    setTransactionCost('0')
    setRemarks('')
    setSelectedTags([])
    setEditingFXConversion(null)
  }

  const toggleTag = (tagId: string) => {
    setSelectedTags(prev =>
      prev.includes(tagId)
        ? prev.filter(id => id !== tagId)
        : [...prev, tagId]
    )
  }
  
  // Check if form is valid
  const isFormValid = () => {
    return (
      fxDateTime && 
      fromCurrency && 
      fromAmount && 
      parseFloat(fromAmount) > 0 &&
      toCurrency && 
      toAmount && 
      parseFloat(toAmount) > 0 &&
      transactionCostCurrency &&
      transactionCost !== '' &&
      parseFloat(transactionCost) >= 0
    )
  }

  const handleOpenDialog = (fxConversion?: FXConversion) => {
    if (fxConversion) {
      setEditingFXConversion(fxConversion)
      setFXDateTime(new Date(fxConversion.date))
      setFromCurrency(fxConversion.fromCurrency)
      setFromAmount(fxConversion.fromAmount.toString())
      setToCurrency(fxConversion.toCurrency)
      setToAmount(fxConversion.toAmount.toString())
      setTransactionCostCurrency(fxConversion.transactionCostCurrency)
      setTransactionCost(fxConversion.transactionCost.toString())
      setRemarks(fxConversion.remarks || '')
      setSelectedTags(fxConversion.tags || [])
    } else {
      resetForm()
    }
    setIsDialogOpen(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isFormValid()) return
    
    if (!fxDateTime) {
      dialog.error('Please select a date and time', 'Validation Error')
      return
    }

    setIsSubmitting(true)
    try {
      const fxConversionData = {
        date: fxDateTime.toISOString(),
        fromCurrency: fromCurrency.toUpperCase(),
        fromAmount: parseFloat(fromAmount),
        toCurrency: toCurrency.toUpperCase(),
        toAmount: parseFloat(toAmount),
        transactionCostCurrency: transactionCostCurrency.toUpperCase(),
        transactionCost: parseFloat(transactionCost),
        remarks: remarks || undefined,
        tags: selectedTags
      }

      if (editingFXConversion) {
        await updateFXConversion(editingFXConversion.id, fxConversionData)
      } else {
        await addFXConversion(fxConversionData)
      }

      onFXConversionsChange()
      setIsDialogOpen(false)
      resetForm()
    } catch (error) {
      console.error('Error saving FX conversion:', error)
      dialog.error('Failed to save FX conversion. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: 'Delete FX Conversion',
      message: 'Are you sure you want to delete this FX conversion? This action cannot be undone.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    try {
      await deleteFXConversion(id)
      onFXConversionsChange()
    } catch (error) {
      console.error('Error deleting FX conversion:', error)
      dialog.error('Failed to delete FX conversion. Please try again.')
    }
  }

  const handleBulkDelete = async () => {
    const confirmed = await dialog.showDialog({
      title: 'Delete FX Conversions',
      message: 'Are you sure you want to delete the selected FX conversions? This action cannot be undone.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    setIsDeletingBulk(true)
    try {
      await bulkDeleteFXConversions(Array.from(selectedIds))
      onFXConversionsChange()
      setSelectedIds(new Set())
    } catch (error) {
      console.error('Error deleting FX conversions:', error)
      dialog.error('Failed to delete FX conversions. Please try again.')
    } finally {
      setIsDeletingBulk(false)
    }
  }

  // Pagination functions
  const fetchFXConversions = async (page: number) => {
    setIsPaginationLoading(true)
    try {
      const response = await getFXConversionsPaginated(page, pageSize)
      setPaginatedFXConversions(response.data)
      setTotalItems(response.pagination.totalItems)
      setTotalPages(response.pagination.totalPages)
      setCurrentPage(response.pagination.page)
    } catch (error) {
      console.error('Error fetching FX conversions:', error)
      dialog.error('Failed to fetch FX conversions. Please try again.')
    } finally {
      setIsPaginationLoading(false)
    }
  }

  useEffect(() => {
    fetchFXConversions(currentPage)
  }, [currentPage, pageSize])
  
  // Reset to page 1 when FX conversions change (after add/edit/delete)
  useEffect(() => {
    if (fxConversions.length > 0) {
      fetchFXConversions(1)
    }
  }, [fxConversions.length])

  return (
    <div className="space-y-4 md:space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <div>
            <CardTitle className="text-xl md:text-2xl">FX Conversions</CardTitle>
            <CardDescription className="hidden md:block">Track foreign exchange transactions</CardDescription>
          </div>
          <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
            <DialogTrigger asChild>
              <Button onClick={() => handleOpenDialog()} className="bg-primary hover:bg-primary/90 hidden md:flex">
                <Plus className="w-4 h-4 mr-2" />
                Add FX Conversion
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{editingFXConversion ? 'Edit FX Conversion' : 'Add FX Conversion'}</DialogTitle>
                <DialogDescription>
                  {editingFXConversion ? 'Update FX conversion details' : 'Record a foreign exchange transaction'}
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleSubmit} className="space-y-6">
                <div className="space-y-2">
                  <Label>Date & Time</Label>
                  <LocalizationProvider dateAdapter={AdapterDateFns}>
                    <DateTimePicker
                      value={fxDateTime}
                      onChange={(newValue) => setFXDateTime(newValue)}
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

                <div className="space-y-4 p-4 border rounded-lg">
                  <Label className="text-base">From</Label>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="fromAmount">Amount</Label>
                      <Input
                        id="fromAmount"
                        type="number"
                        step="0.01"
                        value={fromAmount}
                        onChange={(e) => setFromAmount(e.target.value)}
                        placeholder="0.00"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="fromCurrency">Currency</Label>
                      <Input
                        id="fromCurrency"
                        value={fromCurrency}
                        onChange={(e) => setFromCurrency(e.target.value.toUpperCase())}
                        placeholder="USD"
                        maxLength={3}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex justify-center">
                  <ArrowRightLeft className="w-5 h-5 text-gray-400" />
                </div>

                <div className="space-y-4 p-4 border rounded-lg">
                  <Label className="text-base">To</Label>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="toAmount">Amount</Label>
                      <Input
                        id="toAmount"
                        type="number"
                        step="0.01"
                        value={toAmount}
                        onChange={(e) => setToAmount(e.target.value)}
                        placeholder="0.00"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="toCurrency">Currency</Label>
                      <Input
                        id="toCurrency"
                        value={toCurrency}
                        onChange={(e) => setToCurrency(e.target.value.toUpperCase())}
                        placeholder="EUR"
                        maxLength={3}
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-4 p-4 border rounded-lg bg-gray-50">
                  <Label className="text-base">Transaction Cost</Label>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="transactionCost">Amount</Label>
                      <Input
                        id="transactionCost"
                        type="number"
                        step="0.01"
                        value={transactionCost}
                        onChange={(e) => setTransactionCost(e.target.value)}
                        placeholder="0.00"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="transactionCostCurrency">Currency</Label>
                      <Input
                        id="transactionCostCurrency"
                        value={transactionCostCurrency}
                        onChange={(e) => setTransactionCostCurrency(e.target.value.toUpperCase())}
                        placeholder="USD"
                        maxLength={3}
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="remarks">Remarks (Optional)</Label>
                  <Textarea
                    id="remarks"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Add any notes about this FX conversion..."
                    rows={3}
                  />
                </div>

                <TagSelector
                  tags={tags}
                  selectedTags={selectedTags}
                  onToggle={toggleTag}
                />

                <div className="flex gap-2">
                  <Button 
                    type="submit" 
                    className="flex-1 bg-primary hover:bg-primary/90"
                    disabled={!isFormValid() || isSubmitting}
                  >
                    {isSubmitting ? 'Saving...' : (editingFXConversion ? 'Update' : 'Add')}
                  </Button>
                  <Button 
                    type="button" 
                    variant="outline" 
                    onClick={() => {
                      setIsDialogOpen(false)
                      resetForm()
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        </CardHeader>
        <CardContent>
          {isPaginationLoading ? (
            <div className="flex justify-center items-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
            </div>
          ) : paginatedFXConversions.length > 0 ? (
            <>
              {/* Desktop Table View */}
              <div className="overflow-x-auto hidden md:block -mx-6">
                <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-4 pl-6">
                      <Checkbox
                        checked={selectedIds.size > 0}
                        indeterminate={selectedIds.size > 0 && selectedIds.size < paginatedFXConversions.length}
                        onCheckedChange={(checked) => {
                          if (checked) {
                            setSelectedIds(new Set(paginatedFXConversions.map(fx => fx.id)))
                          } else {
                            setSelectedIds(new Set())
                          }
                        }}
                      />
                    </TableHead>
                    <TableHead>Date & Time</TableHead>
                    <TableHead>From</TableHead>
                    <TableHead className="text-center">→</TableHead>
                    <TableHead>To</TableHead>
                    <TableHead>Transaction Cost</TableHead>
                    <TableHead>Remarks</TableHead>
                    <TableHead className="text-right pr-6">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedFXConversions.map((fxConversion) => {
                    const hasTags = fxConversion.tags && fxConversion.tags.length > 0
                    const isSelected = selectedIds.has(fxConversion.id)
                    
                    return (
                      <>
                        <TableRow 
                          key={fxConversion.id} 
                          className={`${hasTags ? 'border-b-0' : ''} ${isSelected ? 'bg-blue-50' : ''} transition-colors`}
                        >
                          <TableCell className="w-4 pl-6">
                            <Checkbox
                              checked={selectedIds.has(fxConversion.id)}
                              onCheckedChange={(checked) => {
                                if (checked) {
                                  setSelectedIds(prev => new Set([...prev, fxConversion.id]))
                                } else {
                                  setSelectedIds(prev => new Set([...prev].filter(id => id !== fxConversion.id)))
                                }
                              }}
                            />
                          </TableCell>
                          <TableCell>
                            <div>
                              <div>{format(new Date(fxConversion.date), 'MMM dd, yyyy')}</div>
                              <div className="text-xs text-gray-500">
                                {format(new Date(fxConversion.date), 'hh:mm a')}
                              </div>
                              {fxConversion.recurringFXConversionId && (
                                <Badge variant="outline" className="text-xs mt-1">
                                  <Repeat className="w-3 h-3 mr-1" />
                                  Recurring
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="text-red-600">
                              -{formatNumberClean(fxConversion.fromAmount)} {fxConversion.fromCurrency}
                            </div>
                          </TableCell>
                          <TableCell className="text-center">
                            <ArrowRightLeft className="w-4 h-4 mx-auto text-gray-400" />
                          </TableCell>
                          <TableCell>
                            <div className="text-green-600">
                              +{formatNumberClean(fxConversion.toAmount)} {fxConversion.toCurrency}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="text-gray-600">
                              {fxConversion.transactionCost > 0 ? (
                                <>-{formatNumberClean(fxConversion.transactionCost)} {fxConversion.transactionCostCurrency}</>
                              ) : (
                                '-'
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="max-w-xs truncate text-sm text-gray-600">
                              {fxConversion.remarks || '-'}
                            </div>
                          </TableCell>
                          <TableCell className="text-right pr-6">
                            <div className="flex justify-end gap-2">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleOpenDialog(fxConversion)}
                              >
                                <Pencil className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleDelete(fxConversion.id)}
                              >
                                <Trash2 className="w-4 h-4 text-red-600" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                        {hasTags && (
                          <TableRow key={`${fxConversion.id}-tags`} className="border-b">
                            <TableCell colSpan={8} className="py-2 bg-gray-50/50 pl-6 pr-6">
                              <TagDisplay 
                                tags={tags} 
                                selectedTagIds={fxConversion.tags!}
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
                {paginatedFXConversions.map((fxConversion) => (
                  <Card key={fxConversion.id} className="border">
                    <CardContent className="pt-4 space-y-3">
                      <div className="flex justify-between items-start">
                        <div>
                          <div className="text-sm">{format(new Date(fxConversion.date), 'MMM dd, yyyy')}</div>
                          <div className="text-xs text-gray-500">
                            {format(new Date(fxConversion.date), 'hh:mm a')}
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleOpenDialog(fxConversion)}
                            className="h-8 w-8 p-0"
                          >
                            <Pencil className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleDelete(fxConversion.id)}
                            className="h-8 w-8 p-0"
                          >
                            <Trash2 className="w-4 h-4 text-red-600" />
                          </Button>
                        </div>
                      </div>
                      
                      {fxConversion.tags && fxConversion.tags.length > 0 && (
                        <div className="mb-3">
                          <TagDisplay 
                            tags={tags} 
                            selectedTagIds={fxConversion.tags}
                            maxVisible={6}
                            size="sm"
                          />
                        </div>
                      )}
                      
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="text-red-600">
                            -{formatNumberClean(fxConversion.fromAmount)} {fxConversion.fromCurrency}
                          </div>
                          <ArrowRightLeft className="w-4 h-4 text-gray-400" />
                          <div className="text-green-600">
                            +{formatNumberClean(fxConversion.toAmount)} {fxConversion.toCurrency}
                          </div>
                        </div>
                        
                        {fxConversion.transactionCost > 0 && (
                          <div className="text-sm text-gray-600">
                            Cost: {formatNumberClean(fxConversion.transactionCost)} {fxConversion.transactionCostCurrency}
                          </div>
                        )}
                      </div>
                      
                      {fxConversion.recurringFXConversionId && (
                        <Badge variant="outline" className="text-xs">
                          <Repeat className="w-3 h-3 mr-1" />
                          Recurring
                        </Badge>
                      )}
                      
                      {fxConversion.remarks && (
                        <div className="text-sm text-gray-600 pt-2 border-t"> {fxConversion.remarks}</div>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            </>
          ) : (
            <EmptyState
              icon={Repeat}
              title="No FX conversions recorded yet"
              description="Record foreign exchange transactions to track currency conversions and transaction costs"
            />
          )}
        </CardContent>
      </Card>

      {/* Recurring FX Conversions Section */}
      <RecurringFXConversionManager 
        tags={tags}
        onRecurringChange={onFXConversionsChange}
        currency={currency}
      />
      
      {/* Pagination */}
      {paginatedFXConversions.length > 0 && (
        <DataPagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          isLoading={isPaginationLoading}
        />
      )}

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
                {selectedIds.size} FX conversion{selectedIds.size > 1 ? 's' : ''} selected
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