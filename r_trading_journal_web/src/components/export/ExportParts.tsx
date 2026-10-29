import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox } from '../ds-primitives/checkbox';
import { cn } from '../ds-primitives/utils';
import { DateRangeFilter, type DateRangeValue } from '../ds';

/** The small upper-case label above a field. */
export function ExportFieldLabel({ children }: { children: ReactNode }) {
  return (
    <span className="mb-[7px] block text-[11px] font-semibold uppercase tracking-[0.04em] text-fg-muted">
      {children}
    </span>
  );
}

/** The hint line under a field; `error` turns it red. */
export function ExportFieldHint({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <span
      className={cn(
        'mt-[7px] block text-[11.5px] tabular-nums',
        error ? 'font-semibold text-destructive' : 'text-fg-muted',
      )}
    >
      {children}
    </span>
  );
}

/**
 * One part of the export (Transactions, Historical performance): a card whose
 * header is an on/off checkbox. When it is off, its fields are dimmed and out
 * of reach (`inert`), and it adds no file.
 */
export function ExportSection({
  id,
  on,
  onToggle,
  icon,
  title,
  description,
  children,
}: {
  id: string;
  on: boolean;
  onToggle: (on: boolean) => void;
  icon: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section
      className={cn(
        'rounded-lg bg-surface transition-shadow',
        on
          ? 'shadow-[inset_0_0_0_1.5px_var(--color-primary),var(--shadow-card)]'
          : 'shadow-[var(--shadow-card-inset),var(--shadow-card)]',
      )}
    >
      <div className="flex items-start gap-3 p-4 md:px-5 md:py-[18px]">
        <Checkbox
          id={id}
          checked={on}
          onCheckedChange={(v) => onToggle(v === true)}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-desc`}
          className="mt-0.5"
        />
        <label
          htmlFor={id}
          className="flex min-w-0 flex-1 cursor-pointer select-none items-start gap-3"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
            <span
              id={`${id}-title`}
              className="text-[14.5px] font-bold text-fg"
            >
              {title}
            </span>
            <span
              id={`${id}-desc`}
              className="text-[12.5px] leading-[1.5] text-fg-muted [text-wrap:pretty]"
            >
              {description}
            </span>
          </span>
          <span
            aria-hidden
            className={cn(
              'hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors md:inline-flex',
              on
                ? 'bg-primary-soft text-primary'
                : 'bg-surface-sunken text-fg-muted',
            )}
          >
            {icon}
          </span>
        </label>
      </div>
      <div
        inert={!on}
        className={cn(
          'flex flex-col gap-4 px-4 pb-4 md:px-5 md:pb-5',
          !on && 'pointer-events-none opacity-45',
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** The date-range field of a section: presets + Custom, and a hint below. */
export function ExportRangeField({
  value,
  onChange,
  hint,
  hintIsError,
}: {
  value: DateRangeValue;
  onChange: (value: DateRangeValue) => void;
  hint: string | null;
  hintIsError: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <ExportFieldLabel>{t('export.dateRange')}</ExportFieldLabel>
      <DateRangeFilter
        className="ds-daterange--fill"
        value={value}
        onChange={onChange}
        presets={[
          { value: 'all', label: t('export.presetAll') },
          { value: 'ytd', label: t('export.presetYtd') },
          { value: '1y', label: t('export.presetLast12m') },
        ]}
        labels={{
          custom: t('positions.rangeCustom'),
          customTitle: t('positions.rangeCustomTitle'),
          fromPlaceholder: t('common.startDate'),
          toPlaceholder: t('common.endDate'),
          clear: t('common.clear'),
          apply: t('common.apply'),
        }}
      />
      {hint !== null && (
        <ExportFieldHint error={hintIsError}>{hint}</ExportFieldHint>
      )}
    </div>
  );
}
