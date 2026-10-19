import { useTranslation } from 'react-i18next';
import type { Transaction } from '../../types';
import { cn } from '../ds-primitives/utils';

type TxnType = Transaction['type'];

interface TypeMeta {
  variant: string;
  /** i18n key under `transactions.*`. */
  labelKey: string;
}

const TYPE_META: Record<TxnType, TypeMeta> = {
  BUY: {
    variant: 'ds-txchip--buy',
    labelKey: 'transactions.buy',
  },
  SELL: {
    variant: 'ds-txchip--sell',
    labelKey: 'transactions.sell',
  },
  DIVIDEND: {
    variant: 'ds-txchip--div',
    labelKey: 'transactions.dividend',
  },
  OTHERS: {
    variant: 'ds-txchip--other',
    labelKey: 'transactions.others',
  },
};

/** Colour-coded type chip (Buy / Sell / Dividend / Other). */
export function TransactionTypeChip({
  type,
  className,
}: {
  type: TxnType;
  className?: string;
}) {
  const { t } = useTranslation();
  const meta = TYPE_META[type];
  return (
    <span className={cn('ds-txchip', meta.variant, className)}>
      {t(meta.labelKey)}
    </span>
  );
}
