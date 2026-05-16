import { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { format } from 'date-fns';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  XIcon,
  TrendingUpIcon,
  CoinsIcon,
  LockIcon,
  SearchIcon,
  InfoIcon,
  ChevronDownIcon,
  LineChartIcon,
} from 'lucide-react';
import { Tag, StockSymbolSearchMatch } from '../../types';
import { Decimal, ZERO } from '../../utils/decimal';
import { useCreatePosition, useAddTransaction } from '../../hooks';
import { useDialog } from '../DialogProvider';
import { cn } from '../ui/utils';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { DecimalInput } from '../ui/decimal-input';
import { CurrencySelect, CURRENCY_CODES } from '../ui/currency-select';
import {
  Dialog,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '../ui/dialog';
import { DateTimePicker } from '../ui/date-time-picker';
import { DialogTimePicker } from '../ui/dialog-time-picker';
import { SlideTabSelector } from '../ui/slide-tab-selector';
import { Textarea } from '../ui/textarea';
import { TagSelector } from '../TagSelector';
import { CryptoCoinSearch } from '../ui/crypto-coin-search';
import { searchStockSymbols } from '../../utils/marketData';
import { CoinListEntry } from '../../utils/marketData';
import { useIsMobile } from '../ui/use-mobile';
import {
  combineDateAndTime,
  filterSupportedExchanges,
} from './addPosition.utils';

interface AddPositionDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  tags: Tag[];
  currency: string;
  rPercentage: Decimal;
}

