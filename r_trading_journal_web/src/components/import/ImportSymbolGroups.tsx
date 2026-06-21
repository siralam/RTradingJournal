import { useTranslation } from 'react-i18next';
import type { ImportSymbol } from '../../types';
import { cn } from '../ds-primitives/utils';

/**
 * Per-symbol outcome cards for the "positions after import" section. Each card
 * shows the symbol, whether it creates a new position / merges into an existing
 * one / is unresolved, and the group's true row count.
 *
 * Deliberately NO "net units" figure: the backend symbol payload carries no net,
 * and the preview rows are capped (failed-first, ≤500), so summing client-side
 * would be wrong for large files — a fabricated number we must not show.
 */
export function ImportSymbolGroups({ symbols }: { symbols: ImportSymbol[] }) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(210px,1fr))]">
      {symbols.map((s) => {
        const unresolved = s.action === null;
        // Resolved, but every row in the group failed -> imports nothing, so it
        // creates no position (kept visible so the user sees the symbol).
        const noRows = !unresolved && (s.validRowCount ?? 0) === 0;
        const isNew = s.action === 'CREATE';
        const badge = unresolved
          ? t('import.groups.unresolved')
          : noRows
            ? t('import.groups.skipped')
            : isNew
              ? t('import.groups.new')
              : t('import.groups.existing');
        const sub = unresolved
          ? s.error === 'STOCK_CURRENCY_MISMATCH' && s.actualCurrency
            ? // GBp = pence (London-listed stocks), which looks almost identical to
              // GBP (pounds) but is 1/100 of it — a dedicated message avoids the
              // confusing "listed in GBp, not GBP". London stocks aren't supported yet.
              s.actualCurrency === 'GBp'
              ? t('import.groups.currencyMismatchPence', {
                  currency: s.currency,
                })
              : t('import.groups.currencyMismatchHint', {
                  actual: s.actualCurrency,
                  currency: s.currency,
                })
            : t('import.groups.unresolvedHint')
          : noRows
            ? t('import.groups.skippedHint')
            : isNew
              ? t('import.groups.createsNew')
              : t('import.groups.addsExisting');

        return (
          <div
            key={`${s.symbol}-${s.assetType}-${s.currency}`}
            className="flex flex-col gap-1 p-3 rounded-md bg-surface-sunken border border-border"
          >
            <div className="flex items-center gap-1.5">
              <span className="font-mono font-bold text-[13px]">
                {s.symbol}
              </span>
              <span
                className={cn(
                  'ml-auto px-1.5 py-px rounded-pill text-[9px] font-bold uppercase tracking-wider',
                  unresolved && 'bg-destructive-soft text-destructive',
                  !unresolved &&
                    !noRows &&
                    isNew &&
                    'bg-primary-soft text-primary',
                  !unresolved &&
                    (noRows || !isNew) &&
                    'bg-surface text-fg-muted',
                )}
              >
                {badge}
              </span>
            </div>
            <span className="text-[11px] text-fg-muted">
              {t('import.groups.txns', { count: s.rowCount })} · {sub}
            </span>
          </div>
        );
      })}
    </div>
  );
}
