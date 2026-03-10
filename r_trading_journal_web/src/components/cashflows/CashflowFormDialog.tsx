import { useState, useEffect } from 'react'
import { Cashflow, Tag } from '../../types'
import { useAddCashflow, useUpdateCashflow } from '../../hooks'
import { useDialog } from '../DialogProvider'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { DateTimePicker } from '../ui/date-time-picker'
import { Textarea } from '../ui/textarea'
import { TagSelector } from '../TagSelector'

interface CashflowFormDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  editingCashflow: Cashflow | null
  tags: Tag[]
  currency: string
  onAddSuccess?: () => void
}

export function CashflowFormDialog({
  isOpen,
  onOpenChange,
  editingCashflow,
  tags,
  currency,
  onAddSuccess
}: CashflowFormDialogProps) {
  const dialog = useDialog()
  const addMutation = useAddCashflow()
  const updateMutation = useUpdateCashflow()
  const isSubmitting = addMutation.isPending || updateMutation.isPending

  const [cashflowDateTime, setCashflowDateTime] = useState<Date | null>(new Date())
  const [type, setType] = useState<'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT'>('DEPOSIT')
  const [amount, setAmount] = useState('')
  const [cashflowCurrency, setCashflowCurrency] = useState(currency)
  const [remarks, setRemarks] = useState('')
  const [selectedTags, setSelectedTags] = useState<string[]>([])

  useEffect(() => {
    if (!isOpen) return
    if (editingCashflow) {
      setCashflowDateTime(new Date(editingCashflow.date))
      setType(editingCashflow.type)
      setAmount(editingCashflow.amount.toString())
      setCashflowCurrency(editingCashflow.currency)
      setRemarks(editingCashflow.remarks || '')
      setSelectedTags(editingCashflow.tags || [])
    } else {
      setCashflowDateTime(new Date())
      setType('DEPOSIT')
      setAmount('')
      setCashflowCurrency(currency)
      setRemarks('')
      setSelectedTags([])
    }
  }, [isOpen, editingCashflow, currency])

  const toggleTag = (tagId: string) => {
    setSelectedTags(prev =>
      prev.includes(tagId)
        ? prev.filter(id => id !== tagId)
        : [...prev, tagId]
    )
  }

  const isFormValid = () => {
    return (
      cashflowDateTime && 
      type && 
      amount && 
      parseFloat(amount) > 0 &&
      cashflowCurrency
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isFormValid()) return
    
    if (!cashflowDateTime) {
      dialog.error('Please select a date and time', 'Validation Error')
      return
    }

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
        await updateMutation.mutateAsync({ id: editingCashflow.id, data: cashflowData })
      } else {
        await addMutation.mutateAsync(cashflowData)
        onAddSuccess?.()
      }

      onOpenChange(false)
    } catch (error) {
      console.error('Error saving cashflow:', error)
      dialog.error('Failed to save cashflow. Please try again.')
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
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
            <Select value={type} onValueChange={(v) => setType(v as 'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT')}>
              <SelectTrigger id="type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DEPOSIT">Deposit</SelectItem>
                <SelectItem value="WITHDRAWAL">Withdrawal</SelectItem>
                <SelectItem value="PROFIT">Profit (Inflow)</SelectItem>
                <SelectItem value="COST">Cost (Outflow)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>
              Date & Time <span className="text-red-500">*</span>
            </Label>
            <DateTimePicker
              value={cashflowDateTime}
              onChange={(newValue) => setCashflowDateTime(newValue)}
            />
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
