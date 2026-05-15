import { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { XIcon } from 'lucide-react';
import { Tag, StockSymbolSearchMatch } from '../../types';
import { Decimal, ZERO } from '../../utils/decimal';
import { useCreatePosition, useAddTransaction } from '../../hooks';
import { useDialog } from '../DialogProvider';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { DecimalInput } from '../ui/decimal-input';
import { Label } from '../ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { CurrencySelect, CURRENCY_CODES } from '../ui/currency-select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '../ui/dialog';
import { DateTimePicker } from '../ui/date-time-picker';
import { Textarea } from '../ui/textarea';
import { TagSelector } from '../TagSelector';
import { CryptoCoinSearch } from '../ui/crypto-coin-search';
import { searchStockSymbols } from '../../utils/marketData';
import { CoinListEntry } from '../../utils/marketData';
import { useIsMobile } from '../ui/use-mobile';

interface AddPositionDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  tags: Tag[];
  currency: string;
  rPercentage: Decimal;
}

type SearchStatus = 'idle' | 'searching' | 'matched' | 'no-matches' | 'error';

export function AddPositionDialog({
  isOpen,
  onOpenChange,
  tags,
  currency,
  rPercentage,
}: AddPositionDialogProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const createPositionMutation = useCreatePosition();
  const addTransactionMutation = useAddTransaction();
  const isSubmitting =
    createPositionMutation.isPending || addTransactionMutation.isPending;
  const isMobile = useIsMobile();

  const [assetType, setAssetType] = useState<'STOCK' | 'CRYPTO' | ''>(() => {
    const saved = localStorage.getItem('lastAssetType');
    return saved === 'STOCK' || saved === 'CRYPTO' ? saved : '';
  });
  const [ticker, setTicker] = useState('');
  const [cryptoAssetId, setCryptoAssetId] = useState('');
  const [selectedCoinDisplay, setSelectedCoinDisplay] = useState('');

  // Stock symbol search state
  const [searchStatus, setSearchStatus] = useState<SearchStatus>('idle');
  const [matches, setMatches] = useState<StockSymbolSearchMatch[]>([]);
  const [selectedMatch, setSelectedMatch] =
    useState<StockSymbolSearchMatch | null>(null);
  const lastSearchedSymbol = useRef('');
  // Monotonically increasing id — responses older than the latest request are discarded
  // so rapid blur-focus-blur sequences don't overwrite newer selections with stale results.
  const searchGeneration = useRef(0);

  const [entryDateTime, setEntryDateTime] = useState<Date | null>(new Date());
  const [quantity, setQuantity] = useState<Decimal | null>(null);
  const [price, setPrice] = useState<Decimal | null>(null);
  const [transactionCost, setTransactionCost] = useState<Decimal | null>(ZERO);
  const [stopLossPrice, setStopLossPrice] = useState<Decimal | null>(null);
  const [positionCurrency, setPositionCurrency] = useState(() =>
    localStorage.getItem('lastAssetType') === 'CRYPTO' ? 'USD' : currency,
  );
  const [newPositionTags, setNewPositionTags] = useState<string[]>([]);
  const [positionRemarks, setPositionRemarks] = useState('');

  const resetForm = () => {
    const saved = localStorage.getItem('lastAssetType');
    const savedType = saved === 'STOCK' || saved === 'CRYPTO' ? saved : '';
    setAssetType(savedType);
    setTicker('');
    setCryptoAssetId('');
    setSelectedCoinDisplay('');
    setSearchStatus('idle');
    setMatches([]);
    setSelectedMatch(null);
    lastSearchedSymbol.current = '';
    searchGeneration.current++;
    setEntryDateTime(new Date());
    setQuantity(null);
    setPrice(null);
    setTransactionCost(ZERO);
    setStopLossPrice(null);
    setPositionCurrency(savedType === 'CRYPTO' ? 'USD' : currency);
    setNewPositionTags([]);
    setPositionRemarks('');
  };

  const runSymbolSearch = async (symbol: string) => {
    const generation = ++searchGeneration.current;
    setSearchStatus('searching');
    setMatches([]);
    setSelectedMatch(null);
    try {
      const response = await searchStockSymbols(symbol);
      if (generation !== searchGeneration.current) return;
      lastSearchedSymbol.current = symbol.toUpperCase();
      if (response.matches.length === 0) {
        setSearchStatus('no-matches');
        return;
      }
      setMatches(response.matches);
      setSearchStatus('matched');
      applyMatch(response.matches[0]);
    } catch {
      if (generation !== searchGeneration.current) return;
      setSearchStatus('error');
    }
  };

  const applyMatch = (match: StockSymbolSearchMatch) => {
    setSelectedMatch(match);
    if (match.exchange.currency) {
      setPositionCurrency(match.exchange.currency.toUpperCase());
    }
  };

  const handleTickerChange = (next: string) => {
    setTicker(next);
    // Any keystroke after a search invalidates the prior selection and cancels any in-flight search.
    if (
      lastSearchedSymbol.current &&
      next.toUpperCase() !== lastSearchedSymbol.current
    ) {
      searchGeneration.current++;
      setSelectedMatch(null);
      setMatches([]);
      setSearchStatus('idle');
      lastSearchedSymbol.current = '';
    }
  };

  const handleTickerBlur = () => {
    const trimmed = ticker.trim();
    if (assetType !== 'STOCK' || !trimmed) return;
    if (trimmed.toUpperCase() === lastSearchedSymbol.current) return;
    void runSymbolSearch(trimmed);
  };

  const handleAssetTypeChange = (newAssetType: 'STOCK' | 'CRYPTO') => {
    setAssetType(newAssetType);
    localStorage.setItem('lastAssetType', newAssetType);
    setTicker('');
    setCryptoAssetId('');
    setSelectedCoinDisplay('');
    setMatches([]);
    setSelectedMatch(null);
    setSearchStatus('idle');
    lastSearchedSymbol.current = '';
    searchGeneration.current++;
    // Crypto prices come from CoinGecko in USD; stock defaults back to user's base currency
    setPositionCurrency(newAssetType === 'CRYPTO' ? 'USD' : currency);
  };

  const handleCoinSelect = (coin: CoinListEntry) => {
    setTicker(coin.symbol.toUpperCase());
    setCryptoAssetId(coin.id);
    setSelectedCoinDisplay(`${coin.symbol.toUpperCase()} (${coin.name})`);
  };

  const handleAddPosition = async () => {
    if (!assetType) {
      dialog.error(
        t('positions.selectAssetTypeFirst'),
        t('positions.validationError'),
      );
      return;
    }
    if (assetType === 'STOCK' && !ticker.trim()) {
      dialog.error(t('positions.enterTicker'), t('positions.validationError'));
      return;
    }
    if (assetType === 'CRYPTO' && !cryptoAssetId) {
      dialog.error(
        t('positions.selectCoinFromList'),
        t('positions.validationError'),
      );
      return;
    }
    if (assetType === 'STOCK' && !selectedMatch) {
      dialog.error(
        t('positions.selectExchangeRequired'),
        t('positions.validationError'),
      );
      return;
    }
    // For STOCKs, currency is locked to the matched exchange's currency.
    // If that currency isn't in our supported list, the position cannot be
    // created (backend would reject with @IsIn(SUPPORTED_CURRENCIES)).
    if (
      assetType === 'STOCK' &&
      selectedMatch &&
      !(CURRENCY_CODES as readonly string[]).includes(
        positionCurrency.toUpperCase(),
      )
    ) {
      dialog.error(
        t('positions.unsupportedExchangeCurrency', {
          currency: positionCurrency,
        }),
        t('positions.validationError'),
      );
      return;
    }
    if (!quantity || quantity.lte(0)) {
      dialog.error(
        t('positions.enterQuantity'),
        t('positions.validationError'),
      );
      return;
    }
    if (!price || price.lte(0)) {
      dialog.error(t('positions.enterPrice'), t('positions.validationError'));
      return;
    }
    if (!entryDateTime) {
      dialog.error(
        t('positions.selectEntryDateTime'),
        t('positions.validationError'),
      );
      return;
    }

    try {
      const pricePerUnit = price;
      const fees = transactionCost ?? ZERO;
      const totalAmount = quantity.times(pricePerUnit).plus(fees);

      const positionData: Parameters<
        typeof createPositionMutation.mutateAsync
      >[0] = {
        ticker: ticker.toUpperCase(),
        assetType,
        currency: positionCurrency.toUpperCase() || currency,
        entryDate: entryDateTime.toISOString(),
        tags: newPositionTags,
        remarks: positionRemarks || '',
      };

      if (assetType === 'STOCK' && selectedMatch) {
        positionData.exchangeId = selectedMatch.exchange.id;
        positionData.canonicalSymbol = selectedMatch.canonicalSymbol;
      }

      if (assetType === 'CRYPTO' && cryptoAssetId) {
        positionData.cryptoAssetId = cryptoAssetId;
      }

      if (stopLossPrice && stopLossPrice.gt(0)) {
        positionData.initialStopLoss = stopLossPrice;
      }

      const newPosition =
        await createPositionMutation.mutateAsync(positionData);

      await addTransactionMutation.mutateAsync({
        type: 'BUY',
        ticker: ticker.toUpperCase(),
        assetType,
        date: entryDateTime.toISOString(),
        quantity,
        price: pricePerUnit,
        fees,
        amount: totalAmount,
        remarks: undefined,
        positionId: newPosition.id,
        tags: newPositionTags,
      });

      onOpenChange(false);
      resetForm();
    } catch (error) {
      console.error('Error adding position:', error);
      dialog.error(t('positions.addFailed'));
    }
  };

  const hasAssetType = assetType === 'STOCK' || assetType === 'CRYPTO';
  const stockReady = assetType === 'STOCK' && selectedMatch !== null;

  const body = (
    <>
      <DialogHeader>
        <DialogTitle>{t('positions.addNewTitle')}</DialogTitle>
        <DialogDescription>
          {t('positions.addNewDescription')}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-6">
        <div className="space-y-4">
          <h3 className="font-medium text-gray-900">
            {t('positions.positionDetails')}
          </h3>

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
            <p className="text-sm text-muted-foreground">
              {t('positions.selectAssetTypeFirst')}
            </p>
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
                onChange={(e) => handleTickerChange(e.target.value)}
                onBlur={handleTickerBlur}
                className="uppercase"
              />
              <p className="text-xs text-gray-500">
                {t('positions.symbolSearchHint')}
              </p>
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

          {assetType === 'STOCK' && (
            <div className="space-y-2">
              <Label>
                {t('positions.exchange')}{' '}
                <span className="text-red-600">*</span>
              </Label>

              {searchStatus === 'idle' && (
                <p className="text-sm text-muted-foreground">
                  {t('positions.exchangeAwaitingSymbol')}
                </p>
              )}

              {searchStatus === 'searching' && (
                <p className="text-sm text-gray-500">
                  {t('positions.searchingSymbol')}
                </p>
              )}

              {searchStatus === 'no-matches' && (
                <p className="text-sm text-red-600">
                  {t('positions.noMatchesFound')}
                </p>
              )}

              {searchStatus === 'error' && (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm text-red-600">
                    {t('positions.searchError')}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const trimmed = ticker.trim();
                      if (trimmed) void runSymbolSearch(trimmed);
                    }}
                  >
                    {t('common.retry')}
                  </Button>
                </div>
              )}

              {searchStatus === 'matched' &&
                matches.length === 1 &&
                selectedMatch && (
                  <div className="text-sm">
                    <p className="text-gray-900">
                      {selectedMatch.exchange.name}
                    </p>
                    <p className="text-xs text-gray-500">
                      {selectedMatch.description}
                    </p>
                  </div>
                )}

              {searchStatus === 'matched' && matches.length > 1 && (
                <Select
                  value={selectedMatch?.canonicalSymbol ?? ''}
                  onValueChange={(value) => {
                    const next = matches.find(
                      (m) => m.canonicalSymbol === value,
                    );
                    if (next) applyMatch(next);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue
                      placeholder={t('positions.selectExchangePlaceholder')}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {matches.map((m) => (
                      <SelectItem
                        key={m.canonicalSymbol}
                        value={m.canonicalSymbol}
                      >
                        {m.exchange.name} — {m.description}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}

          {(assetType === 'CRYPTO' || stockReady) && (
            <>
              <div className="space-y-2">
                <Label htmlFor="positionCurrency">
                  {t('common.currency')} <span className="text-red-600">*</span>
                </Label>
                <CurrencySelect
                  id="positionCurrency"
                  value={positionCurrency}
                  onValueChange={setPositionCurrency}
                  disabled={
                    assetType === 'CRYPTO' ||
                    (assetType === 'STOCK' && !!selectedMatch)
                  }
                />
                <p className="text-xs text-gray-500">
                  {assetType === 'CRYPTO'
                    ? t('positions.cryptoCurrencyNote')
                    : assetType === 'STOCK' && selectedMatch
                      ? t('positions.currencyLockedFromExchange')
                      : t('positions.currencyNote')}
                </p>
              </div>

              <div className="space-y-2">
                <Label>
                  {t('positions.entryDateTime')}{' '}
                  <span className="text-red-600">*</span>
                </Label>
                <DateTimePicker
                  value={entryDateTime}
                  onChange={(newValue) => setEntryDateTime(newValue)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="stopLossPrice">
                  {t('positions.stopLossPrice')}
                </Label>
                <DecimalInput
                  id="stopLossPrice"
                  placeholder=""
                  value={stopLossPrice}
                  onChange={(v) => setStopLossPrice(v)}
                />
                <p className="text-xs text-gray-500">
                  {t('positions.stopLossHint', { percentage: rPercentage })}
                </p>
              </div>

              <TagSelector
                options={tags}
                value={newPositionTags}
                onChange={setNewPositionTags}
              />
            </>
          )}
        </div>

        {(assetType === 'CRYPTO' || stockReady) && (
          <div className="space-y-4 pt-4 border-t">
            <h3 className="font-medium text-gray-900">
              {t('positions.firstTransaction')}
            </h3>

            <div className="space-y-2">
              <Label htmlFor="quantity">
                {t('common.quantity')} <span className="text-red-600">*</span>
              </Label>
              <DecimalInput
                id="quantity"
                placeholder=""
                value={quantity}
                onChange={(v) => setQuantity(v)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="price">
                {t('transactions.price')}{' '}
                <span className="text-red-600">*</span>
              </Label>
              <DecimalInput
                id="price"
                placeholder=""
                value={price}
                onChange={(v) => setPrice(v)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="transactionCost">
                {t('common.transactionCost')}
              </Label>
              <DecimalInput
                id="transactionCost"
                placeholder=""
                value={transactionCost}
                onChange={(v) => setTransactionCost(v)}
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
          <Button
            onClick={handleAddPosition}
            className="flex-1 bg-primary hover:bg-primary/90"
            disabled={isSubmitting}
          >
            {isSubmitting ? t('positions.adding') : t('actions.addPosition')}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
              resetForm();
            }}
          >
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    </>
  );

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      {isMobile ? (
        <DialogPortal>
          <DialogOverlay />
          <DialogPrimitive.Content
            data-slot="dialog-content"
            className="bg-background fixed top-[5vh] left-4 right-4 z-50 flex flex-col gap-4 rounded-lg border p-6 shadow-lg max-h-[90vh] overflow-x-hidden overflow-y-auto data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
          >
            {body}
            <DialogPrimitive.Close className="ring-offset-background focus:ring-ring absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4">
              <XIcon />
              <span className="sr-only">Close</span>
            </DialogPrimitive.Close>
          </DialogPrimitive.Content>
        </DialogPortal>
      ) : (
        <DialogContent className="max-h-[90vh] overflow-y-auto w-fit sm:max-w-none min-w-[32rem]">
          {body}
        </DialogContent>
      )}
    </Dialog>
  );
}
