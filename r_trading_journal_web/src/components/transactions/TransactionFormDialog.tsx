import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Transaction, Tag, Position } from '../../types'
import { useAddTransaction, useUpdateTransaction } from '../../hooks'
import { useDialog } from '../DialogProvider'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { cn } from '../ui/utils'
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
  defaultPositionTicker?: string | null
  onAddSuccess?: () => void
}

export function TransactionFormDialog({
  isOpen, onOpenChange, positions, tags,
  editingTransaction, defaultPositionTicker, onAddSuccess,
}: TransactionFormDialogProps) {
  const { t } = useTranslation()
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
        if (defaultPositionTicker) setSelectedPosition(defaultPositionTicker)
      }
    }
  }, [isOpen, editingTransaction, defaultPositionTicker])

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
      dialog.error(t('transactions.selectDateTimeError'), t('common.error'))
      return
    }

    try {
      const position = positions.find(p => p.ticker === selectedPosition)
      if (!position) throw new Error('Selected position not found')

      const transactionData: any = {
        positionId: position.id,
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
      dialog.error(t('transactions.saveFailed'))
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editingTransaction ? t('transactions.editTitle') : t('transactions.addTitle')}</DialogTitle>
          <DialogDescription>
            {editingTransaction ? t('transactions.editDescription') : t('transactions.addDescription')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label>
              {t('common.type')} <span className="text-red-500">*</span>
            </Label>
            <div className="grid grid-cols-4 gap-2">
              {(['BUY', 'SELL', 'DIVIDEND', 'OTHERS'] as const).map((v) => {
                const isActive = type === v
                const activeClass =
                  v === 'BUY'
                    ? 'bg-green-600 border-green-600 text-white hover:bg-green-700'
                    : v === 'SELL'
                    ? 'bg-red-600 border-red-600 text-white hover:bg-red-700'
                    : 'bg-primary border-primary text-primary-foreground hover:bg-primary/90'
                const inactiveClass =
                  v === 'BUY'
                    ? 'border-green-600 text-green-600 hover:bg-green-50 dark:hover:bg-green-950'
                    : v === 'SELL'
                    ? 'border-red-600 text-red-600 hover:bg-red-50 dark:hover:bg-red-950'
                    : 'border-primary text-primary hover:bg-primary/10'
                const label =
                  v === 'BUY'
                    ? t('transactions.buy')
                    : v === 'SELL'
                    ? t('transactions.sell')
                    : v === 'DIVIDEND'
                    ? t('transactions.dividend')
                    : t('transactions.others')
                return (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setType(v)}
                    className={cn(
                      'rounded-md border px-3 py-2 text-sm font-medium transition-colors',
                      isActive ? activeClass : inactiveClass
                    )}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="position">
              {t('transactions.existingPosition')} <span className="text-red-500">*</span>
            </Label>
            <Select value={selectedPosition} onValueChange={setSelectedPosition}>
              <SelectTrigger id="position">
                <SelectValue placeholder={t('transactions.selectPosition')} />
              </SelectTrigger>
              <SelectContent>
                {positions.length === 0 ? (
                  <div className="px-2 py-6 text-center text-sm text-gray-500">
                    {t('transactions.noPositionsAvailable')}
                  </div>
                ) : (
                  positions.map((pos) => (
                    <SelectItem key={pos.ticker} value={pos.ticker}>
                      {pos.ticker} ({pos.assetType}){!pos.isOpen && t('transactions.closed')}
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
                  {t('transactions.quantity')} <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="quantity"
                  type="number"
                  step="0.00000001"
                  placeholder=""
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="price">
                  {t('transactions.price')} <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="price"
                  type="number"
                  step="0.01"
                  placeholder=""
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </div>
            </div>
          )}

          {type === 'DIVIDEND' && (
            <div className="space-y-2">
              <Label htmlFor="dividendAmount">
                {t('common.amount')} <span className="text-red-500">*</span>
              </Label>
              <Input
                id="dividendAmount"
                type="number"
                step="0.01"
                placeholder=""
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>
          )}

          {type === 'OTHERS' && (
            <div className="space-y-2">
              <Label htmlFor="othersAmount">
                {t('common.amount')} <span className="text-red-500">*</span>
              </Label>
              <Input
                id="othersAmount"
                type="number"
                step="0.01"
                placeholder=""
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
              <p className="text-xs text-gray-500">
                {t('transactions.othersHint')}
              </p>
            </div>
          )}

          <div className="space-y-2">
            <Label>
              {t('common.dateTime')} <span className="text-red-500">*</span>
            </Label>
            <DateTimePicker
              value={transactionDateTime}
              onChange={(newValue) => setTransactionDateTime(newValue)}
            />
          </div>

          {(type === 'BUY' || type === 'SELL') && (
            <div className="space-y-2">
              <Label htmlFor="fees">{t('transactions.fees')}</Label>
              <Input
                id="fees"
                type="number"
                step="0.01"
                placeholder=""
                value={fees}
                onChange={(e) => setFees(e.target.value)}
              />
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="remarks">{t('positions.remarks')}</Label>
            <Textarea
              id="remarks"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={t('transactions.remarksPlaceholder')}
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
              {isSubmitting ? t('common.saving') : editingTransaction ? t('common.update') : t('transactions.addTitle')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
