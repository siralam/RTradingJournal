import { useTranslation } from 'react-i18next';
import { Decimal } from '../../utils/decimal';
import { formatCurrency } from '../../utils/calculations';
import { useMasking } from '../../masking-context';

/**
 * "Current R value": how much money 1R is today, and the NAV and
 * percentage it comes from. Shown under the R unit setting, and on the
 * front page's R preview.
 */
export function RValueSummary({
  rValue,
  nav,
  percentage,
  currency,
}: {
  rValue: Decimal;
  nav: Decimal;
  percentage: Decimal;
  currency: string;
}) {
  const { t } = useTranslation();
  const { mask } = useMasking();
  return (
    <div className="rounded-lg border border-primary/20 bg-primary-soft/40 px-4 py-3">
      <div className="text-xs text-fg-muted">{t('settings.currentRValue')}</div>
      <div className="mt-0.5 text-xl font-semibold tabular-nums text-fg">
        {mask(formatCurrency(rValue, currency))}
      </div>
      <div className="mt-1 text-xs text-fg-muted">
        {t('settings.basedOnNav', {
          nav: mask(formatCurrency(nav, currency)),
          percentage: percentage.toString(),
        })}
      </div>
    </div>
  );
}
