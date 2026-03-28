import { useState, useRef } from 'react'
import { Tag } from '../../types'
import { useCreatePosition, useAddTransaction } from '../../hooks'
import { useDialog } from '../DialogProvider'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { CurrencySelect } from '../ui/currency-select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { DateTimePicker } from '../ui/date-time-picker'
import { Textarea } from '../ui/textarea'
import { TagSelector } from '../TagSelector'
import { formatCurrency } from '../../utils/calculations'
import { getSymbolInfo } from '../../utils/marketData'

interface AddPositionDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  tags: Tag[]
  currency: string
  rPercentage: number
}

export function AddPositionDialog({ isOpen, onOpenChange, tags, currency, rPercentage }: AddPositionDialogProps) {
  const dialog = useDialog()
  const createPositionMutation = useCreatePosition()
  const addTransactionMutation = useAddTransaction()
  const isSubmitting = createPositionMutation.isPending || addTransactionMutation.isPending

  const [ticker, setTicker] = useState('')
  const [assetType, setAssetType] = useState<'STOCK' | 'CRYPTO'>('STOCK')
  const [exchange, setExchange] = useState('')
  const [isDetectingExchange, setIsDetectingExchange] = useState(false)
  const [entryDateTime, setEntryDateTime] = useState<Date | null>(new Date())
  const [quantity, setQuantity] = useState('')
  const [price, setPrice] = useState('')
  const [transactionCost, setTransactionCost] = useState('0')
  const [stopLossPrice, setStopLossPrice] = useState('')
  const [positionCurrency, setPositionCurrency] = useState(currency)
  const [newPositionTags, setNewPositionTags] = useState<string[]>([])
  const [positionRemarks, setPositionRemarks] = useState('')
  const lastDetectedTicker = useRef('')

  const resetForm = () => {
    setTicker('')
    setAssetType('STOCK')
    setExchange('')
    setEntryDateTime(new Date())
    setQuantity('')
    setPrice('')
    setTransactionCost('0')
    setStopLossPrice('')
    setPositionCurrency(currency)
    setNewPositionTags([])
    setPositionRemarks('')
    lastDetectedTicker.current = ''
  }

  const toggleTag = (tagId: string) => {
    setNewPositionTags(prev =>
      prev.includes(tagId) ? prev.filter(id => id !== tagId) : [...prev, tagId]
    )
  }

  const detectExchange = async (symbol: string) => {
    setIsDetectingExchange(true)
    try {
      const info = await getSymbolInfo(symbol)
      if (info.exchange) setExchange(info.exchange)
      if (info.currency) setPositionCurrency(info.currency)
      lastDetectedTicker.current = symbol.toUpperCase()
    } catch {
      // Detection failed silently — user can fill exchange manually
    } finally {
      setIsDetectingExchange(false)
    }
  }

  const handleTickerBlur = () => {
    const trimmed = ticker.trim()
    if (assetType !== 'STOCK' || !trimmed) return
    if (trimmed.toUpperCase() === lastDetectedTicker.current) return
    detectExchange(trimmed)
  }

  const handleAssetTypeChange = (newAssetType: 'STOCK' | 'CRYPTO') => {
    setAssetType(newAssetType)
    if (newAssetType === 'CRYPTO') {
      setExchange('')
      lastDetectedTicker.current = ''
    } else if (ticker.trim() && !exchange) {
      detectExchange(ticker.trim())
    }
  }

  const handleAddPosition = async () => {
    if (!ticker.trim()) {
      dialog.error('Please enter a ticker symbol', 'Validation Error')
      return
    }
    if (assetType === 'STOCK' && !exchange.trim()) {
      dialog.error('Please enter an exchange', 'Validation Error')
      return
    }
    if (!quantity || parseFloat(quantity) <= 0) {
      dialog.error('Please enter a valid quantity', 'Validation Error')
      return
    }
    if (!price || parseFloat(price) <= 0) {
      dialog.error('Please enter a valid price', 'Validation Error')
      return
    }
    if (!entryDateTime) {
      dialog.error('Please select entry date and time', 'Validation Error')
      return
    }

    try {
      const units = parseFloat(quantity)
      const pricePerUnit = parseFloat(price)
      const fees = parseFloat(transactionCost || '0')
      const totalAmount = (units * pricePerUnit) + fees

      const positionData: any = {
        ticker: ticker.toUpperCase(),
        assetType,
        exchange: assetType === 'STOCK' ? exchange : '',
        currency: positionCurrency.toUpperCase() || currency,
        entryDate: entryDateTime.toISOString(),
        tags: newPositionTags,
        remarks: positionRemarks || ''
      }

      if (stopLossPrice && parseFloat(stopLossPrice) > 0) {
        positionData.initialStopLoss = parseFloat(stopLossPrice)
      }

      const newPosition = await createPositionMutation.mutateAsync(positionData)

      await addTransactionMutation.mutateAsync({
        type: 'BUY',
        ticker: ticker.toUpperCase(),
        assetType,
        date: entryDateTime.toISOString(),
        units,
        price: pricePerUnit,
        fees,
        amount: totalAmount,
        remarks: undefined,
        positionId: newPosition.id
      } as any)

      onOpenChange(false)
      resetForm()
    } catch (error) {
      console.error('Error adding position:', error)
      dialog.error('Failed to add position. Please try again.')
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add New Position</DialogTitle>
          <DialogDescription>Enter position details and first transaction</DialogDescription>
        </DialogHeader>
        <div className="space-y-6">
          <div className="space-y-4">
            <h3 className="font-medium text-gray-900">Position Details</h3>

            <div className="space-y-2">
              <Label htmlFor="ticker">
                Symbol <span className="text-red-600">*</span>
              </Label>
              <Input
                id="ticker"
                placeholder="e.g. QQQ, AAPL, BTC"
                value={ticker}
                onChange={(e) => setTicker(e.target.value)}
                onBlur={handleTickerBlur}
                className="uppercase"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="assetType">
                Asset Type <span className="text-red-600">*</span>
              </Label>
              <Select value={assetType} onValueChange={handleAssetTypeChange}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="STOCK">Stock</SelectItem>
                  <SelectItem value="CRYPTO">Cryptocurrency</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {assetType === 'STOCK' && (
              <div className="space-y-2">
                <Label htmlFor="exchange">
                  Exchange <span className="text-red-600">*</span>
                </Label>
                <Input
                  id="exchange"
                  placeholder="e.g. NASDAQ, NYSE"
                  value={exchange}
                  onChange={(e) => setExchange(e.target.value)}
                  disabled={isDetectingExchange}
                />
                {isDetectingExchange && (
                  <p className="text-xs text-gray-500">Detecting exchange...</p>
                )}
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="positionCurrency">
                Currency <span className="text-red-600">*</span>
              </Label>
              <CurrencySelect
                id="positionCurrency"
                value={positionCurrency}
                onValueChange={setPositionCurrency}
              />
              <p className="text-xs text-gray-500">
                Currency the asset is priced in
              </p>
            </div>

            <div className="space-y-2">
              <Label>
                Entry Date & Time <span className="text-red-600">*</span>
              </Label>
              <DateTimePicker
                value={entryDateTime}
                onChange={(newValue) => setEntryDateTime(newValue)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="stopLossPrice">Stop Loss Price</Label>
              <Input
                id="stopLossPrice"
                type="number"
                step="0.01"
                placeholder=""
                value={stopLossPrice}
                onChange={(e) => setStopLossPrice(e.target.value)}
              />
              <p className="text-xs text-gray-500">
                Used to calculate risk in R units. R = {rPercentage}% of NAV
              </p>
            </div>

            <TagSelector
              tags={tags}
              selectedTags={newPositionTags}
              onToggle={toggleTag}
            />
          </div>

          <div className="space-y-4 pt-4 border-t">
            <h3 className="font-medium text-gray-900">First Transaction</h3>

            <div className="space-y-2">
              <Label htmlFor="quantity">
                Quantity <span className="text-red-600">*</span>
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
                Price <span className="text-red-600">*</span>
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

            <div className="space-y-2">
              <Label htmlFor="transactionCost">Transaction Cost</Label>
              <Input
                id="transactionCost"
                type="number"
                step="0.01"
                placeholder=""
                value={transactionCost}
                onChange={(e) => setTransactionCost(e.target.value)}
              />
              <p className="text-xs text-gray-500">
                Fees and commissions
              </p>
            </div>

            {quantity && price && (
              <div className="bg-gray-50 p-3 rounded-md">
                <p className="text-sm text-gray-600">
                  Total Cost: {formatCurrency(
                    (parseFloat(quantity) * parseFloat(price)) + parseFloat(transactionCost || '0'),
                    currency
                  )}
                </p>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="positionRemarks">Remarks</Label>
              <Textarea
                id="positionRemarks"
                value={positionRemarks}
                onChange={(e) => setPositionRemarks(e.target.value)}
                placeholder="Optional notes about this position..."
                rows={3}
              />
            </div>
          </div>

          <div className="flex gap-2 pt-4">
            <Button onClick={handleAddPosition} className="flex-1 bg-primary hover:bg-primary/90" disabled={isSubmitting}>
              {isSubmitting ? 'Adding...' : 'Add Position'}
            </Button>
            <Button variant="outline" onClick={() => {
              onOpenChange(false)
              resetForm()
            }}>
              Cancel
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
