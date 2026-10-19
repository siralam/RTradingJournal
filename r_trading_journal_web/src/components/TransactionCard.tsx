import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2 } from 'lucide-react';
import { Transaction, Tag } from '../types';
import { Card } from './ds';
import {
  CardIdentity,
  CardStat,
  StatValue,
} from './positions/PositionCardParts';
import { TransactionTypeChip } from './transactions/TransactionTypeChip';
import { formatNumberClean, formatPriceCompact } from '../utils/calculations';
import { formatCurrency, ZERO } from '../utils/decimal';
import { formatDate, formatTime } from '../utils/datetime';
import { useUserTimezone } from '../hooks';
import { useMasking } from '../masking-context';

interface TransactionCardProps {
  transaction: Transaction;
  tags: Tag[];
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * Mobile card for one transaction — the stacked equivalent of a desktop
 * `TransactionTable` row. Identity + own-currency value lead; a 3-up
 * quantity / price / fee grid; type chip + date·time and the edit / delete
 * actions anchor the bottom. Value is shown in the position's OWN currency,
 * plain (no sign / colour / base conversion) — matching the desktop column.
 */
export const TransactionCard = memo(function TransactionCard({
  transaction,
  tags,
  onEdit,
  onDelete,
}: TransactionCardProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const { mask } = useMasking();

  const { type, currency } = transaction;
  const isDividend = type === 'DIVIDEND';
  const value =
    type === 'BUY' || type === 'SELL'
      ? (transaction.quantity ?? ZERO).times(transaction.price ?? ZERO)
      : transaction.amount;

  // Own-currency formatting; fall back to a plain number if the currency is
  // somehow unknown rather than mislabelling it. Masked here so every caller
  // gets the privacy toggle for free.
  const money = (v: Parameters<typeof formatNumberClean>[0]) =>
    mask(currency ? formatCurrency(v, currency) : formatNumberClean(v));

  return (
    <Card flush className="flex flex-col gap-3 px-[15px] py-3.5">
      {/* Identity + lead own-currency value */}
      <div className="flex items-start justify-between gap-3">
        <CardIdentity
          ticker={transaction.ticker}
          assetType={transaction.assetType}
          currency={currency}
          assetName={transaction.assetName}
          tagIds={transaction.tags}
          tags={tags}
        />
        <span className="shrink-0 text-[16px] font-bold leading-tight tracking-[-0.01em] tabular-nums">
          {money(value)}
        </span>
      </div>

      {/* Quantity / Price / Fee. Quantity & price are not meaningful for a
          dividend (cash event) → "—"; fee always shows its genuine value. */}
      <div className="grid grid-cols-3 gap-2.5 border-t border-border pt-[11px]">
        <CardStat label={t('common.quantity')}>
          <StatValue>
            {isDividend || transaction.quantity == null
              ? '—'
              : mask(formatNumberClean(transaction.quantity))}
          </StatValue>
        </CardStat>
        <CardStat label={t('transactions.price')} align="center">
          <StatValue>
            {isDividend || transaction.price == null
              ? '—'
              : mask(formatPriceCompact(transaction.price))}
          </StatValue>
        </CardStat>
        <CardStat label={t('common.fees')} align="right">
          <StatValue>{money(transaction.fees)}</StatValue>
        </CardStat>
      </div>

      {/* Remarks (if any), below the stat grid */}
      {transaction.remarks && (
        <p className="text-xs leading-snug text-fg-muted">
          {transaction.remarks}
        </p>
      )}

      {/* Type chip + date·time, and the always-visible edit / delete actions */}
      <div className="flex items-center justify-between gap-3 border-t border-border pt-[11px]">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <TransactionTypeChip type={type} />
          <span className="text-[11.5px] tabular-nums text-fg-muted">
            {formatDate(transaction.date, tz)} ·{' '}
            {formatTime(transaction.date, tz)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-primary/10 hover:text-primary active:bg-primary/15"
            onClick={onEdit}
            title={t('common.edit')}
            aria-label={t('common.edit')}
          >
            <Pencil className="h-[15px] w-[15px]" />
          </button>
          <button
            type="button"
            className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-destructive/10 hover:text-destructive active:bg-destructive/15"
            onClick={onDelete}
            title={t('common.delete')}
            aria-label={t('common.delete')}
          >
            <Trash2 className="h-[15px] w-[15px]" />
          </button>
        </div>
      </div>
    </Card>
  );
});
