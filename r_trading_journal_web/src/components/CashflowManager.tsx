import { useState, useEffect } from 'react'
import { Cashflow, Tag } from '../types'
import { addCashflow, updateCashflow, deleteCashflow, getCashflowsPaginated, bulkDeleteCashflows } from '../utils/api'
import { useDialog } from './DialogProvider'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Plus, Pencil, Trash2, ArrowDownCircle, ArrowUpCircle, Repeat } from 'lucide-react'
import { formatNumberClean } from '../utils/calculations'
import { format } from 'date-fns'
import { DateTimePicker } from '@mui/x-date-pickers/DateTimePicker'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFnsV3'
import { Textarea } from './ui/textarea'
import { Badge } from './ui/badge'
import { TagSelector } from './TagSelector'
import { CashflowCard } from './CashflowCard'
import { RecurringCashflowManager } from './RecurringCashflowManager'
import { TagDisplay } from './TagDisplay'
import { CashflowListShimmer } from './LoadingShimmers'
import { EmptyState } from './EmptyState'
import { DollarSign } from 'lucide-react'
import { DataPagination } from './DataPagination'
import { Checkbox } from './ui/checkbox'
import { motion, AnimatePresence } from 'motion/react'

interface CashflowManagerProps {
  cashflows: Cashflow[]
  tags: Tag[]
  onCashflowsChange: () => void
  currency: string
  openAddDialog?: boolean
  onAddDialogClose?: () => void
  isLoading?: boolean
}

