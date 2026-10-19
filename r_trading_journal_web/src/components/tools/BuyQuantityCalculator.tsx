import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalculatorIcon } from 'lucide-react';
import type { AssetType } from '../../types';
import { Decimal, HUNDRED, formatCurrency } from '../../utils/decimal';
import { formatPriceCompact } from '../../utils/calculations';
import { keepVisible } from '../../utils/masking';
import { coinLabel, type CoinListEntry } from '../../utils/marketData';
import { ApiError } from '../../utils/api';
import {
  useCryptoQuote,
  useFxRates,
  usePortfolioMetrics,
  useStockQuote,
} from '../../hooks';
import { useMasking } from '../../masking-context';
import { Card, Segmented } from '../ds';
import { Button } from '../ds-primitives/button';
import { CryptoCoinSearch } from '../ds-primitives/crypto-coin-search';
import { CurrencySelect } from '../ds-primitives/currency-select';
import { DecimalInput } from '../ds-primitives/decimal-input';
import {
  AssetTypePicker,
  FieldLabel,
  StockExchangeField,
  StockSymbolField,
} from '../positions/PositionFormParts';
import { useStockSymbolSearch } from '../positions/useStockSymbolSearch';
import { calculateBuyQuantity, formatBuyQuantity } from './buyQuantity';

/** Crypto is always quoted in USD. */
const CRYPTO_PRICE_CURRENCY = 'USD';
/**
 * A price fetched longer ago than this is not shown. The hooks refresh it
 * every minute, so this is only reached when refreshing stopped: the tab was
 * in the background, or the computer slept.
 */
const PRICE_MAX_AGE_MS = 5 * 60 * 1000;

/** How the money to spend is given: typed, or as a share of the NAV. */
type SizeBy = 'AMOUNT' | 'NAV_PERCENT';

/** Whether a query answer from `fetchedAtMs` is recent enough to show. */
function isRecent(fetchedAtMs: number): boolean {
  return Date.now() - fetchedAtMs <= PRICE_MAX_AGE_MS;
}

/** A provider price as a number above zero, or `null` (never a made-up 0). */
function parsePrice(raw: string | null | undefined): Decimal | null {
  if (raw === null || raw === undefined) return null;
  try {
    const price = new Decimal(raw);
    return price.gt(0) ? price : null;
  } catch {
    return null;
  }
}

/**
 * "How many units can I buy?" — an amount of money, a currency and a price
 * give the quantity. Nothing is saved.
 *
 * The money is typed, or given as a percent of the portfolio's NAV (then it
 * is in the base currency, like the NAV).
 *
 * The price comes from the picked stock or coin (its live price), and the
 * user may type over it, for example to plan a limit order. A custom asset
 * has no market, so its price is always typed, in a currency the user picks.
 *
 * A typed amount is not hidden by the privacy toggle: the numbers come from
 * what the user has just typed and from public prices. A percent of the NAV
 * is different — every number worked out from it would give the NAV away, so
 * those are hidden like any other portfolio amount.
 *
 * `baseCurrency` is `null` while the user's settings are loading.
 */
