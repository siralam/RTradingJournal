import { useTranslation } from 'react-i18next';
import type { Cashflow } from '../../types';
import { cn } from '../ds-primitives/utils';

type CashflowTypeValue = Cashflow['type'];

interface TypeMeta {
  /** Colour modifier — by money direction (in vs out). */
  variant: string;
  /** i18n key under `cashflows.*`. */
  labelKey: string;
}

const TYPE_META: Record<CashflowTypeValue, TypeMeta> = {
  DEPOSIT: { variant: 'ds-cfchip--in', labelKey: 'cashflows.typeDeposit' },
  PROFIT: { variant: 'ds-cfchip--in', labelKey: 'cashflows.typeProfit' },
  WITHDRAWAL: {
    variant: 'ds-cfchip--out',
    labelKey: 'cashflows.typeWithdrawal',
  },
  COST: { variant: 'ds-cfchip--out', labelKey: 'cashflows.typeCost' },
};

/**
 * Colour-coded cashflow type chip (Deposit / Withdrawal / Profit / Cost).
 * Mirrors `TransactionTypeChip`; colour follows the money direction (inflow =
 * green, outflow = red) and the label tells the two same-colour types apart.
 */
export function CashflowTypeChip({
  type,
  className,
}: {
  type: CashflowTypeValue;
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