export function CashflowManager({ 
  cashflows, 
  tags,
  onCashflowsChange, 
  currency,
  openAddDialog = false,
  onAddDialogClose,
  isLoading = false
}: CashflowManagerProps) {
  const dialog = useDialog()
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editingCashflow, setEditingCashflow] = useState<Cashflow | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  
  // Pagination state
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize] = useState(50)
  const [paginatedCashflows, setPaginatedCashflows] = useState<Cashflow[]>([])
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
  const [cashflowDateTime, setCashflowDateTime] = useState<Date | null>(new Date())
  const [type, setType] = useState<'DEPOSIT' | 'WITHDRAWAL' | 'PROFIT' | 'LOSS'>('DEPOSIT')
  const [amount, setAmount] = useState('')
  const [cashflowCurrency, setCashflowCurrency] = useState(currency)
  const [remarks, setRemarks] = useState('')
  const [selectedTags, setSelectedTags] = useState<string[]>([])

  const resetForm = () => {
    setCashflowDateTime(new Date())
    setType('DEPOSIT')
    setAmount('')
    setCashflowCurrency(currency)
    setRemarks('')
    setSelectedTags([])
    setEditingCashflow(null)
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
      cashflowDateTime && 
      type && 
      amount && 
      parseFloat(amount) > 0 &&
      cashflowCurrency
    )
  }

  const handleOpenDialog = (cashflow?: Cashflow) => {
    if (cashflow) {
      setEditingCashflow(cashflow)
      setCashflowDateTime(new Date(cashflow.date))
      setType(cashflow.type)
      setAmount(cashflow.amount.toString())
      setCashflowCurrency(cashflow.currency)
      setRemarks(cashflow.remarks || '')
      setSelectedTags(cashflow.tags || [])
    } else {
      resetForm()
    }
    setIsDialogOpen(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isFormValid()) return
    
    if (!cashflowDateTime) {
      dialog.error('Please select a date and time', 'Validation Error')
      return
    }

    setIsSubmitting(true)
    try {
      const cashflowData = {
        type,
        amount: parseFloat(amount),
        currency: cashflowCurrency.toUpperCase(),
        date: cashflowDateTime.toISOString(),
        remarks: remarks || undefined,
        tags: selectedTags
      }

      if (editingCashflow) {
        await updateCashflow(editingCashflow.id, cashflowData)
      } else {
        await addCashflow(cashflowData)
      }

      onCashflowsChange()
      setIsDialogOpen(false)
      resetForm()
    } catch (error) {
      console.error('Error saving cashflow:', error)
      dialog.error('Failed to save cashflow. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: 'Delete Cashflow',
      message: 'Are you sure you want to delete this cashflow? This action cannot be undone.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    try {
      await deleteCashflow(id)
      onCashflowsChange()
    } catch (error) {
      console.error('Error deleting cashflow:', error)
      dialog.error('Failed to delete cashflow. Please try again.')
    }
  }

  const handleBulkDelete = async () => {
    const confirmed = await dialog.showDialog({
      title: 'Delete Cashflows',
      message: `Are you sure you want to delete ${selectedIds.size} cashflow${selectedIds.size > 1 ? 's' : ''}? This action cannot be undone.`,
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    setIsDeletingBulk(true)
    try {
      await bulkDeleteCashflows(Array.from(selectedIds))
      onCashflowsChange()
      setSelectedIds(new Set())
    } catch (error) {
      console.error('Error deleting cashflows:', error)
      dialog.error('Failed to delete cashflows. Please try again.')
    } finally {
      setIsDeletingBulk(false)
    }
  }

  // Fetch paginated cashflows
  useEffect(() => {
    const fetchCashflows = async () => {
      if (!isLoading) {
        setIsPaginationLoading(true)
        try {
          const response = await getCashflowsPaginated(currentPage, pageSize)
          setPaginatedCashflows(response.data)
          setTotalItems(response.pagination.totalItems)
          setTotalPages(response.pagination.totalPages)
          setCurrentPage(response.pagination.page)
        } catch (error) {
          console.error('Error fetching cashflows:', error)
          dialog.error('Failed to fetch cashflows. Please try again.')
        } finally {
          setIsPaginationLoading(false)
        }
      }
    }

    fetchCashflows()
  }, [currentPage, pageSize, isLoading])
  
  // Reset to page 1 when cashflows change (after add/edit/delete)
  useEffect(() => {
    const fetchCashflows = async () => {
      if (!isLoading && cashflows.length > 0) {
        setIsPaginationLoading(true)
        try {
          const response = await getCashflowsPaginated(1, pageSize)
          setPaginatedCashflows(response.data)
          setTotalItems(response.pagination.totalItems)
          setTotalPages(response.pagination.totalPages)
          setCurrentPage(1)
        } catch (error) {
          console.error('Error fetching cashflows:', error)
        } finally {
          setIsPaginationLoading(false)
        }
      }
    }

    fetchCashflows()
  }, [cashflows.length, isLoading])

  return (
    <div className="space-y-4 md:space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <div>
            <CardTitle className="text-xl md:text-2xl">Deposits & Withdrawals</CardTitle>
            <CardDescription className="hidden md:block">Track capital flows in and out of your portfolio</CardDescription>
          </div>
          <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
            <DialogTrigger asChild>
              <Button onClick={() => handleOpenDialog()} className="bg-primary hover:bg-primary/90 hidden md:flex">
                <Plus className="w-4 h-4 mr-2" />
                Add Cashflow
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{editingCashflow ? 'Edit Cashflow' : 'Add Cashflow'}</DialogTitle>
                <DialogDescription>
                  {editingCashflow ? 'Update cashflow details' : 'Record a deposit, withdrawal, or other cashflow'}
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleSubmit} className="space-y-6">
                <div className="space-y-2">
                  <Label htmlFor="type">
                    Type <span className="text-red-500">*</span>
                  </Label>
                  <Select value={type} onValueChange={(v) => setType(v as 'DEPOSIT' | 'WITHDRAWAL' | 'PROFIT' | 'LOSS')}>
                    <SelectTrigger id="type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="DEPOSIT">Deposit</SelectItem>
                      <SelectItem value="WITHDRAWAL">Withdrawal</SelectItem>
                      <SelectItem value="PROFIT">Profit (Inflow)</SelectItem>
                      <SelectItem value="LOSS">Loss (Outflow)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>
                    Date & Time <span className="text-red-500">*</span>
                  </Label>
                  <LocalizationProvider dateAdapter={AdapterDateFns}>
                    <DateTimePicker
                      value={cashflowDateTime}
                      onChange={(newValue) => setCashflowDateTime(newValue)}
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

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="amount">
                      Amount <span className="text-red-500">*</span>
                    </Label>
                    <Input
                      id="amount"
                      type="number"
                      step="0.01"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="currency">
                      Currency <span className="text-red-500">*</span>
                    </Label>
                    <Input
                      id="currency"
                      value={cashflowCurrency}
                      onChange={(e) => setCashflowCurrency(e.target.value.toUpperCase())}
                      placeholder="USD"
                      maxLength={3}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="remarks">Remarks (Optional)</Label>
                  <Textarea
                    id="remarks"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Add any notes about this cashflow..."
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
                    {isSubmitting ? 'Saving...' : (editingCashflow ? 'Update' : 'Add')}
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
          {isLoading || isPaginationLoading ? (
            <CashflowListShimmer />
          ) : paginatedCashflows.length > 0 ? (
            <>
              {/* Desktop Table View */}
              <div className="overflow-x-auto hidden md:block -mx-6">
                <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-4 pl-6">
                      <Checkbox
                        checked={selectedIds.size > 0}
                        indeterminate={selectedIds.size > 0 && selectedIds.size < paginatedCashflows.length}
                        onCheckedChange={(checked) => {
                          if (checked) {
                            setSelectedIds(new Set(paginatedCashflows.map(cf => cf.id)))
                          } else {
                            setSelectedIds(new Set())
                          }
                        }}
                      />
                    </TableHead>
                    <TableHead>Date & Time</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Remarks</TableHead>
                    <TableHead className="text-right pr-6">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedCashflows.map((cashflow) => {
                    const isInflow = cashflow.type === 'DEPOSIT' || cashflow.type === 'PROFIT'
                    const IconComponent = isInflow ? ArrowDownCircle : ArrowUpCircle
                    const colorClass = isInflow ? 'text-green-600' : 'text-red-600'
                    const hasTags = cashflow.tags && cashflow.tags.length > 0
                    const isSelected = selectedIds.has(cashflow.id)
                    
                    return (
                      <>
                        <TableRow 
                          key={cashflow.id} 
                          className={`${hasTags ? 'border-b-0' : ''} ${isSelected ? 'bg-blue-50' : ''} transition-colors`}
                        >
                          <TableCell className="w-4 pl-6">
                            <Checkbox
                              checked={selectedIds.has(cashflow.id)}
                              onCheckedChange={(checked) => {
                                if (checked) {
                                  setSelectedIds(prev => new Set([...prev, cashflow.id]))
                                } else {
                                  setSelectedIds(prev => new Set([...prev].filter(id => id !== cashflow.id)))
                                }
                              }}
                            />
                          </TableCell>
                          <TableCell>
                            <div>
                              <div>{format(new Date(cashflow.date), 'MMM dd, yyyy')}</div>
                              <div className="text-xs text-gray-500">
                                {format(new Date(cashflow.date), 'hh:mm a')}
                              </div>
                              {cashflow.recurringCashflowId && (
                                <Badge variant="outline" className="text-xs mt-1">
                                  <Repeat className="w-3 h-3 mr-1" />
                                  Recurring
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <IconComponent className={`w-4 h-4 ${colorClass}`} />
                              <span className={colorClass}>{cashflow.type}</span>
                            </div>
                          </TableCell>
                          <TableCell className={`text-right ${colorClass}`}>
                            {!isInflow && '-'}{formatNumberClean(cashflow.amount)} {cashflow.currency}
                          </TableCell>
                          <TableCell>
                            <div className="max-w-xs truncate text-sm text-gray-600">
                              {cashflow.remarks || '-'}
                            </div>
                          </TableCell>
                          <TableCell className="text-right pr-6">
                            <div className="flex justify-end gap-2">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleOpenDialog(cashflow)}
                              >
                                <Pencil className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleDelete(cashflow.id)}
                              >
                                <Trash2 className="w-4 h-4 text-red-600" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                        {hasTags && (
                          <TableRow key={`${cashflow.id}-tags`} className="border-b">
                            <TableCell colSpan={6} className="py-2 bg-gray-50/50 pl-6 pr-6">
                              <TagDisplay 
                                tags={tags} 
                                selectedTagIds={cashflow.tags!}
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
                {paginatedCashflows.map((cashflow) => (
                  <CashflowCard
                    key={cashflow.id}
                    cashflow={cashflow}
                    tags={tags}
                    currency={currency}
                    onEdit={() => handleOpenDialog(cashflow)}
                    onDelete={() => handleDelete(cashflow.id)}
                  />
                ))}
              </div>
            </>
          ) : (
            <EmptyState
              icon={DollarSign}
              title="No cashflows recorded yet"
              description="Record deposits and withdrawals to track capital flows in and out of your portfolio for accurate TWRR calculations."
            />
          )}
        </CardContent>
      </Card>

      {/* Recurring Cashflows Section */}
      <RecurringCashflowManager 
        tags={tags}
        onRecurringChange={onCashflowsChange}
        currency={currency}
      />

      {/* Pagination */}
      {paginatedCashflows.length > 0 && (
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
                {selectedIds.size} cashflow{selectedIds.size > 1 ? 's' : ''} selected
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