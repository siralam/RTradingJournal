import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  XIcon,
  TrendingUpIcon,
  CoinsIcon,
  ShapesIcon,
  LockIcon,
  SearchIcon,
  InfoIcon,
  ChevronDownIcon,
  LineChartIcon,
} from 'lucide-react';
import { AssetType, Tag, StockSymbolSearchMatch } from '../../types';
import { Decimal, ZERO } from '../../utils/decimal';
import {
  estimatedQuantityForTarget,
  isValidTargetNavPercent,
} from '../../utils/positionTargetNav';
import { keepVisible } from '../../utils/masking';
import {
  formatNumberClean,
  formatPriceCompact,
} from '../../utils/calculations';
import {
  useCreatePosition,
  useAddTransaction,
  useUserTimezone,
  usePortfolioMetrics,
  useFxRates,
  useStockQuote,
  useCryptoQuote,
} from '../../hooks';
import { useDialog } from '../DialogProvider';
import { cn } from '../ds-primitives/utils';
import { Button } from '../ds-primitives/button';
import { Input } from '../ds-primitives/input';
import { DecimalInput } from '../ds-primitives/decimal-input';
import {
  CurrencySelect,
  CURRENCY_CODES,
} from '../ds-primitives/currency-select';
import { BenchmarkSelect } from '../ds-primitives/benchmark-select';
import {
  Dialog,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '../ds-primitives/dialog';
import { DateTimePicker } from '../ds-primitives/date-time-picker';
import { DialogTimePicker } from '../ds-primitives/dialog-time-picker';
import { SlideTabSelector } from '../ds-primitives/slide-tab-selector';
import { Textarea } from '../ds-primitives/textarea';
import { TagSelector } from '../TagSelector';
import { CryptoCoinSearch } from '../ds-primitives/crypto-coin-search';
import { searchStockSymbols } from '../../utils/marketData';
import { CoinListEntry } from '../../utils/marketData';
import { useIsMobile } from '../ds-primitives/use-mobile';
import {
  combineDateAndTime,
  filterSupportedExchanges,
} from './addPosition.utils';
import {
  defaultEntryTime,
  formatTime,
  localDateForDisplay,
} from '../../utils/datetime';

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
  const tz = useUserTimezone() ?? 'UTC';
  const createPositionMutation = useCreatePosition();
  const addTransactionMutation = useAddTransaction();
  const isSubmitting =
    createPositionMutation.isPending || addTransactionMutation.isPending;
  const isMobile = useIsMobile();

  const [assetType, setAssetType] = useState<AssetType | ''>(() => {
    const saved = localStorage.getItem('lastAssetType');
    return saved === 'STOCK' || saved === 'CRYPTO' || saved === 'CUSTOM'
      ? saved
      : '';
  });
  const [ticker, setTicker] = useState('');
  const [cryptoAssetId, setCryptoAssetId] = useState('');
  const [selectedCoinDisplay, setSelectedCoinDisplay] = useState('');
  // CUSTOM only — the free-text display name (no asset master to resolve from).
  const [customName, setCustomName] = useState('');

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

  // Seeded on open by the [isOpen, tz] effect below; unset until then.
  const [entryDate, setEntryDate] = useState<Date | null>(null);
  const [transactionTime, setTransactionTime] = useState('');
  // True while a picker displays text that isn't the committed value — the
  // form must not submit then, or it would save the stale last-good date/time
  // behind the (rejected) text the user sees.
  const [entryDateInvalid, setEntryDateInvalid] = useState(false);
  const [transactionTimeInvalid, setTransactionTimeInvalid] = useState(false);
  const [transactionType, setTransactionType] = useState<'BUY' | 'SELL'>('BUY');
  const [quantity, setQuantity] = useState<Decimal | null>(null);
  const [price, setPrice] = useState<Decimal | null>(null);
  const [transactionCost, setTransactionCost] = useState<Decimal | null>(ZERO);
  const [stopLossPrice, setStopLossPrice] = useState<Decimal | null>(null);
  const [benchmark, setBenchmark] = useState<string | null>(null);
  const [targetNavPercent, setTargetNavPercent] = useState<Decimal | null>(
    null,
  );
  const [positionCurrency, setPositionCurrency] = useState(() =>
    localStorage.getItem('lastAssetType') === 'CRYPTO' ? 'USD' : currency,
  );
  const [newPositionTags, setNewPositionTags] = useState<string[]>([]);
  const [positionRemarks, setPositionRemarks] = useState('');
  const [transactionRemarks, setTransactionRemarks] = useState('');

  const resetForm = () => {
    const saved = localStorage.getItem('lastAssetType');
    const savedType =
      saved === 'STOCK' || saved === 'CRYPTO' || saved === 'CUSTOM'
        ? saved
        : '';
    setAssetType(savedType);
    setTicker('');
    setCryptoAssetId('');
    setSelectedCoinDisplay('');
    setCustomName('');
    setSearchStatus('idle');
    setMatches([]);
    setSelectedMatch(null);
    setShowAllExchanges(false);
    lastSearchedSymbol.current = '';
    searchGeneration.current++;
    const defaultDate = defaultEntryTime(tz);
    setEntryDate(localDateForDisplay(defaultDate, tz));
    setTransactionTime(formatTime(defaultDate, tz));
    setTransactionType('BUY');
    setQuantity(null);
    setPrice(null);
    setTransactionCost(ZERO);
    setStopLossPrice(null);
    setBenchmark(null);
    setTargetNavPercent(null);
    setPositionCurrency(savedType === 'CRYPTO' ? 'USD' : currency);
    setNewPositionTags([]);
    setPositionRemarks('');
    setTransactionRemarks('');
  };

  // Re-seed the date + time to "now" each time the dialog opens. Unlike the
  // other state (reset on close via resetForm), the time must be recomputed at
  // OPEN so a position logged right as it happens defaults to the current time,
  // not a value left over from the previous open. Mirrors the open-seed effect
  // in the cashflow / FX / transaction dialogs.
  useEffect(() => {
    if (!isOpen) return;
    const defaultDate = defaultEntryTime(tz);
    setEntryDate(localDateForDisplay(defaultDate, tz));
    setTransactionTime(formatTime(defaultDate, tz));
  }, [isOpen, tz]);

  // ── Live price + target-quantity estimate ─────────────────────────────────
  // Once a symbol+exchange (incl. the auto-selected default) is chosen we fetch
  // the live price, show it as a read-only reference under the entry price, and
  // turn the Target NAV % into a live "Estimated quantity" hint. NAV, FX and the
  // live price are all server-truth; if any is missing the field falls back to
  // the static hint — never a fabricated estimate (convention 14).
  const baseCcy = currency.toUpperCase();
  const posCcy = positionCurrency.toUpperCase();
  const metricsQuery = usePortfolioMetrics(isOpen);
  const fxQuery = useFxRates(baseCcy, isOpen && posCcy !== baseCcy);
  const stockQuote = useStockQuote(
    assetType === 'STOCK' ? (selectedMatch?.canonicalSymbol ?? null) : null,
    isOpen,
  );
  const cryptoQuote = useCryptoQuote(
    assetType === 'CRYPTO' ? ticker || null : null,
    assetType === 'CRYPTO' ? cryptoAssetId || null : null,
    isOpen,
  );

  // A quote is "active" once there's enough selection to fetch one — and the
  // predicate must MATCH each hook's own `enabled` gate so "active" never claims
  // a fetch that isn't actually running (stock: a chosen exchange; crypto: both
  // the ticker and the internal asset id, which are always set together).
  const quoteActive =
    assetType === 'STOCK'
      ? selectedMatch !== null
      : assetType === 'CRYPTO'
        ? ticker !== '' && cryptoAssetId !== ''
        : false;
  const quoteLoading =
    quoteActive &&
    (assetType === 'STOCK' ? stockQuote.isLoading : cryptoQuote.isLoading);
  const livePriceRaw =
    assetType === 'STOCK'
      ? stockQuote.data?.price
      : assetType === 'CRYPTO'
        ? cryptoQuote.data?.price
        : undefined;
  const livePrice: Decimal | null = (() => {
    // CUSTOM has no live quote — the user's own entry price IS the current
    // observation, so the target-quantity estimate uses it directly.
    if (assetType === 'CUSTOM') return price?.gt(0) ? price : null;
    if (livePriceRaw === undefined || livePriceRaw === null) return null;
    try {
      const d = new Decimal(livePriceRaw);
      return d.gt(0) ? d : null;
    } catch {
      return null;
    }
  })();

  const targetEntered =
    targetNavPercent !== null &&
    isValidTargetNavPercent(targetNavPercent) &&
    targetNavPercent.gt(0);
  // `livePrice` is quoted in the position currency (stock exchange lock / crypto
  // USD), so it matches the base→position FX target value — see the helper doc.
  const estimatedQuantity = estimatedQuantityForTarget({
    targetNavPercent,
    navBase: metricsQuery.data?.nav ?? null,
    livePrice,
    positionCurrency: posCcy,
    baseCurrency: baseCcy,
    fxRates: fxQuery.data?.rates ?? null,
  });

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
    const upper = trimmed.toUpperCase();
    if (upper !== ticker) setTicker(upper);
    if (upper === lastSearchedSymbol.current) return;
    void runSymbolSearch(upper);
  };

  const handleAssetTypeChange = (newAssetType: AssetType) => {
    setAssetType(newAssetType);
    localStorage.setItem('lastAssetType', newAssetType);
    setTicker('');
    setCryptoAssetId('');
    setSelectedCoinDisplay('');
    setCustomName('');
    setMatches([]);
    setSelectedMatch(null);
    setSearchStatus('idle');
    setShowAllExchanges(false);
    lastSearchedSymbol.current = '';
    searchGeneration.current++;
    // Crypto prices come from CoinGecko in USD; stock and custom default back
    // to the user's base currency (custom stays freely editable).
    setPositionCurrency(newAssetType === 'CRYPTO' ? 'USD' : currency);
  };

  const handleCoinSelect = (coin: CoinListEntry) => {
    setTicker(coin.symbol.toUpperCase());
    setCryptoAssetId(coin.id);
    setSelectedCoinDisplay(`${coin.symbol.toUpperCase()} (${coin.name})`);
  };

  const buildEntryTimestamp = (): Date | null =>
    entryDate ? combineDateAndTime(entryDate, transactionTime, tz) : null;

  const handleAddPosition = async () => {
    if (!assetType) {
      dialog.error(
        t('positions.selectAssetTypeFirst'),
        t('positions.validationError'),
      );
      return;
    }
    if ((assetType === 'STOCK' || assetType === 'CUSTOM') && !ticker.trim()) {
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
    if (!isValidTargetNavPercent(targetNavPercent)) {
      dialog.error(
        t('positions.targetNavInvalid'),
        t('positions.validationError'),
      );
      return;
    }
    // The pickers hold rejected text the user still sees — submitting now
    // would silently use the stale last-good date/time instead.
    if (entryDateInvalid) {
      dialog.error(
        t('validation.invalidDateFormat'),
        t('positions.validationError'),
      );
      return;
    }
    if (transactionTimeInvalid) {
      dialog.error(
        t('validation.invalidTimeFormat'),
        t('positions.validationError'),
      );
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

      // A CUSTOM ticker is free text — preserve the user's exact casing;
      // STOCK/CRYPTO tickers stay uppercased symbols.
      const submittedTicker =
        assetType === 'CUSTOM' ? ticker.trim() : ticker.toUpperCase();
      const positionData: Parameters<
        typeof createPositionMutation.mutateAsync
      >[0] = {
        ticker: submittedTicker,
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

      if (assetType === 'CUSTOM' && customName.trim()) {
        positionData.customName = customName.trim();
      }

      if (stopLossPrice && stopLossPrice.gt(0)) {
        positionData.initialStopLoss = stopLossPrice;
      }

      if (benchmark) {
        positionData.benchmark = benchmark;
      }

      if (targetNavPercent !== null) {
        positionData.targetNavPercent = targetNavPercent;
      }

      const newPosition =
        await createPositionMutation.mutateAsync(positionData);

      await addTransactionMutation.mutateAsync({
        type: transactionType,
        ticker: submittedTicker,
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

  const hasAssetType = assetType !== '';
  const stockReady = assetType === 'STOCK' && selectedMatch !== null;
  const revealRest =
    assetType === 'CRYPTO' || assetType === 'CUSTOM' || stockReady;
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
    value: AssetType,
    icon: React.ReactNode,
    label: string,
  ) => (
    <button
      type="button"
      onClick={() => handleAssetTypeChange(value)}
      aria-selected={assetType === value}
      className={cn(
        'flex h-10 min-w-0 items-center justify-center gap-2 rounded-md border px-2 t-label-lg transition-colors',
        assetType === value
          ? 'border-border bg-surface text-fg shadow-sm'
          : 'border-transparent bg-surface-sunken text-fg-muted hover:bg-surface-sunken/60 hover:text-fg',
      )}
    >
      <span className={assetType === value ? 'text-primary' : ''}>{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );

  const fieldLabel = (text: string, required?: boolean, hint?: string) => (
    <div className="mb-1.5 flex items-center gap-1 t-label-sm">
      <span>{text}</span>
      {required && <span className="fg-destructive">*</span>}
      {hint && <span className="ml-auto t-caption fg-muted">{hint}</span>}
    </div>
  );

  const positionColumn = (
    <section className="min-w-0 p-5 md:min-h-0 md:overflow-y-auto">
      <div className="mb-4 flex items-center gap-2.5">
        <div className="flex size-[22px] shrink-0 items-center justify-center rounded-md bg-fg text-[11px] font-bold text-fg-inverted">
          1
        </div>
        <div>
          <div className="t-title-5 leading-none">
            {t('positions.positionDetails')}
          </div>
          <div className="mt-0.5 t-caption fg-muted">
            {t('positions.positionColSub')}
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <div>
          {fieldLabel(t('positions.assetType'), true)}
          <div className="grid grid-cols-3 gap-1.5">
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
            {assetPill(
              'CUSTOM',
              <ShapesIcon className="size-3.5" />,
              t('positions.custom'),
            )}
          </div>
        </div>

        {!hasAssetType && (
          <div className="flex items-start gap-2.5 rounded-lg border border-dashed border-border bg-surface-sunken/40 px-3.5 py-3 t-body-sm fg-muted">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
            <div>{t('positions.chooseAssetTypeHint')}</div>
          </div>
        )}

        {assetType === 'STOCK' && (
          <div>
            {fieldLabel(t('positions.symbol'), true)}
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 fg-muted" />
              <Input
                id="ticker"
                placeholder={t('positions.symbolPlaceholder')}
                value={ticker}
                onChange={(e) => handleTickerChange(e.target.value)}
                onBlur={handleTickerBlur}
                className="h-9 ds-input--leading"
              />
            </div>
            <p className="mt-1.5 t-caption fg-muted">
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

        {assetType === 'CUSTOM' && (
          <>
            <div>
              {fieldLabel(t('positions.symbol'), true)}
              <Input
                id="customTicker"
                placeholder={t('positions.customTickerPlaceholder')}
                value={ticker}
                onChange={(e) => handleTickerChange(e.target.value)}
                maxLength={50}
                className="h-9"
              />
              <p className="mt-1.5 t-caption fg-muted">
                {t('positions.customTickerHint')}
              </p>
            </div>
            <div>
              {fieldLabel(t('positions.name'))}
              <Input
                id="customName"
                placeholder={t('positions.customNamePlaceholder')}
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                maxLength={200}
                className="h-9"
              />
              <p className="mt-1.5 t-caption fg-muted">
                {t('positions.customNameHint')}
              </p>
            </div>
          </>
        )}

        {assetType === 'STOCK' && (
          <div>
            {fieldLabel(t('positions.exchange'), true)}

            {searchStatus === 'idle' && (
              <p className="t-body-sm fg-muted">
                {t('positions.exchangeAwaitingSymbol')}
              </p>
            )}

            {searchStatus === 'searching' && (
              <div className="flex items-center gap-2 t-body-sm fg-muted">
                <span className="size-3 animate-spin rounded-full border-2 border-fg-muted/30 border-t-primary" />
                {t('positions.searchingSymbol')}
              </div>
            )}

            {searchStatus === 'no-matches' && (
              <p className="t-body-sm fg-destructive">
                {t('positions.noMatchesFound')}
              </p>
            )}

            {searchStatus === 'unsupported-currency' && (
              <p className="t-body-sm fg-destructive">
                {t('positions.unsupportedCurrencyOnly')}
              </p>
            )}

            {searchStatus === 'error' && (
              <div className="flex items-center justify-between gap-2">
                <p className="t-body-sm fg-destructive">
                  {t('positions.searchError')}
                </p>
                <Button
                  type="button"
                  variant="quiet"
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
                        'flex items-center gap-2.5 rounded-lg border bg-surface px-3 py-2.5 text-left transition-colors',
                        isSel
                          ? 'border-primary bg-primary/5 ring-2 ring-primary/10'
                          : 'border-border hover:border-fg/20 hover:bg-surface-sunken/40',
                      )}
                    >
                      <span
                        className={cn(
                          'relative size-4 shrink-0 rounded-full border-[1.5px]',
                          isSel
                            ? 'border-primary after:absolute after:inset-[3px] after:rounded-full after:bg-primary'
                            : 'border-fg-muted/40',
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block t-label-lg">
                          {m.exchange.name}
                        </span>
                        <span className="mt-0.5 block truncate t-caption fg-muted">
                          {m.description}
                        </span>
                      </span>
                      {m.exchange.currency && (
                        <span className="rounded bg-surface-sunken px-1.5 py-0.5 t-label-xs fg-muted tracking-wide">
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
                    className="mt-0.5 flex items-center justify-center gap-1 rounded-md py-1.5 t-label-xs fg-primary transition-colors hover:bg-primary/5"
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
                <p className="t-body-lg font-medium fg">{derivedName}</p>
              </div>
            )}

            <div>
              {fieldLabel(t('common.currency'), true)}
              <CurrencySelect
                id="positionCurrency"
                value={positionCurrency}
                onValueChange={setPositionCurrency}
                readOnly={
                  assetType === 'CRYPTO' ||
                  (assetType === 'STOCK' && !!selectedMatch)
                }
              />
              <p className="mt-1.5 t-caption fg-muted">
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
                onInvalidChange={setEntryDateInvalid}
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
              <p className="mt-1.5 t-caption fg-muted">
                {t('positions.stopLossHint', { percentage: rPercentage })}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                {fieldLabel(t('positions.benchmark'))}
                <BenchmarkSelect
                  id="benchmark"
                  value={benchmark}
                  onValueChange={setBenchmark}
                  triggerClassName="h-9 w-full"
                />
                <p className="mt-1.5 t-caption fg-muted">
                  {t('positions.benchmarkHint')}
                </p>
              </div>

              <div>
                {fieldLabel(t('positions.targetNav'))}
                <DecimalInput
                  id="targetNavPercent"
                  placeholder=""
                  value={targetNavPercent}
                  onChange={(v) => setTargetNavPercent(v)}
                  suffix="%"
                  className="h-9 tabular-nums"
                />
                <p className="mt-1.5 t-caption fg-muted">
                  {targetEntered
                    ? quoteLoading
                      ? t('positions.estimating')
                      : estimatedQuantity !== null
                        ? t('positions.estimatedQuantity', {
                            // Form-surface sizing hint derived from the user's
                            // own live input — visible like the inputs are.
                            qty: keepVisible(
                              formatNumberClean(estimatedQuantity),
                            ),
                          })
                        : t('positions.targetNavHint')
                    : t('positions.targetNavHint')}
                </p>
              </div>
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
    <section className="relative min-w-0 p-5 md:min-h-0 md:overflow-y-auto">
      <div
        className={cn(
          'transition-opacity',
          !revealRest &&
            'pointer-events-none select-none opacity-30 saturate-50',
        )}
      >
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex size-[22px] shrink-0 items-center justify-center rounded-md bg-fg text-[11px] font-bold text-fg-inverted">
            2
          </div>
          <div>
            <div className="t-title-5 leading-none">
              {t('positions.firstTransaction')}
            </div>
            <div className="mt-0.5 t-caption fg-muted">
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
                  activeColor: 'fg-price-up',
                },
                {
                  value: 'SELL',
                  label: t('transactions.sell'),
                  activeColor: 'fg-price-down',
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
              {/* Live price reference (read-only) — does NOT prefill the entry
                  price, which stays the user's actual fill. Unavailable →
                  shown honestly, never a fabricated 0. */}
              {quoteActive && (
                <p className="mt-1.5 t-caption fg-muted">
                  {quoteLoading
                    ? t('positions.fetchingLivePrice')
                    : livePrice !== null
                      ? t('positions.livePriceRef', {
                          price: keepVisible(formatPriceCompact(livePrice)),
                          currency: ccyCode,
                        })
                      : t('positions.livePriceUnavailable')}
                </p>
              )}
              {/* CUSTOM has no live quote: this fill price doubles as the
                  position's current price until the user updates it manually. */}
              {assetType === 'CUSTOM' && (
                <p className="mt-1.5 t-caption fg-muted">
                  {t('positions.customPriceHint')}
                </p>
              )}
            </div>
          </div>

          <div>
            {fieldLabel(t('common.time'), true)}
            <DialogTimePicker
              value={transactionTime}
              onChange={setTransactionTime}
              onInvalidChange={setTransactionTimeInvalid}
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
            <p className="mt-1.5 t-caption fg-muted">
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
        <div className="absolute inset-0 z-[2] flex flex-col items-center justify-center gap-2 bg-surface-sunken/60 p-6 text-center backdrop-blur-[1px]">
          <div className="flex size-9 items-center justify-center rounded-full border border-border bg-surface fg-muted shadow-sm">
            <LockIcon className="size-4" />
          </div>
          <div className="t-label-lg">{t('positions.txLockedTitle')}</div>
          <div className="max-w-[220px] t-caption fg-muted">{lockSub}</div>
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
            <DialogTitle className="t-title-2">
              {t('positions.addNewTitle')}
            </DialogTitle>
            <DialogDescription className="mt-0.5 t-body-sm">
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

      <div className="flex items-center justify-between gap-4 border-t border-border bg-surface-sunken/30 px-6 py-3.5">
        <div className="hidden items-center gap-1.5 t-caption fg-muted sm:flex">
          <InfoIcon className="size-3" />
          {t('positions.footerHint')}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              onOpenChange(false);
              resetForm();
            }}
          >
            {t('common.cancel')}
          </Button>
          <Button onClick={handleAddPosition} disabled={isSubmitting}>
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
            className="bg-surface fixed top-[5vh] left-3 right-3 z-[var(--z-modal)] flex flex-col rounded-lg border shadow-lg max-h-[90vh] overflow-hidden data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
          >
            {body}
            <DialogPrimitive.Close
              className="ds-dialog-close"
              aria-label={t('common.close')}
            >
              <XIcon />
            </DialogPrimitive.Close>
          </DialogPrimitive.Content>
        </DialogPortal>
      ) : (
        <DialogPortal>
          <DialogOverlay />
          <DialogPrimitive.Content
            data-slot="dialog-content"
            className="bg-surface fixed top-[50%] left-[50%] z-[var(--z-modal)] w-[min(60rem,95vw)] max-h-[90vh] translate-x-[-50%] translate-y-[-50%] overflow-hidden rounded-lg border shadow-lg duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95"
          >
            {body}
            <DialogPrimitive.Close
              className="ds-dialog-close"
              aria-label={t('common.close')}
            >
              <XIcon />
            </DialogPrimitive.Close>
          </DialogPrimitive.Content>
        </DialogPortal>
      )}
    </Dialog>
  );
}