export function BuyQuantityCalculator({
  baseCurrency,
}: {
  baseCurrency: string | null;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const amountId = useId();
  const currencyId = useId();
  const priceId = useId();
  const priceCurrencyId = useId();

  const [sizeBy, setSizeBy] = useState<SizeBy>('AMOUNT');
  const sizedByNav = sizeBy === 'NAV_PERCENT';
  // The two ways keep their own number, so switching back and forth loses
  // nothing.
  const [typedAmount, setTypedAmount] = useState<Decimal | null>(null);
  const [navPercent, setNavPercent] = useState<Decimal | null>(null);
  // `null` = "use my base currency". Kept apart from a real pick, so the
  // base currency fills in whenever the settings arrive, and never replaces
  // a currency the user chose.
  const [pickedCurrency, setPickedCurrency] = useState<string | null>(null);
  // The NAV is in the base currency, so a share of it is too.
  const moneyCurrency = sizedByNav
    ? baseCurrency
    : (pickedCurrency ?? baseCurrency);

  // The NAV is asked for only once the user sizes by it.
  const navQuery = usePortfolioMetrics(sizedByNav);
  // Same rule as the price below: a NAV left over from before a failed
  // refresh is not used.
  const nav =
    sizedByNav && !navQuery.isError ? (navQuery.data?.nav ?? null) : null;
  const navAmount =
    nav !== null && navPercent !== null
      ? nav.times(navPercent).div(HUNDRED)
      : null;
  const amount = sizedByNav ? navAmount : typedAmount;

  const { mask: maskAmount } = useMasking();
  // Numbers worked out from the NAV are portfolio amounts; numbers worked
  // out from a typed amount are not.
  const mask = sizedByNav ? maskAmount : keepVisible;

  const [assetType, setAssetType] = useState<AssetType>('STOCK');
  const [ticker, setTicker] = useState('');
  // The price the user typed, or `null` while the live price is followed.
  // A typed price belongs to one asset, so each new pick drops it.
  // `{ value: null }` is a field the user has emptied: that is "no price
  // yet", not "go back to the live price".
  const [typedPrice, setTypedPrice] = useState<{
    value: Decimal | null;
  } | null>(null);
  const symbolSearch = useStockSymbolSearch({
    ticker,
    setTicker,
    onPick: () => setTypedPrice(null),
  });
  const [coin, setCoin] = useState<CoinListEntry | null>(null);
  // The currency of a custom asset's price. `null` = "same as the amount",
  // until the user picks one.
  const [customPriceCurrency, setCustomPriceCurrency] = useState<string | null>(
    null,
  );

  const handleAssetTypeChange = (next: AssetType) => {
    setAssetType(next);
    setTicker('');
    setCoin(null);
    setTypedPrice(null);
    symbolSearch.reset();
  };
  const handleCoinSelect = (next: CoinListEntry) => {
    setCoin(next);
    setTypedPrice(null);
  };

  const stock = assetType === 'STOCK' ? symbolSearch.selected : null;
  const pickedCoin = assetType === 'CRYPTO' ? coin : null;
  // The quantity is worked out from the price and the rate, so both are
  // kept fresh while the page stays open.
  const stockQuote = useStockQuote(stock?.canonicalSymbol ?? null, true, {
    keepFresh: true,
  });
  const cryptoQuote = useCryptoQuote(
    pickedCoin?.symbol ?? null,
    pickedCoin?.id ?? null,
    true,
    { keepFresh: true },
  );
  const quote = assetType === 'STOCK' ? stockQuote : cryptoQuote;

  const isCustom = assetType === 'CUSTOM';
  // A custom asset needs no pick: there is nothing to look up.
  const assetPicked = isCustom || stock !== null || pickedCoin !== null;
  const unitSymbol = stock?.displaySymbol ?? pickedCoin?.symbol.toUpperCase();
  // A stock is priced in its exchange's currency (an exchange with no known
  // currency gives none, so no quantity — never a guess), a coin in USD, and
  // a custom asset in the currency the user picks for it.
  const priceCurrency = isCustom
    ? (customPriceCurrency ?? moneyCurrency)
    : stock
      ? stock.exchange.currency.toUpperCase() || null
      : pickedCoin
        ? CRYPTO_PRICE_CURRENCY
        : null;
  // The last price stays in `data` when a refresh fails, and while the tab
  // is in the background. Neither is a live price any more, so it is not
  // used: no price is better than an old one shown as live.
  const hasMarket = stock !== null || pickedCoin !== null;
  const livePriceUsable =
    hasMarket && !quote.isError && isRecent(quote.dataUpdatedAt);
  const livePrice = livePriceUsable ? parsePrice(quote.data?.price) : null;
  // The server knows no such symbol: asking again cannot help.
  const priceNotFound =
    quote.error instanceof ApiError && quote.error.status === 404;
  const livePriceLoading =
    hasMarket &&
    (quote.isLoading ||
      // A price too old to show, with its refresh on the way.
      (livePrice === null && quote.isFetching && !quote.isError));

  // A custom asset's price is always the typed one.
  const followsLivePrice = !isCustom && typedPrice === null;
  const typedValue = typedPrice?.value ?? null;
  const price = followsLivePrice
    ? livePrice
    : typedValue?.gt(0)
      ? typedValue
      : null;

  const needsFx =
    moneyCurrency !== null &&
    priceCurrency !== null &&
    moneyCurrency !== priceCurrency;
  const fxQuery = useFxRates(priceCurrency ?? '', needsFx, {
    keepFresh: true,
  });
  // Same rule as the price: rates left over from before a failed refresh
  // are not used.
  const fxRates = fxQuery.isError ? null : (fxQuery.data?.rates ?? null);

  const result =
    moneyCurrency !== null && priceCurrency !== null
      ? calculateBuyQuantity({
          amount,
          moneyCurrency,
          priceCurrency,
          price,
          fxRates,
          // A coin can be bought in parts; most other things are sold whole.
          wholeUnits: assetType !== 'CRYPTO',
        })
      : null;

  const hasAmount = amount !== null && amount.gt(0);

  /** Why there is no amount to spend yet. */
  const amountPending = (): NonNullable<typeof pending> => {
    if (!sizedByNav) return { text: t('tools.buyQuantity.enterAmountHint') };
    if (navPercent === null || !navPercent.gt(0)) {
      return { text: t('tools.buyQuantity.enterPercentHint') };
    }
    if (nav !== null) {
      // A NAV of zero or less has no share to spend.
      return { text: t('tools.buyQuantity.navNotPositive'), failed: true };
    }
    if (navQuery.isError) {
      return {
        text: t('tools.buyQuantity.navUnavailable'),
        failed: true,
        onRetry: () => void navQuery.refetch(),
        retrying: navQuery.isFetching,
      };
    }
    return { text: t('tools.buyQuantity.fetchingNav') };
  };

  /** Why there is no quantity yet. `null` once there is one. */
  const pending: {
    text: string;
    /** Something went wrong (not just "still waiting for input"). */
    failed?: boolean;
    onRetry?: () => void;
    retrying?: boolean;
  } | null = result
    ? null
    : !assetPicked
      ? { text: t('tools.buyQuantity.pickAssetHint') }
      : price === null
        ? followsLivePrice && livePriceLoading
          ? { text: t('tools.buyQuantity.fetchingPrice') }
          : // No price to work with. When the live price failed, the price
            // field says so and offers the retry; a typed price also works.
            { text: t('tools.buyQuantity.enterPriceHint') }
        : !hasAmount
          ? amountPending()
          : moneyCurrency === null
            ? sizedByNav
              ? // The base currency comes with the settings; there is no
                // picker in this mode.
                { text: t('tools.buyQuantity.loadingSettings') }
              : { text: t('tools.buyQuantity.pickCurrencyHint') }
            : priceCurrency === null
              ? // A listing whose exchange gives no currency.
                { text: t('tools.buyQuantity.noPriceCurrency'), failed: true }
              : fxQuery.isLoading
                ? { text: t('tools.buyQuantity.fetchingFx') }
                : {
                    text: t('tools.buyQuantity.fxUnavailable'),
                    failed: true,
                    onRetry: () => void fxQuery.refetch(),
                    retrying: fxQuery.isFetching,
                  };

  /** The line under the price field: where the shown price comes from. */
  const priceHint = isCustom
    ? { text: t('tools.buyQuantity.priceHintCustom') }
    : !hasMarket
      ? { text: t('tools.buyQuantity.priceHintPickFirst') }
      : !followsLivePrice
        ? { text: t('tools.buyQuantity.priceHintTyped'), canUseLive: true }
        : livePrice !== null
          ? { text: t('tools.buyQuantity.priceHintLive') }
          : livePriceLoading
            ? { text: t('tools.buyQuantity.fetchingPrice') }
            : priceNotFound
              ? { text: t('tools.buyQuantity.priceNotFound'), failed: true }
              : {
                  text: t('tools.buyQuantity.priceUnavailable'),
                  failed: true,
                  canRetry: true,
                };

  return (
    <Card className="p-5 md:p-6" role="region" aria-labelledby={titleId}>
      <div className="mb-5 flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <CalculatorIcon className="size-[18px]" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h2 id={titleId} className="t-title-5">
            {t('tools.buyQuantity.title')}
          </h2>
          <p className="mt-0.5 t-body-sm fg-muted">
            {t('tools.buyQuantity.description')}
          </p>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2 md:gap-8">
        <div className="min-w-0 space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <InputLabel
                htmlFor={amountId}
                text={
                  sizedByNav
                    ? t('tools.buyQuantity.navPercent')
                    : t('tools.buyQuantity.amount')
                }
                className="mb-0"
              />
              <Segmented
                micro
                aria-label={t('tools.buyQuantity.sizeBy')}
                value={sizeBy}
                onChange={setSizeBy}
                options={[
                  { value: 'AMOUNT', label: t('tools.buyQuantity.amount') },
                  {
                    value: 'NAV_PERCENT',
                    label: t('tools.buyQuantity.navPercent'),
                  },
                ]}
              />
            </div>
            {sizedByNav ? (
              <>
                <DecimalInput
                  id={amountId}
                  value={navPercent}
                  onChange={(next) => setNavPercent(next)}
                  suffix="%"
                  placeholder="0"
                  className="h-9 tabular-nums"
                />
                {nav !== null && moneyCurrency !== null && (
                  <p className="mt-1.5 t-caption fg-muted">
                    {hasAmount && amount
                      ? t('tools.buyQuantity.navAmountLine', {
                          amount: mask(formatCurrency(amount, moneyCurrency)),
                          nav: mask(formatCurrency(nav, moneyCurrency)),
                        })
                      : t('tools.buyQuantity.navLine', {
                          nav: mask(formatCurrency(nav, moneyCurrency)),
                        })}
                  </p>
                )}
              </>
            ) : (
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,9.5rem)] gap-3">
                <DecimalInput
                  id={amountId}
                  value={typedAmount}
                  onChange={(next) => setTypedAmount(next)}
                  placeholder="0"
                  className="h-9 tabular-nums"
                />
                <CurrencySelect
                  id={currencyId}
                  aria-label={t('common.currency')}
                  value={moneyCurrency ?? ''}
                  onValueChange={setPickedCurrency}
                  triggerClassName="h-9 w-full"
                />
              </div>
            )}
          </div>

          <AssetTypePicker value={assetType} onChange={handleAssetTypeChange} />

          {assetType === 'STOCK' && (
            <>
              <StockSymbolField
                ticker={ticker}
                onTickerChange={symbolSearch.handleTickerChange}
                onBlur={symbolSearch.handleTickerBlur}
                onEnter={symbolSearch.handleTickerBlur}
              />
              <StockExchangeField
                status={symbolSearch.status}
                matches={symbolSearch.matches}
                selected={symbolSearch.selected}
                onPick={symbolSearch.pick}
                showAll={symbolSearch.showAll}
                onShowAllChange={symbolSearch.setShowAll}
                onRetry={symbolSearch.retry}
              />
            </>
          )}

          {assetType === 'CRYPTO' && (
            <div>
              <FieldLabel text={t('positions.symbol')} required />
              <CryptoCoinSearch
                onSelect={handleCoinSelect}
                value={coin ? coinLabel(coin) : ''}
              />
              <p className="mt-1.5 t-caption fg-muted">
                {t('positions.cryptoCurrencyNote')}
              </p>
            </div>
          )}

          <div>
            <InputLabel htmlFor={priceId} text={t('tools.buyQuantity.price')} />
            <div
              className={
                isCustom
                  ? 'grid grid-cols-[minmax(0,1fr)_minmax(0,9.5rem)] gap-3'
                  : undefined
              }
            >
              <DecimalInput
                id={priceId}
                value={
                  // No asset picked (for example the symbol was just edited):
                  // a price typed for the old one is not shown.
                  !isCustom && !hasMarket
                    ? null
                    : followsLivePrice
                      ? livePrice
                      : typedValue
                }
                onChange={(next) => {
                  setTypedPrice({ value: next });
                  // A typed custom price is in the currency shown now. It
                  // must not change meaning when the amount's currency (or
                  // the sizing mode) changes later.
                  if (isCustom && customPriceCurrency === null) {
                    setCustomPriceCurrency(priceCurrency);
                  }
                }}
                // No market picked yet: the price's currency is not known.
                disabled={!isCustom && !hasMarket}
                // A custom asset has its currency in the picker beside it.
                suffix={isCustom ? undefined : (priceCurrency ?? undefined)}
                placeholder="0"
                className="h-9 tabular-nums"
              />
              {isCustom && (
                <CurrencySelect
                  id={priceCurrencyId}
                  aria-label={t('tools.buyQuantity.priceCurrency')}
                  value={priceCurrency ?? ''}
                  onValueChange={setCustomPriceCurrency}
                  triggerClassName="h-9 w-full"
                />
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
              <p
                className={
                  priceHint.failed
                    ? 't-caption fg-destructive'
                    : 't-caption fg-muted'
                }
              >
                {priceHint.text}
              </p>
              {priceHint.canUseLive && (
                <Button
                  type="button"
                  variant="quiet"
                  size="sm"
                  onClick={() => setTypedPrice(null)}
                >
                  {t('tools.buyQuantity.useLivePrice')}
                </Button>
              )}
              {priceHint.canRetry && (
                <Button
                  type="button"
                  variant="quiet"
                  size="sm"
                  onClick={() => void quote.refetch()}
                  disabled={quote.isFetching}
                >
                  {t('common.retry')}
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="flex min-w-0 flex-col rounded-xl border border-border bg-surface-sunken/50 p-5">
          <div className="t-label-sm fg-muted">
            {t('tools.buyQuantity.resultLabel')}
          </div>

          {result ? (
            <>
              {/* Read out as one phrase ("3.785 AAPL") when it changes; the
                  rows under it are there to be read on demand. */}
              <div
                className="mt-1 flex flex-wrap items-baseline gap-x-2"
                role="status"
                aria-atomic="true"
              >
                <span className="break-all text-[28px] font-bold leading-tight tracking-tight tabular-nums text-fg">
                  {mask(formatBuyQuantity(result.exactQuantity))}
                </span>
                <span className="t-label-lg fg-muted">{unitSymbol}</span>
              </div>

              {result.whole && priceCurrency && moneyCurrency && (
                <dl className="mt-4 space-y-1.5 border-t border-border pt-4">
                  <ResultRow
                    label={t('tools.buyQuantity.wholeUnits')}
                    value={mask(formatBuyQuantity(result.whole.quantity))}
                    strong
                  />
                  <ResultRow
                    label={t('tools.buyQuantity.cost')}
                    value={mask(
                      formatCurrency(result.whole.cost, priceCurrency),
                    )}
                  />
                  {result.whole.costInMoneyCurrency && (
                    <ResultRow
                      label={t('tools.buyQuantity.costIn', {
                        currency: moneyCurrency,
                      })}
                      value={mask(
                        formatCurrency(
                          result.whole.costInMoneyCurrency,
                          moneyCurrency,
                        ),
                      )}
                    />
                  )}
                  <ResultRow
                    label={t('tools.buyQuantity.leftover')}
                    value={mask(
                      formatCurrency(result.whole.leftover, moneyCurrency, {
                        // Never say more is left than there is.
                        rounding: Decimal.ROUND_DOWN,
                      }),
                    )}
                  />
                </dl>
              )}
            </>
          ) : (
            <div className="mt-1" role="status" aria-atomic="true">
              <div
                className="text-[28px] font-bold leading-tight text-fg-muted"
                aria-hidden="true"
              >
                --
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <p
                  className={
                    pending?.failed
                      ? 't-body-sm fg-destructive'
                      : 't-body-sm fg-muted'
                  }
                >
                  {pending?.text}
                </p>
                {pending?.onRetry && (
                  <Button
                    type="button"
                    variant="quiet"
                    size="sm"
                    onClick={pending.onRetry}
                    disabled={pending.retrying}
                  >
                    {t('common.retry')}
                  </Button>
                )}
              </div>
            </div>
          )}

          {price !== null && priceCurrency !== null && (
            <dl className="mt-4 space-y-1.5 border-t border-border pt-4">
              <ResultRow
                label={
                  followsLivePrice
                    ? t('tools.buyQuantity.livePrice')
                    : t('tools.buyQuantity.yourPrice')
                }
                value={keepVisible(formatPriceCompact(price))}
                unit={priceCurrency}
              />
              {/* A typed price next to the market's, to compare the two. */}
              {!followsLivePrice && livePrice !== null && (
                <ResultRow
                  label={t('tools.buyQuantity.livePrice')}
                  value={keepVisible(formatPriceCompact(livePrice))}
                  unit={priceCurrency}
                />
              )}
              {result?.fxRate && moneyCurrency && (
                <ResultRow
                  label={t('tools.buyQuantity.fxRate')}
                  value={t('tools.buyQuantity.fxRateValue', {
                    from: priceCurrency,
                    rate: keepVisible(formatPriceCompact(result.fxRate)),
                    to: moneyCurrency,
                  })}
                />
              )}
            </dl>
          )}

          <p className="mt-auto pt-4 t-caption fg-muted">
            {followsLivePrice
              ? t('tools.buyQuantity.note')
              : needsFx
                ? t('tools.buyQuantity.noteTypedPrice')
                : t('tools.buyQuantity.noteFeesOnly')}
          </p>
        </div>
      </div>
    </Card>
  );
}

/**
 * `FieldLabel`'s look, as a real <label> tied to its input (so a screen
 * reader names the field, and a click on the text focuses it).
 */
function InputLabel({
  htmlFor,
  text,
  className = 'mb-1.5',
}: {
  htmlFor: string;
  text: string;
  className?: string;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className={`${className} flex items-center gap-1 t-label-sm`}
    >
      <span>{text}</span>
      <span className="fg-destructive" aria-hidden="true">
        *
      </span>
    </label>
  );
}

/** One "label … value" line of the result panel. */
function ResultRow({
  label,
  value,
  unit,
  strong,
}: {
  label: string;
  value: string;
  unit?: string;
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="t-body-sm fg-muted">{label}</dt>
      <dd
        className={`min-w-0 break-all text-right tabular-nums ${
          strong ? 't-label-lg text-fg' : 't-body-sm text-fg'
        }`}
      >
        {value}
        {unit && <span className="ml-1 t-caption fg-muted">{unit}</span>}
      </dd>
    </div>
  );
}
