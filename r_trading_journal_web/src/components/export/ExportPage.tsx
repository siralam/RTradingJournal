import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { Card } from '../ds';

/**
 * The Export data page.
 *
 * A placeholder for now: the design is still being made. It only tells the
 * user what they will be able to download here. The real page will replace
 * the card below.
 */
export function ExportPage() {
  const { t } = useTranslation();

  return (
    <div className="mx-auto max-w-[720px] pb-20">
      <header className="mb-6 flex items-center gap-2.5">
        <Download className="h-5 w-5 text-primary" />
        <h1 className="m-0 text-[22px] font-bold leading-tight tracking-tight text-fg">
          {t('export.title')}
        </h1>
      </header>

      <Card className="space-y-3 p-5">
        <h2 className="m-0 text-base font-semibold text-fg">
          {t('export.comingSoonTitle')}
        </h2>
        <p className="m-0 text-sm text-fg-muted">
          {t('export.comingSoonBody')}
        </p>
        <ul className="m-0 list-disc space-y-1 pl-5 text-sm text-fg">
          <li>{t('export.itemTransactions')}</li>
          <li>{t('export.itemPerformance')}</li>
        </ul>
      </Card>
    </div>
  );
}
