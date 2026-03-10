import { useState, useEffect } from 'react'
import { Tag } from '../../types'
import { useAddRecurringFXConversion, useUpdateRecurringFXConversion } from '../../hooks'
import { useDialog } from '../DialogProvider'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { DateTimePicker } from '../ui/date-time-picker'
import { Textarea } from '../ui/textarea'
import { TagSelector } from '../TagSelector'
import { ArrowRightLeft } from 'lucide-react'

interface RecurringFXConversionFormDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  editingRecurring: any | null
  tags: Tag[]
  currency: string
}

export function RecurringFXConversionFormDialog({
  isOpen,
  onOpenChange,
  editingRecurring,
  tags,
  currency,
}: RecurringFXConversionFormDialogProps) {
  const dialog = useDialog()
  const addMutation = useAddRecurringFXConversion()
  const updateMutation = useUpdateRecurringFXConversion()
  const isSubmitting = addMutation.isPending || updateMutation.isPending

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
    if (!isOpen) return
    if (editingRecurring) {
      setFromCurrency(editingRecurring.fromCurrency)
      setFromAmount(editingRecurring.fromAmount.toString())
      setToCurrency(editingRecurring.toCurrency)
      setToAmount(editingRecurring.toAmount.toString())
      setTransactionCostCurrency(editingRecurring.transactionCostCurrency)
      setTransactionCost(editingRecurring.transactionCost.toString())
      setRemarks(editingRecurring.remarks || '')
      setSelectedTags(editingRecurring.tags || [])
      setFrequency(editingRecurring.frequency)
      setInterval(editingRecurring.interval.toString())
      setStartDate(new Date(editingRecurring.startDate))
      setEndType(editingRecurring.endType)
      setEndCount(editingRecurring.endCount?.toString() || '12')
      setEndDate(editingRecurring.endDate ? new Date(editingRecurring.endDate) : null)
    } else {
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
    if (!startDate || !fromCurrency || !fromAmount || parseFloat(fromAmount) <= 0) return false
    if (!toCurrency || !toAmount || parseFloat(toAmount) <= 0) return false
    if (!transactionCostCurrency || transactionCost === '' || parseFloat(transactionCost) < 0) return false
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
        await updateMutation.mutateAsync({ id: editingRecurring.id, data: recurringData })
      } else {
        await addMutation.mutateAsync(recurringData)
      }

      onOpenChange(false)
    } catch (error) {
      console.error('Error saving recurring FX conversion:', error)
      dialog.error('Failed to save recurring FX conversion. Please try again.')
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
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
            <DateTimePicker
              value={startDate}
              onChange={(newValue) => setStartDate(newValue)}
            />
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
              <DateTimePicker
                value={endDate}
                onChange={(newValue) => setEndDate(newValue)}
              />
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
