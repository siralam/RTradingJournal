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
}

export function CurrencySelect({
  value,
  onValueChange,
  id,
  disabled,
}: CurrencySelectProps) {
  const { t } = useTranslation();

  return (
    <Select value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger id={id}>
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
