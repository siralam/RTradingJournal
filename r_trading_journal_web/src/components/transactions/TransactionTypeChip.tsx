import { useTranslation } from 'react-i18next';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  DollarSign,
  type LucideIcon,
} from 'lucide-react';
import type { Transaction } from '../../types';
import { cn } from '../ds-primitives/utils';

type TxnType = Transaction['type'];

interface TypeMeta {
  icon: LucideIcon;
  variant: string;
  /** i18n key under `transactions.*`. */
  labelKey: string;
}

const TYPE_META: Record<TxnType, TypeMeta> = {
  BUY: {
    icon: ArrowUp,
    variant: 'ds-txchip--buy',
    labelKey: 'transactions.buy',
  },
  SELL: {
    icon: ArrowDown,
    variant: 'ds-txchip--sell',
    labelKey: 'transactions.sell',
  },
  DIVIDEND: {
    icon: DollarSign,
    variant: 'ds-txchip--div',
    labelKey: 'transactions.dividend',
  },
  OTHERS: {
    icon: ArrowLeftRight,
    variant: 'ds-txchip--other',
    labelKey: 'transactions.others',
  },
};

/** Colour-coded type chip with a leading icon (Buy / Sell / Dividend / Other). */
export function TransactionTypeChip({
  type,
  className,
}: {
  type: TxnType;
  className?: string;
}) {
  const { t } = useTranslation();
  const meta = TYPE_META[type];
  const Icon = meta.icon;
  return (
    <span className={cn('ds-txchip', meta.variant, className)}>
      <Icon className="h-3 w-3" />
      {t(meta.labelKey)}
    </span>
  );
}
