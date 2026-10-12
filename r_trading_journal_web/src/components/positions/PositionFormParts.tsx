import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronDownIcon,
  CoinsIcon,
  SearchIcon,
  ShapesIcon,
  TrendingUpIcon,
} from 'lucide-react';
import type { AssetType, StockSymbolSearchMatch } from '../../types';
import { cn } from '../ds-primitives/utils';
import { Input } from '../ds-primitives/input';
import { Button } from '../ds-primitives/button';
import type { StockSymbolSearchStatus } from './useStockSymbolSearch';

/**
 * Parts of the add position form that only show what they are given (no
 * data loading, no saving). The add position dialog uses them, and so does
 * the front page's asset preview, so the two always look the same.
 */

/** A field's name, with a red star when it is required and an optional hint. */
export function FieldLabel({
  text,
  required,
  hint,
}: {
  text: string;
  required?: boolean;
  hint?: string;
}) {
  return (
    <div className="mb-1.5 flex items-center gap-1 t-label-sm">
      <span>{text}</span>
      {required && <span className="fg-destructive">*</span>}
      {hint && <span className="ml-auto t-caption fg-muted">{hint}</span>}
    </div>
  );
}

/** A numbered step title, like "1 · Position details". */
export function StepHeading({
  step,
  title,
  sub,
}: {
  step: number;
  title: string;
  sub: string;
}) {
  return (
    <div className="mb-4 flex items-center gap-2.5">
      <div className="flex size-[22px] shrink-0 items-center justify-center rounded-md bg-fg text-[11px] font-bold text-fg-inverted">
        {step}
      </div>
      <div>
        <div className="t-title-5 leading-none">{title}</div>
        <div className="mt-0.5 t-caption fg-muted">{sub}</div>
      </div>
    </div>
  );
}

const ASSET_TYPES: ReadonlyArray<{
  value: AssetType;
  icon: ReactNode;
  labelKey: string;
}> = [
  {
    value: 'STOCK',
    icon: <TrendingUpIcon className="size-3.5" />,
    labelKey: 'positions.stock',
  },
  {
    value: 'CRYPTO',
    icon: <CoinsIcon className="size-3.5" />,
    labelKey: 'positions.crypto',
  },
  {
    value: 'CUSTOM',
    icon: <ShapesIcon className="size-3.5" />,
    labelKey: 'positions.custom',
  },
];

/**
 * The Stock / Crypto / Custom buttons. `value` is `''` before a pick.
 * `options` offers only some of the types, in the usual order (a screen
 * that needs a live price has no use for Custom).
 */
