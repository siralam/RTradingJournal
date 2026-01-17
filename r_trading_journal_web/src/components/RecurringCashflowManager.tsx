import { useState, useEffect } from 'react'
import { Tag } from '../types'
import { addRecurringCashflow, updateRecurringCashflow, deleteRecurringCashflow, getRecurringCashflows } from '../utils/api'
import { useDialog } from './DialogProvider'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Plus, Pencil, Trash2, Repeat, Clock } from 'lucide-react'
import { formatNumberClean } from '../utils/calculations'
import { format } from 'date-fns'
import { DateTimePicker } from '@mui/x-date-pickers/DateTimePicker'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFnsV3'
import { Textarea } from './ui/textarea'
import { Badge } from './ui/badge'
import { TagSelector } from './TagSelector'
import { Switch } from './ui/switch'
import { RecurringListShimmer } from './LoadingShimmers'

interface RecurringCashflowManagerProps {
  tags: Tag[]
  onRecurringChange: () => void
  currency: string
}

export function RecurringCashflowManager({ 
  tags,
  onRecurringChange,
  currency
}: RecurringCashflowManagerProps) {
  const dialog = useDialog()
  const [recurringCashflows, setRecurringCashflows] = useState<any[]>([])
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editingRecurring, setEditingRecurring] = useState<any | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  
  // Form state
  const [type, setType] = useState<'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT'>('DEPOSIT')
  const [selectedCurrency, setSelectedCurrency] = useState(currency)
  const [amount, setAmount] = useState('')
  const [remarks, setRemarks] = useState('')
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [frequency, setFrequency] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'>('MONTHLY')
  const [interval, setInterval] = useState('1')
  const [startDate, setStartDate] = useState<Date | null>(new Date())
  const [endType, setEndType] = useState<'NEVER' | 'AFTER_COUNT' | 'ON_DATE'>('NEVER')
  const [endCount, setEndCount] = useState('12')
  const [endDate, setEndDate] = useState<Date | null>(null)

  useEffect(() => {
    loadRecurringCashflows()
  }, [])

  const loadRecurringCashflows = async () => {
    try {
      setIsLoading(true)
      const data = await getRecurringCashflows()
      setRecurringCashflows(data)
    } catch (error) {
      console.error('Error loading recurring cashflows:', error)
    } finally {
      setIsLoading(false)
    }
  }

  const resetForm = () => {
    setType('DEPOSIT')
    setSelectedCurrency(currency)
    setAmount('')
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
    if (!type || !startDate || !amount || parseFloat(amount) <= 0 || !selectedCurrency) return false
    if (!interval || parseInt(interval) <= 0) return false
    if (endType === 'AFTER_COUNT' && (!endCount || parseInt(endCount) <= 0)) return false
    if (endType === 'ON_DATE' && !endDate) return false
    return true
  }

  const handleOpenDialog = (recurring?: any) => {
    if (recurring) {
      setEditingRecurring(recurring)
      setType(recurring.type)
      setSelectedCurrency(recurring.currency)
      setAmount(recurring.amount.toString())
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
        type,
        currency: selectedCurrency,
        amount: parseFloat(amount),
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
        await updateRecurringCashflow(editingRecurring.id, recurringData)
      } else {
        await addRecurringCashflow(recurringData)
      }

      onRecurringChange()
      await loadRecurringCashflows()
      setIsDialogOpen(false)
      resetForm()
    } catch (error) {
      console.error('Error saving recurring cashflow:', error)
      dialog.error('Failed to save recurring cashflow. Please try again.')
    } finally{
      setIsSubmitting(false)
    }
  }

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.showDialog({
      title: 'Delete Recurring Cashflow',
      message: 'Are you sure you want to delete this recurring cashflow? Future cashflows from this rule will also be removed.',
      icon: 'delete',
      primaryButton: { label: 'Delete', variant: 'destructive' },
      showCancel: true
    })
    
    if (!confirmed) return

    try {
      await deleteRecurringCashflow(id)
      onRecurringChange()
      await loadRecurringCashflows()
    } catch (error) {
      console.error('Error deleting recurring cashflow:', error)
      dialog.error('Failed to delete recurring cashflow. Please try again.')
    }
  }

  const getFrequencyText = (rec: any) => {
    const intervalNum = rec.interval
    const freq = rec.frequency.toLowerCase()
    if (intervalNum === 1) {
      return freq === 'daily' ? 'Daily' : 
             freq === 'weekly' ? 'Weekly' :
             freq === 'monthly' ? 'Monthly' : 'Yearly'
    }
    return `Every ${intervalNum} ${freq === 'daily' ? 'days' : 
                                     freq === 'weekly' ? 'weeks' :
                                     freq === 'monthly' ? 'months' : 'years'}`
  }

  const getEndText = (rec: any) => {
    if (rec.endType === 'NEVER') return 'Never ends'
    if (rec.endType === 'AFTER_COUNT') return `Ends after ${rec.endCount} occurrences`
    if (rec.endType === 'ON_DATE') return `Ends on ${format(new Date(rec.endDate), 'MMM d, yyyy')}`
    return ''
  }

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
        <div>
          <CardTitle className="text-xl md:text-2xl flex items-center gap-2">
            <Repeat className="w-5 h-5" />
            Recurring Cashflows
          </CardTitle>
          <CardDescription className="hidden md:block">Automate regular deposits and withdrawals</CardDescription>
        </div>
        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <DialogTrigger asChild>
            <Button onClick={() => handleOpenDialog()} className="bg-primary hover:bg-primary/90">
              <Plus className="w-4 h-4 mr-2" />
              Add Recurring
            </Button>
          </DialogTrigger>
          <DialogContent className="max-h-[90vh] overflow-y-auto max-w-2xl">
            <DialogHeader>
              <DialogTitle>{editingRecurring ? 'Edit Recurring Cashflow' : 'Add Recurring Cashflow'}</DialogTitle>
              <DialogDescription>
                Set up automatic cashflows that repeat on a schedule
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="type">Type</Label>
                  <Select value={type} onValueChange={(value: any) => setType(value)}>
                    <SelectTrigger id="type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="DEPOSIT">Deposit</SelectItem>
                      <SelectItem value="WITHDRAWAL">Withdrawal</SelectItem>
                      <SelectItem value="COST">Cost</SelectItem>
                      <SelectItem value="PROFIT">Profit</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="amount">Amount</Label>
                  <Input
                    id="amount"
                    type="number"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="frequency">Frequency</Label>
                  <Select value={frequency} onValueChange={(value: any) => setFrequency(value)}>
                    <SelectTrigger id="frequency">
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
                  <Label htmlFor="interval">Repeat Every</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="interval"
                      type="number"
                      min="1"
                      value={interval}
                      onChange={(e) => setInterval(e.target.value)}
                      className="w-20"
                    />
                    <span className="text-sm text-muted-foreground">
                      {frequency.toLowerCase()}{interval !== '1' ? 's' : ''}
                    </span>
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
                        size: 'small'
                      },
                      popper: {
                        disablePortal: true,
                        sx: { zIndex: 9999 }
                      }
                    }}
                  />
                </LocalizationProvider>
              </div>

              <div className="space-y-3">
                <Label>End Condition</Label>
                <Select value={endType} onValueChange={(value: any) => setEndType(value)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NEVER">Never (continues indefinitely)</SelectItem>
                    <SelectItem value="AFTER_COUNT">After number of occurrences</SelectItem>
                    <SelectItem value="ON_DATE">On specific date</SelectItem>
                  </SelectContent>
                </Select>

                {endType === 'AFTER_COUNT' && (
                  <div className="space-y-2">
                    <Label htmlFor="endCount">Number of Occurrences</Label>
                    <Input
                      id="endCount"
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
                            size: 'small'
                          },
                          popper: {
                            disablePortal: true,
                            sx: { zIndex: 9999 }
                          }
                        }}
                      />
                    </LocalizationProvider>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="currency">Currency</Label>
                <Input
                  id="currency"
                  value={selectedCurrency}
                  onChange={(e) => setSelectedCurrency(e.target.value.toUpperCase())}
                  placeholder="USD"
                  maxLength={3}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="remarks">Remarks (Optional)</Label>
                <Textarea
                  id="remarks"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Add any notes about this recurring cashflow..."
                  rows={2}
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
                  {isSubmitting ? 'Saving...' : (editingRecurring ? 'Update' : 'Create')}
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
          <RecurringListShimmer />
        ) : recurringCashflows.length > 0 ? (
          <div className="space-y-3">
            {recurringCashflows.map(rec => (
              <div key={rec.id} className="border rounded-lg p-4 hover:bg-accent/50 transition-colors">
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-2">
                      <Badge variant={rec.type === 'DEPOSIT' ? 'default' : rec.type === 'WITHDRAWAL' ? 'destructive' : 'secondary'}>
                        {rec.type}
                      </Badge>
                      <span className="text-lg">{formatNumberClean(rec.amount)} {rec.currency}</span>
                      {!rec.isActive && (
                        <Badge variant="outline" className="text-xs">Inactive</Badge>
                      )}
                    </div>
                    
                    <div className="space-y-1 text-sm text-muted-foreground">
                      <div className="flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        <span>{getFrequencyText(rec)}</span>
                      </div>
                      <div>Starts: {format(new Date(rec.startDate), 'MMM d, yyyy')}</div>
                      <div>{getEndText(rec)}</div>
                      {rec.remarks && (
                        <div className="text-xs mt-2 italic">{rec.remarks}</div>
                      )}
                      {rec.tags && rec.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {rec.tags.map((tagId: string) => {
                            const tag = tags.find(t => t.id === tagId)
                            return tag ? (
                              <Badge key={tagId} variant="outline" className="text-xs">
                                <div 
                                  className="w-2 h-2 rounded-full mr-1" 
                                  style={{ backgroundColor: tag.color }}
                                />
                                {tag.name}
                              </Badge>
                            ) : null
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                  
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleOpenDialog(rec)}
                    >
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDelete(rec.id)}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center py-8 text-muted-foreground">
            <Repeat className="w-12 h-12 mx-auto mb-3 opacity-50" />
            <p>No recurring cashflows set up yet</p>
            <p className="text-sm mt-1">Click "Add Recurring" to create your first automated cashflow</p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}