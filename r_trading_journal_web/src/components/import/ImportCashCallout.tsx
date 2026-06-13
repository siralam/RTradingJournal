import { useTranslation } from 'react-i18next';
import { DollarSign } from 'lucide-react';

/**
 * Negative-cash heads-up shown before confirming. v1 allows imported BUYs to
 * push the cash balance negative; the user adds their historical deposits
 * afterwards (IMPORT_DESIGN.md §8).
 */
export function ImportCashCallout() {
  const { t } = useTranslation();
  return (
    <div className="flex items-start gap-2.5 rounded-md bg-warning-soft px-3.5 py-3 mb-3.5 text-[12.5px] leading-relaxed text-warning-fg">
      <DollarSign className="w-4 h-4 shrink-0 mt-px text-warning" />
      <span>{t('import.cashCallout')}</span>
    </div>
  );
}
