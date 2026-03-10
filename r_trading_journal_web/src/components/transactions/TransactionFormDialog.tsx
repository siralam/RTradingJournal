import { useState, useEffect } from 'react'
import { Transaction, Tag, Position } from '../../types'
import { useAddTransaction, useUpdateTransaction } from '../../hooks'
import { useDialog } from '../DialogProvider'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { DateTimePicker } from '../ui/date-time-picker'
import { Textarea } from '../ui/textarea'
import { TagSelector } from '../TagSelector'

interface TransactionFormDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  positions: Position[]
  tags: Tag[]
  editingTransaction: Transaction | null
  onAddSuccess?: () => void
}

export function TransactionFormDialog({
  isOpen, onOpenChange, positions, tags,
  editingTransaction, onAddSuccess,
}: TransactionFormDialogProps) {
  const dialog = useDialog()
  const addMutation = useAddTransaction()
  const updateMutation = useUpdateTransaction()
  const isSubmitting = addMutation.isPending || updateMutation.isPending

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
  }

  useEffect(() => {
    if (isOpen) {
      if (editingTransaction) {
        setSelectedPosition(editingTransaction.ticker || '')
        setType(editingTransaction.type as 'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS')
        setTransactionDateTime(new Date(editingTransaction.date))
        setQuantity(editingTransaction.units?.toString() || '')
        setPrice(editingTransaction.price?.toString() || editingTransaction.amount?.toString() || '')
        setFees(editingTransaction.fees?.toString() || '0')
        setRemarks(editingTransaction.remarks || '')
        setSelectedTags(editingTransaction.tags || [])
      } else {
        resetForm()
      }
    }
  }, [isOpen, editingTransaction])

  const toggleTag = (tagId: string) => {
    setSelectedTags(prev =>
      prev.includes(tagId) ? prev.filter(id => id !== tagId) : [...prev, tagId]
    )
  }

  const isFormValid = () => {
    if (!selectedPosition || !type || !transactionDateTime) return false
    if (type === 'BUY' || type === 'SELL') {
      return quantity && parseFloat(quantity) > 0 && price && parseFloat(price) > 0
    }
    if (type === 'DIVIDEND' || type === 'OTHERS') {
      return price
    }
    return false
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isFormValid()) return

    if (!transactionDateTime) {
      dialog.error('Please select transaction date and time', 'Validation Error')
      return
    }

    try {
      const position = positions.find(p => p.ticker === selectedPosition)
      if (!position) throw new Error('Selected position not found')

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
        transactionData.amount = parseFloat(price)
      }

      if (editingTransaction) {
        await updateMutation.mutateAsync({ id: editingTransaction.id, data: transactionData })
      } else {
        await addMutation.mutateAsync(transactionData)
        onAddSuccess?.()
      }

      onOpenChange(false)
      resetForm()
    } catch (error) {
      console.error('Error saving transaction:', error)
      dialog.error('Failed to save transaction. Please try again.')
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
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
                {positions.length === 0 ? (
                  <div className="px-2 py-6 text-center text-sm text-gray-500">
                    No positions available
                  </div>
                ) : (
                  positions.map((pos) => (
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
            <DateTimePicker
              value={transactionDateTime}
              onChange={(newValue) => setTransactionDateTime(newValue)}
            />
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
