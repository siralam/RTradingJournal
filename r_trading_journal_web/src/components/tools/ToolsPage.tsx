import { useTranslation } from 'react-i18next';
import { useUserSettings } from '../../hooks';
import { BuyQuantityCalculator } from './BuyQuantityCalculator';

/**
 * The Tools page: small calculators that help plan a trade. Each tool is one
 * card; a new tool is one more card in the list below. Nothing here is saved.
 *
 * The page shows no title: each card names itself. An `sr-only` <h1> keeps
 * the document outline whole for a screen reader.
 */
export function ToolsPage() {
  const { t } = useTranslation();
  const settingsQuery = useUserSettings(true);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="sr-only">{t('nav.tools')}</h1>
      <BuyQuantityCalculator
        baseCurrency={settingsQuery.data?.currency ?? null}
      />
    </div>
  );
}
