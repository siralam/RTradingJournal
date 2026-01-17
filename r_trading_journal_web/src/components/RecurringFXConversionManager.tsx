import { useState, useEffect } from 'react'
import { Tag } from '../types'
import { addRecurringFXConversion, updateRecurringFXConversion, deleteRecurringFXConversion, getRecurringFXConversions } from '../utils/api'
import { useDialog } from './DialogProvider'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Plus, Pencil, Trash2, Repeat, ArrowRightLeft } from 'lucide-react'
import { formatNumberClean } from '../utils/calculations'
import { format } from 'date-fns'
import { DateTimePicker } from '@mui/x-date-pickers/DateTimePicker'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFnsV3'
import { Textarea } from './ui/textarea'
import { Badge } from './ui/badge'
import { TagSelector } from './TagSelector'
import { Switch } from './ui/switch'
import { Skeleton } from './ui/skeleton'

interface RecurringFXConversionManagerProps {
  tags: Tag[]
  onRecurringChange: () => void
  currency: string
}

export function RecurringFXConversionManager({ 
  tags,
  onRecurringChange,
  currency
}: RecurringFXConversionManagerProps) {
  const dialog = useDialog()
  const [recurringFXConversions, setRecurringFXConversions] = useState<any[]>([])
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editingRecurring, setEditingRecurring] = useState<any | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  
  // Form state
  const [fromCurrency, setFromCurrency] = useState(currency)
  const [fromAmount, setFromAmount] = useState('')
  const [toCurrency, setToCurrency] = useState('')
  const [toAmount, setToAmount] = useState('')
  const [transactionCostCurrency, setTransactionCostCurrency] = useState(currency)
  const [transactionCost, setTransactionCost] = useState('0')
  const [remarks, setRemarks] = useState('')
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [frequency, setFrequency] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'>('MONTHLY')
  const [interval, setInterval] = useState('1')
  const [startDate, setStartDate] = useState<Date | null>(new Date())
  const [endType, setEndType] = useState<'NEVER' | 'AFTER_COUNT' | 'ON_DATE'>('NEVER')
  const [endCount, setEndCount] = useState('12')
  const [endDate, setEndDate] = useState<Date | null>(null)

  useEffect(() => {
    loadRecurringFXConversions()
  }, [])

  const loadRecurringFXConversions = async () => {
    try {
      setIsLoading(true)
      const data = await getRecurringFXConversions()
      setRecurringFXConversions(data)
    } catch (error) {
      console.error('Error loading recurring FX conversions:', error)
    } finally {
      setIsLoading(false)
    }
  }

  const resetForm = () => {
    setFromCurrency(currency)
    setFromAmount('')
    setToCurrency('')
    setToAmount('')
    setTransactionCostCurrency(currency)
    setTransactionCost('0')
    setRemarks('')
    setSelectedTags([])
    setFrequency('MONTHLY')
    setInterval('1')
    setStartDate(new Date())
    setEndType('NEVER')
    setEndCount('12')
    setEndDate(null)
    setEditingRecurring(null)
  }

  const toggleTag = (tagId: string) => {
    setSelectedTags(prev =>
      prev.includes(tagId)
        ? prev.filter(id => id !== tagId)
        : [...prev, tagId]
    )
  }
  
  const isFormValid = () => {
    if (!startDate || !fromCurrency || !fromAmount || parseFloat(fromAmount) <= 0) return false
    if (!toCurrency || !toAmount || parseFloat(toAmount) <= 0) return false
    if (!transactionCostCurrency || transactionCost === '' || parseFloat(transactionCost) < 0) return false
    if (!interval || parseInt(interval) <= 0) return false
    if (endType === 'AFTER_COUNT' && (!endCount || parseInt(endCount) <= 0)) return false
    if (endType === 'ON_DATE' && !endDate) return false
    return true
  }

  const handleOpenDialog = (recurring?: any) => {
    if (recurring) {
      setEditingRecurring(recurring)
      setFromCurrency(recurring.fromCurrency)
      setFromAmount(recurring.fromAmount.toString())
      setToCurrency(recurring.toCurrency)
      setToAmount(recurring.toAmount.toString())
      setTransactionCostCurrency(recurring.transactionCostCurrency)
      setTransactionCost(recurring.transactionCost.toString())
      setRemarks(recurring.remarks || '')
      setSelectedTags(recurring.tags || [])
      setFrequency(recurring.frequency)
      setInterval(recurring.interval.toString())
      setStartDate(new Date(recurring.startDate))
      setEndType(recurring.endType)
      setEndCount(recurring.endCount?.toString() || '12')
      setEndDate(recurring.endDate ? new Date(recurring.endDate) : null)
    } else {
      resetForm()
    }
    setIsDialogOpen(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isFormValid()) return
    
    if (!startDate) {
      dialog.error('Please select a start date', 'Validation Error')
      return
    }

    setIsSubmitting(true)
    try {
      const recurringData = {
        fromCurrency: fromCurrency.toUpperCase(),
        fromAmount: parseFloat(fromAmount),
        toCurrency: toCurrency.toUpperCase(),
        toAmount: parseFloat(toAmount),
        transactionCostCurrency: transactionCostCurrency.toUpperCase(),
        transactionCost: parseFloat(transactionCost),
        remarks: remarks || undefined,
        tags: selectedTags,
        frequency,
        interval: parseInt(interval),
        startDate: startDate.toISOString(),
        endType,
        endCount: endType === 'AFTER_COUNT' ? parseInt(endCount) : undefined,
        endDate: endType === 'ON_DATE' && endDate ? endDate.toISOString() : undefined
      }

      if (editingRecurring) {
        await updateRecurringFXConversion(editingRecurring.id, recurringData)
      } else {
        await addRecurringFXConversion(recurringData)
      }

      await loadRecurringFXConversions()
      onRecurringChange()
      setIsDialogOpen(false)
      resetForm()
    } catch (error) {
      console.error('Error saving recurring FX conversion:', error)
      dialog.error('Failed to save recurring FX conversion. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: 'Delete Recurring FX Conversion',
      message: 'Are you sure you want to delete this recurring FX conversion? Future generated FX conversions will be removed.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    try {
      await deleteRecurringFXConversion(id)
      await loadRecurringFXConversions()
      onRecurringChange()
    } catch (error) {
      console.error('Error deleting recurring FX conversion:', error)
      dialog.error('Failed to delete recurring FX conversion. Please try again.')
    }
  }

  const handleToggleActive = async (recurring: any) => {
    try {
      await updateRecurringFXConversion(recurring.id, {
        ...recurring,
        isActive: !recurring.isActive
      })
      await loadRecurringFXConversions()
      onRecurringChange()
    } catch (error) {
      console.error('Error toggling recurring FX conversion:', error)
      dialog.error('Failed to update recurring FX conversion. Please try again.')
    }
  }

  const getFrequencyText = (recurring: any) => {
    const intervalText = recurring.interval > 1 ? `${recurring.interval} ` : ''
    const frequencyMap = {
      DAILY: 'day(s)',
      WEEKLY: 'week(s)',
      MONTHLY: 'month(s)',
      YEARLY: 'year(s)'
    }
    return `Every ${intervalText}${frequencyMap[recurring.frequency]}`
  }

  const getEndText = (recurring: any) => {
    if (recurring.endType === 'NEVER') return 'Never ends'
    if (recurring.endType === 'AFTER_COUNT') return `After ${recurring.endCount} occurrences`
    if (recurring.endType === 'ON_DATE') return `Until ${format(new Date(recurring.endDate), 'MMM dd, yyyy')}`
    return ''
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
        <div>
          <CardTitle className="text-lg md:text-xl">Recurring FX Conversions</CardTitle>
          <CardDescription className="hidden md:block">Set up recurring foreign exchange transactions</CardDescription>
        </div>
        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <DialogTrigger asChild>
            <Button onClick={() => handleOpenDialog()} size="sm" className="bg-primary hover:bg-primary/90 hidden md:flex">
              <Plus className="w-4 h-4 mr-2" />
              Add Recurring
            </Button>
          </DialogTrigger>
          <DialogContent className="max-h-[90vh] overflow-y-auto max-w-2xl">
            <DialogHeader>
              <DialogTitle>{editingRecurring ? 'Edit Recurring FX Conversion' : 'Add Recurring FX Conversion'}</DialogTitle>
              <DialogDescription>
                Set up an FX conversion that repeats automatically
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="space-y-4 p-4 border rounded-lg">
                <Label className="text-base">From</Label>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="rec-fromAmount">Amount</Label>
                    <Input
                      id="rec-fromAmount"
                      type="number"
                      step="0.01"
                      value={fromAmount}
                      onChange={(e) => setFromAmount(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="rec-fromCurrency">Currency</Label>
                    <Input
                      id="rec-fromCurrency"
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
                    <Label htmlFor="rec-toAmount">Amount</Label>
                    <Input
                      id="rec-toAmount"
                      type="number"
                      step="0.01"
                      value={toAmount}
                      onChange={(e) => setToAmount(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="rec-toCurrency">Currency</Label>
                    <Input
                      id="rec-toCurrency"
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
                    <Label htmlFor="rec-transactionCost">Amount</Label>
                    <Input
                      id="rec-transactionCost"
                      type="number"
                      step="0.01"
                      value={transactionCost}
                      onChange={(e) => setTransactionCost(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="rec-transactionCostCurrency">Currency</Label>
                    <Input
                      id="rec-transactionCostCurrency"
                      value={transactionCostCurrency}
                      onChange={(e) => setTransactionCostCurrency(e.target.value.toUpperCase())}
                      placeholder="USD"
                      maxLength={3}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <Label>Start Date</Label>
                <LocalizationProvider dateAdapter={AdapterDateFns}>
                  <DateTimePicker
                    value={startDate}
                    onChange={(newValue) => setStartDate(newValue)}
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
                        sx: { zIndex: 9999 },
                      },
                    }}
                  />
                </LocalizationProvider>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="rec-frequency">Frequency</Label>
                  <Select value={frequency} onValueChange={(value: any) => setFrequency(value)}>
                    <SelectTrigger id="rec-frequency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="DAILY">Daily</SelectItem>
                      <SelectItem value="WEEKLY">Weekly</SelectItem>
                      <SelectItem value="MONTHLY">Monthly</SelectItem>
                      <SelectItem value="YEARLY">Yearly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="rec-interval">Every (interval)</Label>
                  <Input
                    id="rec-interval"
                    type="number"
                    min="1"
                    value={interval}
                    onChange={(e) => setInterval(e.target.value)}
                    placeholder="1"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="rec-endType">Ends</Label>
                <Select value={endType} onValueChange={(value: any) => setEndType(value)}>
                  <SelectTrigger id="rec-endType">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NEVER">Never</SelectItem>
                    <SelectItem value="AFTER_COUNT">After number of occurrences</SelectItem>
                    <SelectItem value="ON_DATE">On specific date</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {endType === 'AFTER_COUNT' && (
                <div className="space-y-2">
                  <Label htmlFor="rec-endCount">Number of Occurrences</Label>
                  <Input
                    id="rec-endCount"
                    type="number"
                    min="1"
                    value={endCount}
                    onChange={(e) => setEndCount(e.target.value)}
                    placeholder="12"
                  />
                </div>
              )}

              {endType === 'ON_DATE' && (
                <div className="space-y-2">
                  <Label>End Date</Label>
                  <LocalizationProvider dateAdapter={AdapterDateFns}>
                    <DateTimePicker
                      value={endDate}
                      onChange={(newValue) => setEndDate(newValue)}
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
                          sx: { zIndex: 9999 },
                        },
                      }}
                    />
                  </LocalizationProvider>
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="rec-remarks">Remarks (Optional)</Label>
                <Textarea
                  id="rec-remarks"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Add any notes about this recurring FX conversion..."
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
                  {isSubmitting ? 'Saving...' : (editingRecurring ? 'Update' : 'Add')}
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
        {isLoading ? (
          <div className="space-y-3">
            {[...Array(2)].map((_, i) => (
              <Card key={i} className="border">
                <CardContent className="pt-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-6 w-48" />
                      <Skeleton className="h-4 w-32" />
                      <Skeleton className="h-4 w-64" />
                    </div>
                    <div className="flex items-center gap-2">
                      <Skeleton className="h-6 w-10" />
                      <Skeleton className="h-8 w-8" />
                      <Skeleton className="h-8 w-8" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : recurringFXConversions.length > 0 ? (
          <div className="space-y-3">
            {recurringFXConversions.map((recurring) => (
              <Card key={recurring.id} className={`border ${!recurring.isActive ? 'opacity-60' : ''}`}>
                <CardContent className="pt-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 space-y-2">
                      <div className="flex items-center gap-2">
                        <Repeat className="w-4 h-4 text-primary" />
                        <div className="flex items-center gap-2">
                          <span className="text-red-600">
                            -{formatNumberClean(recurring.fromAmount)} {recurring.fromCurrency}
                          </span>
                          <ArrowRightLeft className="w-3 h-3 text-gray-400" />
                          <span className="text-green-600">
                            +{formatNumberClean(recurring.toAmount)} {recurring.toCurrency}
                          </span>
                        </div>
                      </div>
                      {recurring.transactionCost > 0 && (
                        <div className="text-sm text-gray-600">
                          Cost: {formatNumberClean(recurring.transactionCost)} {recurring.transactionCostCurrency}
                        </div>
                      )}
                      <div className="text-sm text-gray-600">
                        {getFrequencyText(recurring)} • Starts {format(new Date(recurring.startDate), 'MMM dd, yyyy')}
                      </div>
                      <div className="text-sm text-gray-600">{getEndText(recurring)}</div>
                      {recurring.remarks && (
                        <div className="text-sm text-gray-600">{recurring.remarks}</div>
                      )}
                      {recurring.tags && recurring.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {recurring.tags.map((tagId: string) => {
                            const tag = tags.find(t => t.id === tagId)
                            return tag ? (
                              <Badge
                                key={tagId}
                                style={{ backgroundColor: tag.color }}
                                className="text-white text-xs"
                              >
                                {tag.name}
                              </Badge>
                            ) : null
                          })}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={recurring.isActive}
                        onCheckedChange={() => handleToggleActive(recurring)}
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleOpenDialog(recurring)}
                      >
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDelete(recurring.id)}
                      >
                        <Trash2 className="w-4 h-4 text-red-600" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <div className="text-center py-8 text-gray-500">
            <p>No recurring FX conversions set up yet.</p>
            <p className="text-sm mt-2">Create one to automatically generate future FX conversions.</p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}