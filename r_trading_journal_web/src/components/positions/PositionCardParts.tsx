import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDownUp, Trash2 } from 'lucide-react';
import type { Tag } from '../../types';
import { Decimal } from '../../utils/decimal';
import { Pill } from '../ds';
import { TagDisplay } from '../TagDisplay';
import { formatCurrency, toBaseCurrency } from '../../utils/calculations';
import { useMasking } from '../../masking-context';
import { cn } from '../ds-primitives/utils';

/**
 * Shared building blocks for the mobile position cards (open + closed). The
 * cards translate the design's `.pcard` markup into DS tokens; these parts hold
 * the pieces both layouts share so neither card re-implements them inline.
 */

type Tone = 'up' | 'down';

function toneClass(tone: Tone | undefined): string {
  if (tone === 'up') return 'fg-price-up';
  if (tone === 'down') return 'fg-price-down';
  return '';
}

/**
 * Identity column: ticker + asset/currency pills, asset name (added on top of
 * the mock — the symbol's human-readable name), and the tag chips.
 */
export function CardIdentity({
  ticker,
  assetType,
  currency,
  assetName,
  tagIds,
  tags,
}: {
  ticker: string;
  assetType: string;
  /** Null only for sources where currency may be unresolved (e.g. a txn). */
  currency: string | null;
  assetName: string | null;
  tagIds: string[];
  tags: Tag[];
}) {
  return (
    <div className="flex min-w-0 flex-col gap-[7px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13.5px] font-bold tracking-[0.01em] tabular-nums">
          {ticker}
        </span>
        <Pill variant="asset">{assetType}</Pill>
        {currency && <Pill variant="currency">{currency}</Pill>}
      </div>
      {assetName && (
        <span
          className="block max-w-[220px] truncate text-xs leading-tight text-fg-muted"
          title={assetName}
        >
          {assetName}
        </span>
      )}
      {tagIds.length > 0 && (
        <TagDisplay tags={tags} selectedTagIds={tagIds} maxVisible={4} />
      )}
    </div>
  );
}

/**
 * The lead P&L figure (right-aligned): base-currency main line + the
 * position-currency sub line. FX-missing falls back to the local value as the
 * main line — never dropped, never a fabricated conversion. Used for the open
 * card's total P&L and the closed card's realised P&L. `null` (open card, no
 * current price → unrealised leg unknowable) renders a muted gap, never 0.
 */
export function CardPnl({
  value,
  currency,
  baseCurrency,
  fxRates,
}: {
  value: Decimal | null;
  currency: string;
  baseCurrency: string;
  fxRates: Record<string, number> | null;
}) {
  const { mask } = useMasking();
  if (value === null) {
    return (
      <div className="flex shrink-0 flex-col items-end gap-px leading-tight tabular-nums">
        <span className="text-[16px] font-bold tracking-[-0.01em] text-fg-muted">
          --
        </span>
      </div>
    );
  }
  const base = toBaseCurrency(value, currency, baseCurrency, fxRates);
  const showSub = currency !== baseCurrency && base !== null;
  const mainVal = base ?? value;
  const mainCcy = base !== null ? baseCurrency : currency;
  const tone: Tone = value.gte(0) ? 'up' : 'down';
  return (
    <div className="flex shrink-0 flex-col items-end gap-px leading-tight tabular-nums">
      <span
        className={cn(
          'text-[16px] font-bold tracking-[-0.01em]',
          toneClass(tone),
        )}
      >
        {mask(formatCurrency(mainVal, mainCcy, { showPositiveSign: true }))}
      </span>
      {showSub && (
        <span className="text-[11.5px] font-medium text-fg-muted">
          {mask(formatCurrency(value, currency, { showPositiveSign: true }))}
        </span>
      )}
    </div>
  );
}

/** A labelled stat cell — uppercase caption over its value/sub stack. */
export function CardStat({
  label,
  align = 'left',
  children,
}: {
  label: string;
  align?: 'left' | 'center' | 'right';
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-0.5',
        align === 'center' && 'items-center text-center',
        align === 'right' && 'items-end text-right',
      )}
    >
      <span className="text-[10px] font-semibold uppercase tracking-[0.04em] text-fg-muted">
        {label}
      </span>
      {children}
    </div>
  );
}

/** Primary value line inside a `CardStat`. Neutral unless a tone is given. */
export function StatValue({
  tone,
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'text-[14px] font-semibold tracking-[-0.01em] tabular-nums',
        toneClass(tone),
      )}
    >
      {children}
    </span>
  );
}

/** Secondary line inside a `CardStat`. Muted unless a tone is given. */
export function StatSub({
  tone,
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'text-[11px] font-medium tabular-nums',
        tone ? toneClass(tone) : 'text-fg-muted',
      )}
    >
      {children}
    </span>
  );
}

/** Rounded holding-period pill (e.g. "12d"). Matches the desktop closed table. */
export function DaysPill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded-full bg-surface-sunken px-2 py-px text-[11px] font-semibold tabular-nums text-fg-muted">
      {children}
    </span>
  );
}

/**
 * Per-card action cluster: a compact "add transaction" button paired with a
 * single-card delete. Mobile has no bulk-select, so delete lives here. Both
 * stop click propagation so the card's own `onView` does not fire.
 */
export function CardActions({
  onAddTransaction,
  onDelete,
}: {
  onAddTransaction: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-primary/10 hover:text-primary active:bg-primary/15"
        onClick={(e) => {
          e.stopPropagation();
          onAddTransaction();
        }}
        title={t('actions.addTransaction')}
        aria-label={t('actions.addTransaction')}
      >
        <ArrowDownUp className="h-[15px] w-[15px]" />
      </button>
      <button
        type="button"
        className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-destructive/10 hover:text-destructive active:bg-destructive/15"
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
        title={t('actions.deletePosition')}
        aria-label={t('actions.deletePosition')}
      >
        <Trash2 className="h-[15px] w-[15px]" />
      </button>
    </div>
  );
}