type SearchStatus =
  | 'idle'
  | 'searching'
  | 'matched'
  | 'no-matches'
  | 'unsupported-currency'
  | 'error';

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
  const [showAllExchanges, setShowAllExchanges] = useState(false);
  const lastSearchedSymbol = useRef('');
  // Monotonically increasing id — responses older than the latest request are discarded
  // so rapid blur-focus-blur sequences don't overwrite newer selections with stale results.
  const searchGeneration = useRef(0);

  const [entryDate, setEntryDate] = useState<Date | null>(new Date());
  const [transactionTime, setTransactionTime] = useState(() =>
    format(new Date(), 'HH:mm'),
  );
  const [transactionType, setTransactionType] = useState<'BUY' | 'SELL'>('BUY');
  const [quantity, setQuantity] = useState<Decimal | null>(null);
  const [price, setPrice] = useState<Decimal | null>(null);
  const [transactionCost, setTransactionCost] = useState<Decimal | null>(ZERO);
  const [stopLossPrice, setStopLossPrice] = useState<Decimal | null>(null);
  const [positionCurrency, setPositionCurrency] = useState(() =>
    localStorage.getItem('lastAssetType') === 'CRYPTO' ? 'USD' : currency,
  );
  const [newPositionTags, setNewPositionTags] = useState<string[]>([]);
  const [positionRemarks, setPositionRemarks] = useState('');
  const [transactionRemarks, setTransactionRemarks] = useState('');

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
    setShowAllExchanges(false);
    lastSearchedSymbol.current = '';
    searchGeneration.current++;
    setEntryDate(new Date());
    setTransactionTime(format(new Date(), 'HH:mm'));
    setTransactionType('BUY');
    setQuantity(null);
    setPrice(null);
    setTransactionCost(ZERO);
    setStopLossPrice(null);
    setPositionCurrency(savedType === 'CRYPTO' ? 'USD' : currency);
    setNewPositionTags([]);
    setPositionRemarks('');
    setTransactionRemarks('');
  };

  const runSymbolSearch = async (symbol: string) => {
    const generation = ++searchGeneration.current;
    setSearchStatus('searching');
    setMatches([]);
    setSelectedMatch(null);
    setShowAllExchanges(false);
    try {
      const response = await searchStockSymbols(symbol);
      if (generation !== searchGeneration.current) return;
      lastSearchedSymbol.current = symbol.toUpperCase();
      if (response.matches.length === 0) {
        setSearchStatus('no-matches');
        return;
      }
      const supported = filterSupportedExchanges(response.matches);
      if (supported.length === 0) {
        // Symbol exists, but every listing is priced in a currency we
        // don't support — distinct from "ticker not found".
        setSearchStatus('unsupported-currency');
        return;
      }
      setMatches(supported);
      setSearchStatus('matched');
      applyMatch(supported[0]);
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
      setShowAllExchanges(false);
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
    setShowAllExchanges(false);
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

  const buildEntryTimestamp = (): Date | null =>
    entryDate ? combineDateAndTime(entryDate, transactionTime) : null;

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
    const entryTimestamp = buildEntryTimestamp();
    if (!entryTimestamp) {
      dialog.error(
        t('positions.selectEntryDateTime'),
        t('positions.validationError'),
      );
      return;
    }

    try {
      const pricePerUnit = price;
      const fees = transactionCost ?? ZERO;
      const entryIso = entryTimestamp.toISOString();

      const positionData: Parameters<
        typeof createPositionMutation.mutateAsync
      >[0] = {
        ticker: ticker.toUpperCase(),
        assetType,
        currency: positionCurrency.toUpperCase() || currency,
        entryDate: entryIso,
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
        type: transactionType,
        ticker: ticker.toUpperCase(),
        assetType,
        date: entryIso,
        quantity,
        price: pricePerUnit,
        fees,
        // Backend derives the amount for BUY/SELL from quantity × price;
        // mirror TransactionFormDialog and don't send a client value.
        amount: ZERO,
        remarks: transactionRemarks || undefined,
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
  const revealRest = assetType === 'CRYPTO' || stockReady;
  const ccyCode = positionCurrency.toUpperCase();
  const visibleMatches = showAllExchanges
    ? matches
    : matches.filter(
        (m) =>
          m.canonicalSymbol ===
          (selectedMatch?.canonicalSymbol ?? matches[0]?.canonicalSymbol),
      );

  const derivedName =
    assetType === 'CRYPTO'
      ? selectedCoinDisplay
      : (selectedMatch?.description ?? '');

  const lockSub =
    assetType === 'STOCK'
      ? t('positions.txLockedSubStock')
      : t('positions.txLockedSubDefault');

  const assetPill = (
    value: 'STOCK' | 'CRYPTO',
    icon: React.ReactNode,
    label: string,
  ) => (
    <button
      type="button"
      onClick={() => handleAssetTypeChange(value)}
      aria-selected={assetType === value}
      className={cn(
        'flex h-10 items-center justify-center gap-2 rounded-md border text-sm font-semibold transition-colors',
        assetType === value
          ? 'border-border bg-background text-foreground shadow-sm'
          : 'border-transparent bg-muted text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      <span className={assetType === value ? 'text-primary' : ''}>{icon}</span>
      {label}
    </button>
  );

  const fieldLabel = (text: string, required?: boolean, hint?: string) => (
    <div className="mb-1.5 flex items-center gap-1 text-xs font-semibold">
      <span>{text}</span>
      {required && <span className="text-red-600">*</span>}
      {hint && (
        <span className="ml-auto text-[11px] font-normal text-muted-foreground">
          {hint}
        </span>
      )}
    </div>
  );

  const positionColumn = (
    <section className="min-w-0 p-5 md:min-h-0 md:overflow-y-auto">
      <div className="mb-4 flex items-center gap-2.5">
        <div className="flex size-[22px] shrink-0 items-center justify-center rounded-md bg-foreground text-[11px] font-bold text-background">
          1
        </div>
        <div>
          <div className="text-sm font-bold leading-none">
            {t('positions.positionDetails')}
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            {t('positions.positionColSub')}
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <div>
          {fieldLabel(t('positions.assetType'), true)}
          <div className="grid grid-cols-2 gap-1.5">
            {assetPill(
              'STOCK',
              <TrendingUpIcon className="size-3.5" />,
              t('positions.stock'),
            )}
            {assetPill(
              'CRYPTO',
              <CoinsIcon className="size-3.5" />,
              t('positions.crypto'),
            )}
          </div>
        </div>

        {!hasAssetType && (
          <div className="flex items-start gap-2.5 rounded-lg border border-dashed border-border bg-muted/40 px-3.5 py-3 text-xs leading-relaxed text-muted-foreground">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
            <div>{t('positions.chooseAssetTypeHint')}</div>
          </div>
        )}

        {assetType === 'STOCK' && (
          <div>
            {fieldLabel(t('positions.symbol'), true)}
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="ticker"
                placeholder={t('positions.symbolPlaceholder')}
                value={ticker}
                onChange={(e) => handleTickerChange(e.target.value)}
                onBlur={handleTickerBlur}
                className="h-9 pl-9 uppercase"
              />
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              {t('positions.symbolSearchHint')}
            </p>
          </div>
        )}

        {assetType === 'CRYPTO' && (
          <div>
            {fieldLabel(t('positions.symbol'), true)}
            <CryptoCoinSearch
              onSelect={handleCoinSelect}
              value={selectedCoinDisplay}
            />
          </div>
        )}

        {assetType === 'STOCK' && (
          <div>
            {fieldLabel(t('positions.exchange'), true)}

            {searchStatus === 'idle' && (
              <p className="text-xs text-muted-foreground">
                {t('positions.exchangeAwaitingSymbol')}
              </p>
            )}

            {searchStatus === 'searching' && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="size-3 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-primary" />
                {t('positions.searchingSymbol')}
              </div>
            )}

            {searchStatus === 'no-matches' && (
              <p className="text-xs text-red-600">
                {t('positions.noMatchesFound')}
              </p>
            )}

            {searchStatus === 'unsupported-currency' && (
              <p className="text-xs text-red-600">
                {t('positions.unsupportedCurrencyOnly')}
              </p>
            )}

            {searchStatus === 'error' && (
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-red-600">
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

            {searchStatus === 'matched' && matches.length > 0 && (
              <div className="flex flex-col gap-1.5">
                {visibleMatches.map((m) => {
                  const isSel =
                    selectedMatch?.canonicalSymbol === m.canonicalSymbol;
                  return (
                    <button
                      key={m.canonicalSymbol}
                      type="button"
                      onClick={() => applyMatch(m)}
                      aria-selected={isSel}
                      className={cn(
                        'flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors',
                        isSel
                          ? 'border-primary bg-primary/5 ring-2 ring-primary/10'
                          : 'border-border bg-background hover:border-foreground/20 hover:bg-accent/40',
                      )}
                    >
                      <span
                        className={cn(
                          'relative size-4 shrink-0 rounded-full border-[1.5px]',
                          isSel
                            ? 'border-primary after:absolute after:inset-[3px] after:rounded-full after:bg-primary'
                            : 'border-muted-foreground/40',
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">
                          {m.exchange.name}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                          {m.description}
                        </span>
                      </span>
                      {m.exchange.currency && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-muted-foreground">
                          {m.exchange.currency.toUpperCase()}
                        </span>
                      )}
                    </button>
                  );
                })}
                {matches.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setShowAllExchanges((v) => !v)}
                    className="mt-0.5 flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/5"
                  >
                    <ChevronDownIcon
                      className={cn(
                        'size-3 transition-transform',
                        showAllExchanges && 'rotate-180',
                      )}
                    />
                    {showAllExchanges
                      ? t('positions.showFewerExchanges')
                      : t('positions.showMoreExchanges', {
                          count: matches.length - 1,
                        })}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {revealRest && (
          <>
            {derivedName && (
              <div>
                {fieldLabel(t('positions.name'))}
                <p className="text-sm font-medium text-foreground">
                  {derivedName}
                </p>
              </div>
            )}

            <div>
              {fieldLabel(t('common.currency'), true)}
              <CurrencySelect
                id="positionCurrency"
                value={positionCurrency}
                onValueChange={setPositionCurrency}
                disabled={
                  assetType === 'CRYPTO' ||
                  (assetType === 'STOCK' && !!selectedMatch)
                }
              />
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                {assetType === 'CRYPTO'
                  ? t('positions.cryptoCurrencyNote')
                  : assetType === 'STOCK' && selectedMatch
                    ? t('positions.currencyLockedFromExchange')
                    : t('positions.currencyNote')}
              </p>
            </div>

            <div>
              {fieldLabel(t('positions.entryDate'), true)}
              <DateTimePicker
                value={entryDate}
                onChange={(newValue) => setEntryDate(newValue)}
              />
            </div>

            <div>
              {fieldLabel(t('positions.stopLossPrice'))}
              <DecimalInput
                id="stopLossPrice"
                placeholder=""
                value={stopLossPrice}
                onChange={(v) => setStopLossPrice(v)}
                className="h-9"
              />
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                {t('positions.stopLossHint', { percentage: rPercentage })}
              </p>
            </div>

            <div>
              <TagSelector
                options={tags}
                value={newPositionTags}
                onChange={setNewPositionTags}
              />
            </div>

            <div>
              {fieldLabel(t('positions.remarks'))}
              <Textarea
                id="positionRemarks"
                value={positionRemarks}
                onChange={(e) => setPositionRemarks(e.target.value)}
                placeholder={t('positions.remarksPlaceholder')}
                rows={3}
              />
            </div>
          </>
        )}
      </div>
    </section>
  );

  const transactionColumn = (
    <section className="relative min-w-0 bg-muted/30 p-5 md:min-h-0 md:overflow-y-auto">
      <div
        className={cn(
          'transition-opacity',
          !revealRest &&
            'pointer-events-none select-none opacity-30 saturate-50',
        )}
      >
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex size-[22px] shrink-0 items-center justify-center rounded-md bg-foreground text-[11px] font-bold text-background">
            2
          </div>
          <div>
            <div className="text-sm font-bold leading-none">
              {t('positions.firstTransaction')}
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              {t('positions.txColSub')}
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div>
            {fieldLabel(t('positions.direction'), true)}
            <SlideTabSelector
              value={transactionType}
              onChange={setTransactionType}
              options={[
                {
                  value: 'BUY',
                  label: t('transactions.buy'),
                  activeColor: 'text-green-600',
                },
                {
                  value: 'SELL',
                  label: t('transactions.sell'),
                  activeColor: 'text-red-600',
                },
              ]}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              {fieldLabel(t('common.quantity'), true)}
              <DecimalInput
                id="quantity"
                placeholder="0"
                value={quantity}
                onChange={(v) => setQuantity(v)}
                className="h-9 tabular-nums"
              />
            </div>
            <div>
              {fieldLabel(t('transactions.price'), true, ccyCode)}
              <DecimalInput
                id="price"
                placeholder="0.00"
                value={price}
                onChange={(v) => setPrice(v)}
                className="h-9 tabular-nums"
              />
            </div>
          </div>

          <div>
            {fieldLabel(t('common.time'), true)}
            <DialogTimePicker
              value={transactionTime}
              onChange={setTransactionTime}
            />
          </div>

          <div>
            {fieldLabel(t('common.transactionCost'), false, ccyCode)}
            <DecimalInput
              id="transactionCost"
              placeholder="0.00"
              value={transactionCost}
              onChange={(v) => setTransactionCost(v)}
              className="h-9 tabular-nums"
            />
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              {t('positions.transactionCostHint')}
            </p>
          </div>

          <div>
            {fieldLabel(t('positions.remarks'))}
            <Textarea
              id="transactionRemarks"
              value={transactionRemarks}
              onChange={(e) => setTransactionRemarks(e.target.value)}
              placeholder={t('positions.transactionRemarksPlaceholder')}
              rows={3}
            />
          </div>
        </div>
      </div>

      {!revealRest && (
        <div className="absolute inset-0 z-[2] flex flex-col items-center justify-center gap-2 bg-muted/60 p-6 text-center backdrop-blur-[1px]">
          <div className="flex size-9 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm">
            <LockIcon className="size-4" />
          </div>
          <div className="text-sm font-semibold">
            {t('positions.txLockedTitle')}
          </div>
          <div className="max-w-[220px] text-[11px] leading-relaxed text-muted-foreground">
            {lockSub}
          </div>
        </div>
      )}
    </section>
  );

  const body = (
    <div className="flex max-h-[90vh] flex-col overflow-hidden">
      <div className="relative border-b border-border px-6 py-5">
        <div className="flex items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-primary/10 text-primary">
            <LineChartIcon className="size-[18px]" />
          </div>
          <div>
            <DialogTitle className="text-xl font-bold tracking-tight">
              {t('positions.addNewTitle')}
            </DialogTitle>
            <DialogDescription className="mt-0.5 text-xs">
              {t('positions.addNewDescription')}
            </DialogDescription>
          </div>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[1fr_1px_1fr] md:overflow-hidden">
        {positionColumn}
        <div aria-hidden className="hidden bg-border md:block" />
        {transactionColumn}
      </div>

      <div className="flex items-center justify-between gap-4 border-t border-border bg-muted/30 px-6 py-3.5">
        <div className="hidden items-center gap-1.5 text-[11px] text-muted-foreground sm:flex">
          <InfoIcon className="size-3" />
          {t('positions.footerHint')}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
              resetForm();
            }}
          >
            {t('common.cancel')}
          </Button>
          <Button
            onClick={handleAddPosition}
            className="bg-primary hover:bg-primary/90"
            disabled={isSubmitting}
          >
            {isSubmitting ? t('positions.adding') : t('actions.addPosition')}
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      {isMobile ? (
        <DialogPortal>
          <DialogOverlay />
          <DialogPrimitive.Content
            data-slot="dialog-content"
            className="bg-background fixed top-[5vh] left-3 right-3 z-50 flex flex-col rounded-lg border shadow-lg max-h-[90vh] overflow-hidden data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
          >
            {body}
            <DialogPrimitive.Close className="ring-offset-background focus:ring-ring absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4">
              <XIcon />
              <span className="sr-only">Close</span>
            </DialogPrimitive.Close>
          </DialogPrimitive.Content>
        </DialogPortal>
      ) : (
        <DialogPortal>
          <DialogOverlay />
          <DialogPrimitive.Content
            data-slot="dialog-content"
            className="bg-background fixed top-[50%] left-[50%] z-50 w-[min(60rem,95vw)] translate-x-[-50%] translate-y-[-50%] overflow-hidden rounded-lg border shadow-lg duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95"
          >
            {body}
            <DialogPrimitive.Close className="ring-offset-background focus:ring-ring absolute top-5 right-5 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4">
              <XIcon />
              <span className="sr-only">Close</span>
            </DialogPrimitive.Close>
          </DialogPrimitive.Content>
        </DialogPortal>
      )}
    </Dialog>
  );
}
