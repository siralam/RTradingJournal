import { useTranslation } from 'react-i18next';
import { Segmented } from '../ds';
import type { ReturnMethod } from './useReturnMethod';

interface ReturnMethodToggleProps {
  value: ReturnMethod;
  onChange: (method: ReturnMethod) => void;
}

/**
 * The micro XIRR / TWRR pick in a P&L stat card's corner (Dashboard.html
 * `.db-seg`). XIRR = money-weighted de-annualised return; TWRR =
 * time-weighted. Each card mounts its own, persisted independently.
 */
export function ReturnMethodToggle({
  value,
  onChange,
}: ReturnMethodToggleProps) {
  const { t } = useTranslation();
  return (
    <Segmented
      micro
      options={[
        { value: 'xirr', label: t('dashboard.methodXirr') },
        { value: 'twrr', label: t('dashboard.methodTwrr') },
      ]}
      value={value}
      onChange={onChange}
      aria-label={t('dashboard.returnMethodology')}
    />
  );
}
