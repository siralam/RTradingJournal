import { useState, useEffect } from 'react'
import { FXConversion, Tag } from '../../types'
import { useAddFXConversion, useUpdateFXConversion } from '../../hooks'
import { useDialog } from '../DialogProvider'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { DateTimePicker } from '../ui/date-time-picker'
import { Textarea } from '../ui/textarea'
import { TagSelector } from '../TagSelector'
import { ArrowRightLeft } from 'lucide-react'

interface FXConversionFormDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  editingFXConversion: FXConversion | null
  tags: Tag[]
  currency: string
  onAddSuccess?: () => void
}

export function FXConversionFormDialog({
  isOpen,
  onOpenChange,
  editingFXConversion,
  tags,
  currency,
  onAddSuccess
}: FXConversionFormDialogProps) {
  const dialog = useDialog()
  const addMutation = useAddFXConversion()
  const updateMutation = useUpdateFXConversion()
  const isSubmitting = addMutation.isPending || updateMutation.isPending

  const [fxDateTime, setFXDateTime] = useState<Date | null>(new Date())
  const [fromCurrency, setFromCurrency] = useState(currency)
  const [fromAmount, setFromAmount] = useState('')
  const [toCurrency, setToCurrency] = useState('')
  const [toAmount, setToAmount] = useState('')
  const [transactionCostCurrency, setTransactionCostCurrency] = useState(currency)
  const [transactionCost, setTransactionCost] = useState('0')
  const [remarks, setRemarks] = useState('')
  const [selectedTags, setSelectedTags] = useState<string[]>([])

  useEffect(() => {
    if (!isOpen) return
    if (editingFXConversion) {
      setFXDateTime(new Date(editingFXConversion.date))
      setFromCurrency(editingFXConversion.fromCurrency)
      setFromAmount(editingFXConversion.fromAmount.toString())
      setToCurrency(editingFXConversion.toCurrency)
      setToAmount(editingFXConversion.toAmount.toString())
      setTransactionCostCurrency(editingFXConversion.transactionCostCurrency)
      setTransactionCost(editingFXConversion.transactionCost.toString())
      setRemarks(editingFXConversion.remarks || '')
      setSelectedTags(editingFXConversion.tags || [])
    } else {
      setFXDateTime(new Date())
      setFromCurrency(currency)
      setFromAmount('')
      setToCurrency('')
      setToAmount('')
      setTransactionCostCurrency(currency)
      setTransactionCost('0')
      setRemarks('')
      setSelectedTags([])
    }
  }, [isOpen, editingFXConversion, currency])

  const toggleTag = (tagId: string) => {
    setSelectedTags(prev =>
      prev.includes(tagId)
        ? prev.filter(id => id !== tagId)
        : [...prev, tagId]
    )
  }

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isFormValid()) return
    
    if (!fxDateTime) {
      dialog.error('Please select a date and time', 'Validation Error')
      return
    }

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
        await updateMutation.mutateAsync({ id: editingFXConversion.id, data: fxConversionData })
      } else {
        await addMutation.mutateAsync(fxConversionData)
        onAddSuccess?.()
      }

      onOpenChange(false)
    } catch (error) {
      console.error('Error saving FX conversion:', error)
      dialog.error('Failed to save FX conversion. Please try again.')
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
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
            <DateTimePicker
              value={fxDateTime}
              onChange={(newValue) => setFXDateTime(newValue)}
            />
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
