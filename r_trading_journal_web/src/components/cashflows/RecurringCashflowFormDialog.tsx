import { useState, useEffect } from 'react'
import { Tag } from '../../types'
import { useAddRecurringCashflow, useUpdateRecurringCashflow } from '../../hooks'
import { useDialog } from '../DialogProvider'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { DateTimePicker } from '../ui/date-time-picker'
import { Textarea } from '../ui/textarea'
import { TagSelector } from '../TagSelector'

interface RecurringCashflowFormDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  editingRecurring: any | null
  tags: Tag[]
  currency: string
}

export function RecurringCashflowFormDialog({
  isOpen,
  onOpenChange,
  editingRecurring,
  tags,
  currency,
}: RecurringCashflowFormDialogProps) {
  const dialog = useDialog()
  const addMutation = useAddRecurringCashflow()
  const updateMutation = useUpdateRecurringCashflow()
  const isSubmitting = addMutation.isPending || updateMutation.isPending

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
    if (!isOpen) return
    if (editingRecurring) {
      setType(editingRecurring.type)
      setSelectedCurrency(editingRecurring.currency)
      setAmount(editingRecurring.amount.toString())
      setRemarks(editingRecurring.remarks || '')
      setSelectedTags(editingRecurring.tags || [])
      setFrequency(editingRecurring.frequency)
      setInterval(editingRecurring.interval.toString())
      setStartDate(new Date(editingRecurring.startDate))
      setEndType(editingRecurring.endType)
      setEndCount(editingRecurring.endCount?.toString() || '12')
      setEndDate(editingRecurring.endDate ? new Date(editingRecurring.endDate) : null)
    } else {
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
    }
  }, [isOpen, editingRecurring, currency])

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isFormValid()) return
    
    if (!startDate) {
      dialog.error('Please select a start date', 'Validation Error')
      return
    }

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
        await updateMutation.mutateAsync({ id: editingRecurring.id, data: recurringData })
      } else {
        await addMutation.mutateAsync(recurringData)
      }

      onOpenChange(false)
    } catch (error) {
      console.error('Error saving recurring cashflow:', error)
      dialog.error('Failed to save recurring cashflow. Please try again.')
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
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
            <DateTimePicker
              value={startDate}
              onChange={(newValue) => setStartDate(newValue)}
            />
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
                <DateTimePicker
                  value={endDate}
                  onChange={(newValue) => setEndDate(newValue)}
                />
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
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
