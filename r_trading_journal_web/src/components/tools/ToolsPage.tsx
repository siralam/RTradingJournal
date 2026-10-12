import { useTranslation } from 'react-i18next';
import { Wrench } from 'lucide-react';
import { useUserSettings } from '../../hooks';
import { BuyQuantityCalculator } from './BuyQuantityCalculator';

/**
 * The Tools page: small calculators that help plan a trade. Each tool is one
 * card; a new tool is one more card in the list below. Nothing here is saved.
 */
export function ToolsPage() {
  const { t } = useTranslation();
  const settingsQuery = useUserSettings(true);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex items-center gap-2.5">
        <Wrench className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-fg">
            {t('tools.title')}
          </h1>
          <p className="text-sm text-fg-muted">{t('tools.subtitle')}</p>
        </div>
      </header>

      <BuyQuantityCalculator
        baseCurrency={settingsQuery.data?.currency ?? null}
      />
    </div>
  );
}
