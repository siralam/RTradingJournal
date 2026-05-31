import { useTranslation } from 'react-i18next';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './select';

/**
 * Mirror of the backend benchmark whitelist
 * (`r_trading_journal_backend/src/common/benchmarks.ts`). The backend remains
 * the source of truth — it validates `@IsIn(SUPPORTED_BENCHMARKS)` on the
 * Position create / update DTOs — but the frontend can't import across the
 * process boundary, so keep this list in sync whenever the backend changes.
 */
export const SUPPORTED_BENCHMARKS = [
  'SPY',
  'QQQ',
  'IWM',
  'SPMO',
  'VTI',
  'VXUS',
  'ARKK',
  'BTC',
  'ETH',
] as const;

export type SupportedBenchmark = (typeof SUPPORTED_BENCHMARKS)[number];

// Radix Select reserves the empty string to clear a value, so a real
// "no benchmark" choice needs a non-empty sentinel that we translate to/from
// `null` at the component boundary.
const NONE_VALUE = '__none__';

interface BenchmarkSelectProps {
  /** `null` → no benchmark set. */
  value: string | null;
  onValueChange: (value: string | null) => void;
  id?: string;
  disabled?: boolean;
  triggerClassName?: string;
}

export function BenchmarkSelect({
  value,
  onValueChange,
  id,
  disabled,
  triggerClassName,
}: BenchmarkSelectProps) {
  const { t } = useTranslation();

  return (
    <Select
      value={value ?? NONE_VALUE}
      onValueChange={(v) => onValueChange(v === NONE_VALUE ? null : v)}
      disabled={disabled}
    >
      <SelectTrigger id={id} className={triggerClassName}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE_VALUE}>
          {t('positions.benchmarkNone')}
        </SelectItem>
        {SUPPORTED_BENCHMARKS.map((b) => (
          <SelectItem key={b} value={b}>
            {b}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