export function AssetTypePicker({
  value,
  onChange,
  options,
}: {
  value: AssetType | '';
  onChange: (next: AssetType) => void;
  options?: readonly AssetType[];
}) {
  const { t } = useTranslation();
  const types = options
    ? ASSET_TYPES.filter((type) => options.includes(type.value))
    : ASSET_TYPES;
  return (
    <div>
      <FieldLabel text={t('positions.assetType')} required />
      <div
        className={cn(
          'grid gap-1.5',
          types.length === 2 ? 'grid-cols-2' : 'grid-cols-3',
        )}
      >
        {types.map((type) => {
          const picked = value === type.value;
          return (
            <button
              key={type.value}
              type="button"
              onClick={() => onChange(type.value)}
              aria-selected={picked}
              className={cn(
                'flex h-10 min-w-0 items-center justify-center gap-2 rounded-md border px-2 t-label-lg transition-colors',
                picked
                  ? 'border-border bg-surface text-fg shadow-sm'
                  : 'border-transparent bg-surface-sunken text-fg-muted hover:bg-surface-sunken/60 hover:text-fg',
              )}
            >
              <span className={picked ? 'text-primary' : ''}>{type.icon}</span>
              <span className="truncate">{t(type.labelKey)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The Symbol and Name fields of a custom asset (one priced by hand). */
export function CustomAssetFields({
  ticker,
  onTickerChange,
  name,
  onNameChange,
}: {
  ticker: string;
  onTickerChange: (next: string) => void;
  name: string;
  onNameChange: (next: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div>
        <FieldLabel text={t('positions.symbol')} required />
        <Input
          id="customTicker"
          placeholder={t('positions.customTickerPlaceholder')}
          value={ticker}
          onChange={(e) => onTickerChange(e.target.value)}
          maxLength={50}
          className="h-9"
        />
        <p className="mt-1.5 t-caption fg-muted">
          {t('positions.customTickerHint')}
        </p>
      </div>
      <div>
        <FieldLabel text={t('positions.name')} />
        <Input
          id="customName"
          placeholder={t('positions.customNamePlaceholder')}
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          maxLength={200}
          className="h-9"
        />
        <p className="mt-1.5 t-caption fg-muted">
          {t('positions.customNameHint')}
        </p>
      </div>
    </>
  );
}

/**
 * The Symbol field of a stock, with the tip on how to look it up. `onEnter`
 * is for a screen with no form around the field, where the Enter key would
 * otherwise do nothing.
 */
export function StockSymbolField({
  ticker,
  onTickerChange,
  onBlur,
  onEnter,
}: {
  ticker: string;
  onTickerChange: (next: string) => void;
  onBlur?: () => void;
  onEnter?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <FieldLabel text={t('positions.symbol')} required />
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 fg-muted" />
        <Input
          id="ticker"
          placeholder={t('positions.symbolPlaceholder')}
          value={ticker}
          onChange={(e) => onTickerChange(e.target.value)}
          onBlur={onBlur}
          onKeyDown={
            onEnter
              ? (e) => {
                  // Not while an input method is still composing text
                  // (its Enter confirms the text, it is not a "go").
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    onEnter();
                  }
                }
              : undefined
          }
          className="h-9 ds-input--leading"
        />
      </div>
      <p className="mt-1.5 t-caption fg-muted">
        {t('positions.symbolSearchHint')}
      </p>
    </div>
  );
}

/**
 * The exchanges a stock symbol was found on, to pick one. Until the list
 * is opened, it shows only the picked one (or the first one).
 */
export function ExchangeMatchList({
  matches,
  selected,
  onPick,
  showAll,
  onShowAllChange,
}: {
  matches: readonly StockSymbolSearchMatch[];
  selected: StockSymbolSearchMatch | null;
  onPick: (match: StockSymbolSearchMatch) => void;
  showAll: boolean;
  onShowAllChange: (next: boolean) => void;
}) {
  const { t } = useTranslation();
  const shownSymbol = selected?.canonicalSymbol ?? matches[0]?.canonicalSymbol;
  const visible = showAll
    ? matches
    : matches.filter((m) => m.canonicalSymbol === shownSymbol);
  return (
    <div className="flex flex-col gap-1.5">
      {visible.map((m) => {
        const isSel = selected?.canonicalSymbol === m.canonicalSymbol;
        return (
          <button
            key={m.canonicalSymbol}
            type="button"
            onClick={() => onPick(m)}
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
              <span className="block t-label-lg">{m.exchange.name}</span>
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
          onClick={() => onShowAllChange(!showAll)}
          className="mt-0.5 flex items-center justify-center gap-1 rounded-md py-1.5 t-label-xs fg-primary transition-colors hover:bg-primary/5"
        >
          <ChevronDownIcon
            className={cn(
              'size-3 transition-transform',
              showAll && 'rotate-180',
            )}
          />
          {showAll
            ? t('positions.showFewerExchanges')
            : t('positions.showMoreExchanges', {
                count: matches.length - 1,
              })}
        </button>
      )}
    </div>
  );
}

/**
 * The Exchange field of a stock: what the symbol search (see
 * `useStockSymbolSearch`) is doing, and the exchanges to pick from once it
 * has found some. One place for every search state, so a screen cannot
 * forget one.
 */
export function StockExchangeField({
  status,
  matches,
  selected,
  onPick,
  showAll,
  onShowAllChange,
  onRetry,
}: {
  status: StockSymbolSearchStatus;
  matches: readonly StockSymbolSearchMatch[];
  selected: StockSymbolSearchMatch | null;
  onPick: (match: StockSymbolSearchMatch) => void;
  showAll: boolean;
  onShowAllChange: (next: boolean) => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const body = (): ReactNode => {
    switch (status) {
      case 'idle':
        return (
          <p className="t-body-sm fg-muted">
            {t('positions.exchangeAwaitingSymbol')}
          </p>
        );
      case 'searching':
        return (
          <div className="flex items-center gap-2 t-body-sm fg-muted">
            <span className="size-3 animate-spin rounded-full border-2 border-fg-muted/30 border-t-primary" />
            {t('positions.searchingSymbol')}
          </div>
        );
      case 'no-matches':
        return (
          <p className="t-body-sm fg-destructive">
            {t('positions.noMatchesFound')}
          </p>
        );
      case 'unsupported-currency':
        return (
          <p className="t-body-sm fg-destructive">
            {t('positions.unsupportedCurrencyOnly')}
          </p>
        );
      case 'error':
        return (
          <div className="flex items-center justify-between gap-2">
            <p className="t-body-sm fg-destructive">
              {t('positions.searchError')}
            </p>
            <Button type="button" variant="quiet" size="sm" onClick={onRetry}>
              {t('common.retry')}
            </Button>
          </div>
        );
      case 'matched':
        return (
          <ExchangeMatchList
            matches={matches}
            selected={selected}
            onPick={onPick}
            showAll={showAll}
            onShowAllChange={onShowAllChange}
          />
        );
      default: {
        // A new search state must get a message here: this line stops
        // compiling until it does.
        const unhandled: never = status;
        return unhandled;
      }
    }
  };
  return (
    <div>
      <FieldLabel text={t('positions.exchange')} required />
      {body()}
    </div>
  );
}
