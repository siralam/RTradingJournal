import { useTranslation } from 'react-i18next';
import type { Decimal } from '../../utils/decimal';
import { DecimalInput } from './decimal-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './select';
import { CURRENCY_CODES } from './currency-select';

export interface AmountCurrencyFieldProps {
  amount: Decimal | null;
  onAmountChange: (value: Decimal | null) => void;
  currency: string;
  onCurrencyChange: (currency: string) => void;
  id?: string;
  placeholder?: string;
  allowNegative?: boolean;
  disabled?: boolean;
}

/**
 * Amount + currency in one fused field — a `DecimalInput` (decimal contract,
 * convention 9) joined to a currency picker that uses OUR popup (Radix Select),
 * never a native browser dropdown. The wrapper (`.ds-amount-field`) owns the
 * border + focus ring; the inner input and trigger are stripped of their own
 * chrome so the two read as a single control. Currency list is the shared
 * `CURRENCY_CODES` source of truth; the segment shows just the code.
 */
export function AmountCurrencyField({
  amount,
  onAmountChange,
  currency,
  onCurrencyChange,
  id,
  placeholder,
  allowNegative,
  disabled,
}: AmountCurrencyFieldProps) {
  const { t } = useTranslation();

  return (
    <div
      className="ds-amount-field"
      data-disabled={disabled ? 'true' : undefined}
    >
      <DecimalInput
        id={id}
        className="ds-amount-field__input"
        value={amount}
        onChange={(v) => onAmountChange(v)}
        allowNegative={allowNegative}
        disabled={disabled}
        placeholder={placeholder}
      />
      <div className="ds-amount-field__currency">
        <Select
          value={currency}
          onValueChange={onCurrencyChange}
          disabled={disabled}
        >
          <SelectTrigger
            aria-label={t('common.currency')}
            className="h-full min-w-0 gap-1 rounded-none border-0 bg-transparent px-3 text-[12.5px] font-bold tracking-wide text-fg uppercase shadow-none hover:bg-surface-sunken focus-visible:border-0 focus-visible:ring-0"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CURRENCY_CODES.map((code) => (
              <SelectItem key={code} value={code}>
                {code}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
