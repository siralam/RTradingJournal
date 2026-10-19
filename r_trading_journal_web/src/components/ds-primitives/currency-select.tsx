import { useTranslation } from 'react-i18next';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './select';

export const CURRENCY_CODES = [
  'AUD',
  'CAD',
  'CHF',
  'CNY',
  'EUR',
  'GBP',
  'HKD',
  'JPY',
  'USD',
] as const;

export type CurrencyCode = (typeof CURRENCY_CODES)[number];

interface CurrencySelectProps {
  value: string;
  onValueChange: (value: string) => void;
  id?: string;
  disabled?: boolean;
  /** Informative-but-locked: looks like an editable field at rest, but the
   *  value cannot be changed. Use this (not `disabled`) when the value is
   *  still meaningful — e.g. currency derived from a chosen exchange. */
  readOnly?: boolean;
  triggerClassName?: string;
  /** The field's name, for a picker with no visible <label> of its own. */
  'aria-label'?: string;
}

export function CurrencySelect({
  value,
  onValueChange,
  id,
  disabled,
  readOnly,
  triggerClassName,
  'aria-label': ariaLabel,
}: CurrencySelectProps) {
  const { t } = useTranslation();
  // Radix Select has no `readonly` — we lock interaction with `disabled` and
  // apply the DS read-only styling via `data-readonly` (see globals.css §9b).
  const isInert = disabled || readOnly;

  return (
    <Select value={value} onValueChange={onValueChange} disabled={isInert}>
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        className={triggerClassName}
        data-readonly={readOnly ? 'true' : undefined}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {CURRENCY_CODES.map((code) => (
          <SelectItem key={code} value={code}>
            {code} - {t(`currencies.${code}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
