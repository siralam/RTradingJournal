import { Fragment, type ReactNode } from 'react';
import { Card } from '../ds/Card';
import { cn } from '../ds-primitives/utils';

export interface ImportStat {
  label: string;
  value: ReactNode;
  /** `ok` = success green, `warn` = warning amber, default = neutral. */
  tone?: 'ok' | 'warn';
}

/**
 * Horizontal stat strip used at the top of the import preview (rows in file,
 * ready to import, rows with errors, positions). Route-agnostic.
 */
export function ImportStatsStrip({ stats }: { stats: ImportStat[] }) {
  return (
    <Card flush className="flex items-stretch overflow-hidden mb-3.5">
      {stats.map((stat, i) => (
        <Fragment key={stat.label}>
          {i > 0 && <div className="w-px bg-border" />}
          <div className="flex flex-col gap-0.5 px-5 py-3">
            <span className="text-[11px] font-medium text-fg-muted">
              {stat.label}
            </span>
            <span
              className={cn(
                'text-[19px] font-bold tracking-tight font-mono tabular-nums',
                stat.tone === 'ok' && 'text-success',
                stat.tone === 'warn' && 'text-warning',
                !stat.tone && 'text-fg',
              )}
            >
              {stat.value}
            </span>
          </div>
        </Fragment>
      ))}
    </Card>
  );
}
