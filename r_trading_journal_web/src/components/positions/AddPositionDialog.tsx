import { useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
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
import { CryptoCoinSearch } from '../ui/crypto-coin-search'
import { getSymbolInfo } from '../../utils/marketData'
import { CoinListEntry } from '../../utils/marketData'

interface AddPositionDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  tags: Tag[]
  currency: string
  rPercentage: number
}

export function AddPositionDialog({ isOpen, onOpenChange, tags, currency, rPercentage }: AddPositionDialogProps) {
  const { t } = useTranslation()
  const dialog = useDialog()
  const createPositionMutation = useCreatePosition()
  const addTransactionMutation = useAddTransaction()
  const isSubmitting = createPositionMutation.isPending || addTransactionMutation.isPending

  const [assetType, setAssetType] = useState<'STOCK' | 'CRYPTO' | ''>('')
  const [ticker, setTicker] = useState('')
  const [coinGeckoId, setCoinGeckoId] = useState('')
  const [selectedCoinDisplay, setSelectedCoinDisplay] = useState('')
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
    setAssetType('')
    setTicker('')
    setCoinGeckoId('')
    setSelectedCoinDisplay('')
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
    // Clear fields that are type-specific
    setTicker('')
    setCoinGeckoId('')
    setSelectedCoinDisplay('')
    setExchange('')
    lastDetectedTicker.current = ''
    // Crypto prices come from CoinGecko in USD; stock defaults back to user's base currency
    setPositionCurrency(newAssetType === 'CRYPTO' ? 'USD' : currency)
  }

  const handleCoinSelect = (coin: CoinListEntry) => {
    setTicker(coin.symbol.toUpperCase())
    setCoinGeckoId(coin.id)
    setSelectedCoinDisplay(`${coin.symbol.toUpperCase()} (${coin.name})`)
  }

  const handleAddPosition = async () => {
    if (!assetType) {
      dialog.error(t('positions.selectAssetTypeFirst'), t('positions.validationError'))
      return
    }
    if (assetType === 'STOCK' && !ticker.trim()) {
      dialog.error(t('positions.enterTicker'), t('positions.validationError'))
      return
    }
    if (assetType === 'CRYPTO' && !coinGeckoId) {
      dialog.error(t('positions.selectCoinFromList'), t('positions.validationError'))
      return
    }
    if (assetType === 'STOCK' && !exchange.trim()) {
      dialog.error(t('positions.enterExchange'), t('positions.validationError'))
      return
    }
    if (!quantity || parseFloat(quantity) <= 0) {
      dialog.error(t('positions.enterQuantity'), t('positions.validationError'))
      return
    }
    if (!price || parseFloat(price) <= 0) {
      dialog.error(t('positions.enterPrice'), t('positions.validationError'))
      return
    }
    if (!entryDateTime) {
      dialog.error(t('positions.selectEntryDateTime'), t('positions.validationError'))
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

      if (assetType === 'CRYPTO' && coinGeckoId) {
        positionData.coinGeckoId = coinGeckoId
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
      dialog.error(t('positions.addFailed'))
    }
  }

  const hasAssetType = assetType === 'STOCK' || assetType === 'CRYPTO'

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('positions.addNewTitle')}</DialogTitle>
          <DialogDescription>{t('positions.addNewDescription')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-6">
          <div className="space-y-4">
            <h3 className="font-medium text-gray-900">{t('positions.positionDetails')}</h3>

            <div className="space-y-2">
              <Label htmlFor="assetType">
                {t('positions.assetType')} <span className="text-red-600">*</span>
              </Label>
              <Select value={assetType} onValueChange={handleAssetTypeChange}>
                <SelectTrigger>
                  <SelectValue placeholder={t('positions.selectAssetType')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="STOCK">{t('positions.stock')}</SelectItem>
                  <SelectItem value="CRYPTO">{t('positions.crypto')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {!hasAssetType && (
              <p className="text-sm text-muted-foreground">{t('positions.selectAssetTypeFirst')}</p>
            )}

            {assetType === 'STOCK' && (
              <div className="space-y-2">
                <Label htmlFor="ticker">
                  {t('positions.symbol')} <span className="text-red-600">*</span>
                </Label>
                <Input
                  id="ticker"
                  placeholder={t('positions.symbolPlaceholder')}
                  value={ticker}
                  onChange={(e) => setTicker(e.target.value)}
                  onBlur={handleTickerBlur}
                  className="uppercase"
                />
              </div>
            )}

            {assetType === 'CRYPTO' && (
              <div className="space-y-2">
                <Label>
                  {t('positions.symbol')} <span className="text-red-600">*</span>
                </Label>
                <CryptoCoinSearch
                  onSelect={handleCoinSelect}
                  value={selectedCoinDisplay}
                />
              </div>
            )}

            {hasAssetType && (
              <>
                {assetType === 'STOCK' && (
                  <div className="space-y-2">
                    <Label htmlFor="exchange">
                      {t('positions.exchange')} <span className="text-red-600">*</span>
                    </Label>
                    <Input
                      id="exchange"
                      placeholder={t('positions.exchangePlaceholder')}
                      value={exchange}
                      onChange={(e) => setExchange(e.target.value)}
                      disabled={isDetectingExchange}
                    />
                    {isDetectingExchange && (
                      <p className="text-xs text-gray-500">{t('positions.detectingExchange')}</p>
                    )}
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="positionCurrency">
                    {t('common.currency')} <span className="text-red-600">*</span>
                  </Label>
                  <CurrencySelect
                    id="positionCurrency"
                    value={positionCurrency}
                    onValueChange={setPositionCurrency}
                    disabled={assetType === 'CRYPTO'}
                  />
                  <p className="text-xs text-gray-500">
                    {assetType === 'CRYPTO'
                      ? t('positions.cryptoCurrencyNote')
                      : t('positions.currencyNote')}
                  </p>
                </div>

                <div className="space-y-2">
                  <Label>
                    {t('positions.entryDateTime')} <span className="text-red-600">*</span>
                  </Label>
                  <DateTimePicker
                    value={entryDateTime}
                    onChange={(newValue) => setEntryDateTime(newValue)}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="stopLossPrice">{t('positions.stopLossPrice')}</Label>
                  <Input
                    id="stopLossPrice"
                    type="number"
                    step="0.01"
                    placeholder=""
                    value={stopLossPrice}
                    onChange={(e) => setStopLossPrice(e.target.value)}
                  />
                  <p className="text-xs text-gray-500">
                    {t('positions.stopLossHint', { percentage: rPercentage })}
                  </p>
                </div>

                <TagSelector
                  tags={tags}
                  selectedTags={newPositionTags}
                  onToggle={toggleTag}
                />
              </>
            )}
          </div>

          {hasAssetType && (
            <div className="space-y-4 pt-4 border-t">
              <h3 className="font-medium text-gray-900">{t('positions.firstTransaction')}</h3>

              <div className="space-y-2">
                <Label htmlFor="quantity">
                  {t('common.quantity')} <span className="text-red-600">*</span>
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
                  {t('transactions.price')} <span className="text-red-600">*</span>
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
                <Label htmlFor="transactionCost">{t('common.transactionCost')}</Label>
                <Input
                  id="transactionCost"
                  type="number"
                  step="0.01"
                  placeholder=""
                  value={transactionCost}
                  onChange={(e) => setTransactionCost(e.target.value)}
                />
                <p className="text-xs text-gray-500">
                  {t('positions.transactionCostHint')}
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="positionRemarks">{t('positions.remarks')}</Label>
                <Textarea
                  id="positionRemarks"
                  value={positionRemarks}
                  onChange={(e) => setPositionRemarks(e.target.value)}
                  placeholder={t('positions.remarksPlaceholder')}
                  rows={3}
                />
              </div>
            </div>
          )}

          <div className="flex gap-2 pt-4">
            <Button onClick={handleAddPosition} className="flex-1 bg-primary hover:bg-primary/90" disabled={isSubmitting}>
              {isSubmitting ? t('positions.adding') : t('actions.addPosition')}
            </Button>
            <Button variant="outline" onClick={() => {
              onOpenChange(false)
              resetForm()
            }}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
