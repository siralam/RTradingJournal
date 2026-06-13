import { useTranslation } from 'react-i18next';
import { AlertTriangle, Download } from 'lucide-react';
import { Card } from '../ds/Card';
import { buttonVariants } from '../ds-primitives/button';
import { cn } from '../ds-primitives/utils';

/**
 * The CSV column reference, in file order. `required` drives the Required /
 * Optional pill; `noteKey` points at the localized description.
 */
const COLUMNS: Array<{ name: string; required: boolean; noteKey: string }> = [
  { name: 'date', required: true, noteKey: 'noteDate' },
  { name: 'symbol', required: true, noteKey: 'noteSymbol' },
  { name: 'quantity', required: true, noteKey: 'noteQuantity' },
  { name: 'price', required: true, noteKey: 'notePrice' },
  { name: 'direction', required: false, noteKey: 'noteDirection' },
  { name: 'currency', required: false, noteKey: 'noteCurrency' },
  { name: 'assetType', required: false, noteKey: 'noteAssetType' },
  { name: 'fees', required: false, noteKey: 'noteFees' },
  { name: 'remarks', required: false, noteKey: 'noteRemarks' },
];

const RULE_KEYS = ['rule1', 'rule2', 'rule3', 'rule4'];

export function ImportFileFormatCard() {
  const { t } = useTranslation();

  return (
    <Card className="p-5">
      <h3 className="text-sm font-bold text-fg mb-0.5">
        {t('import.format.title')}
      </h3>
      <p className="text-xs text-fg-muted mb-3.5">
        {t('import.format.subtitle')}
      </p>

      <table className="w-full border-collapse text-[12.5px]">
        <thead>
          <tr className="text-left text-[10.5px] font-semibold uppercase tracking-wide text-fg-muted">
            <th className="pb-1.5 pr-2.5 border-b border-border font-semibold">
              {t('import.format.columnHeader')}
            </th>
            <th className="pb-1.5 pr-2.5 border-b border-border" />
            <th className="pb-1.5 border-b border-border font-semibold">
              {t('import.format.notesHeader')}
            </th>
          </tr>
        </thead>
        <tbody>
          {COLUMNS.map(({ name, required, noteKey }) => (
            <tr key={name} className="align-top">
              <td className="py-1.5 pr-2.5 border-b border-border font-mono font-semibold text-[12px] whitespace-nowrap text-fg">
                {name}
              </td>
              <td className="py-1.5 pr-2.5 border-b border-border">
                <span
                  className={
                    required
                      ? 'inline-block px-1.5 py-px rounded-pill text-[9.5px] font-bold uppercase tracking-wider bg-primary-soft text-primary whitespace-nowrap'
                      : 'inline-block px-1.5 py-px rounded-pill text-[9.5px] font-bold uppercase tracking-wider bg-surface-sunken text-fg-muted whitespace-nowrap'
                  }
                >
                  {required
                    ? t('import.format.required')
                    : t('import.format.optional')}
                </span>
              </td>
              <td className="py-1.5 border-b border-border text-fg-muted text-[12px] leading-snug">
                {t(`import.format.${noteKey}`)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Loud callout: a bare crypto symbol resolves as a stock without assetType=crypto. */}
      <div className="mt-3.5 flex items-start gap-2.5 rounded-md bg-warning-soft px-3.5 py-3">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-px text-warning" />
        <div className="text-[12px] leading-relaxed text-warning-fg">
          <span className="font-bold">
            {t('import.format.cryptoWarningTitle')}
          </span>{' '}
          {t('import.format.cryptoWarningBody')}
        </div>
      </div>

      <div className="mt-3.5 rounded-md border border-border bg-surface-sunken px-3.5 py-3">
        <span className="text-[10.5px] font-semibold uppercase tracking-wide text-fg-muted">
          {t('import.format.goodToKnow')}
        </span>
        <ul className="mt-1.5 pl-4 list-disc grid gap-1">
          {RULE_KEYS.map((key) => (
            <li key={key} className="text-[12px] leading-snug text-fg-subtle">
              {t(`import.format.${key}`)}
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-4 flex items-center gap-2.5">
        <a
          href="/sample-transactions.csv"
          download="sample-transactions.csv"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            'no-underline',
          )}
        >
          <Download className="w-3.5 h-3.5" />
          {t('import.format.downloadSample')}
        </a>
        <span className="text-[11.5px] text-fg-muted">
          {t('import.format.sampleHint')}
        </span>
      </div>
    </Card>
  );
}
