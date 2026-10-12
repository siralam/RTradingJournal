import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalculatorIcon } from 'lucide-react';
import type { AssetType } from '../../types';
import { Decimal, formatCurrency } from '../../utils/decimal';
import { formatPriceCompact } from '../../utils/calculations';
import { keepVisible } from '../../utils/masking';
import { coinLabel, type CoinListEntry } from '../../utils/marketData';
import { ApiError } from '../../utils/api';
import { useCryptoQuote, useFxRates, useStockQuote } from '../../hooks';
import { Card } from '../ds';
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

/** A live price needs a market: a custom asset has none. */
const PRICED_ASSET_TYPES: readonly AssetType[] = ['STOCK', 'CRYPTO'];
/** Crypto is always quoted in USD. */
const CRYPTO_PRICE_CURRENCY = 'USD';
/**
 * A price fetched longer ago than this is not shown. The hooks refresh it
 * every minute, so this is only reached when refreshing stopped: the tab was
 * in the background, or the computer slept.
 */
const PRICE_MAX_AGE_MS = 5 * 60 * 1000;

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
 * "How many units can I buy?" — an amount of money, a currency and a ticker
 * give the quantity at the live price. Nothing is saved.
 *
 * The numbers here are not hidden by the privacy toggle: they come from what
 * the user has just typed and from public prices, not from the portfolio.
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

  const [amount, setAmount] = useState<Decimal | null>(null);
  // `null` = "use my base currency". Kept apart from a real pick, so the
  // base currency fills in whenever the settings arrive, and never replaces
  // a currency the user chose.
  const [pickedCurrency, setPickedCurrency] = useState<string | null>(null);
  const moneyCurrency = pickedCurrency ?? baseCurrency;

  const [assetType, setAssetType] = useState<AssetType>('STOCK');
  const [ticker, setTicker] = useState('');
  const symbolSearch = useStockSymbolSearch({ ticker, setTicker });
  const [coin, setCoin] = useState<CoinListEntry | null>(null);

  const handleAssetTypeChange = (next: AssetType) => {
    setAssetType(next);
    setTicker('');
    setCoin(null);
    symbolSearch.reset();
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

  const assetPicked = stock !== null || pickedCoin !== null;
  const unitSymbol = stock?.displaySymbol ?? pickedCoin?.symbol.toUpperCase();
  // A stock is priced in its exchange's currency. An exchange with no known
  // currency gives no price currency, so no quantity (never a guess).
  const priceCurrency = stock
    ? stock.exchange.currency.toUpperCase() || null
    : pickedCoin
      ? CRYPTO_PRICE_CURRENCY
      : null;
  // The last price stays in `data` when a refresh fails, and while the tab
  // is in the background. Neither is a live price any more, so it is not
  // used: no price is better than an old one shown as live.
  const priceUsable =
    assetPicked && !quote.isError && isRecent(quote.dataUpdatedAt);
  const price = priceUsable ? parsePrice(quote.data?.price) : null;
  // The server knows no such symbol: asking again cannot help.
  const priceNotFound =
    quote.error instanceof ApiError && quote.error.status === 404;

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
          // Shares are mostly sold whole; a coin can be bought in parts.
          wholeUnits: assetType === 'STOCK',
        })
      : null;

  const hasAmount = amount !== null && amount.gt(0);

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
      : quote.isLoading ||
          // A price too old to show, with its refresh on the way.
          (price === null && quote.isFetching && !quote.isError)
        ? { text: t('tools.buyQuantity.fetchingPrice') }
        : priceNotFound
          ? { text: t('tools.buyQuantity.priceNotFound'), failed: true }
          : price === null || priceCurrency === null
            ? {
                text: t('tools.buyQuantity.priceUnavailable'),
                failed: true,
                onRetry: () => void quote.refetch(),
                retrying: quote.isFetching,
              }
            : !hasAmount
              ? { text: t('tools.buyQuantity.enterAmountHint') }
              : moneyCurrency === null
                ? { text: t('tools.buyQuantity.pickCurrencyHint') }
                : fxQuery.isLoading
                  ? { text: t('tools.buyQuantity.fetchingFx') }
                  : {
                      text: t('tools.buyQuantity.fxUnavailable'),
                      failed: true,
                      onRetry: () => void fxQuery.refetch(),
                      retrying: fxQuery.isFetching,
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
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,9.5rem)] gap-3">
            <div>
              <InputLabel
                htmlFor={amountId}
                text={t('tools.buyQuantity.amount')}
              />
              <DecimalInput
                id={amountId}
                value={amount}
                onChange={(next) => setAmount(next)}
                placeholder="0"
                className="h-9 tabular-nums"
              />
            </div>
            <div>
              <InputLabel htmlFor={currencyId} text={t('common.currency')} />
              <CurrencySelect
                id={currencyId}
                value={moneyCurrency ?? ''}
                onValueChange={setPickedCurrency}
                triggerClassName="h-9 w-full"
              />
            </div>
          </div>

          <AssetTypePicker
            value={assetType}
            onChange={handleAssetTypeChange}
            options={PRICED_ASSET_TYPES}
          />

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
                onSelect={setCoin}
                value={coin ? coinLabel(coin) : ''}
              />
              <p className="mt-1.5 t-caption fg-muted">
                {t('positions.cryptoCurrencyNote')}
              </p>
            </div>
          )}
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
                  {formatBuyQuantity(result.exactQuantity)}
                </span>
                <span className="t-label-lg fg-muted">{unitSymbol}</span>
              </div>

              {result.whole && priceCurrency && moneyCurrency && (
                <dl className="mt-4 space-y-1.5 border-t border-border pt-4">
                  <ResultRow
                    label={t('tools.buyQuantity.wholeUnits')}
                    value={formatBuyQuantity(result.whole.quantity)}
                    strong
                  />
                  <ResultRow
                    label={t('tools.buyQuantity.cost')}
                    value={keepVisible(
                      formatCurrency(result.whole.cost, priceCurrency),
                    )}
                  />
                  {result.whole.costInMoneyCurrency && (
                    <ResultRow
                      label={t('tools.buyQuantity.costIn', {
                        currency: moneyCurrency,
                      })}
                      value={keepVisible(
                        formatCurrency(
                          result.whole.costInMoneyCurrency,
                          moneyCurrency,
                        ),
                      )}
                    />
                  )}
                  <ResultRow
                    label={t('tools.buyQuantity.leftover')}
                    value={keepVisible(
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
                label={t('tools.buyQuantity.livePrice')}
                value={keepVisible(formatPriceCompact(price))}
                unit={priceCurrency}
              />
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
            {t('tools.buyQuantity.note')}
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
function InputLabel({ htmlFor, text }: { htmlFor: string; text: string }) {
  return (
    <label
      htmlFor={htmlFor}
      className="mb-1.5 flex items-center gap-1 t-label-sm"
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
