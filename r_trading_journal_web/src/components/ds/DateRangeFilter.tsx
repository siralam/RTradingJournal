import { useEffect, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import { format, parse } from 'date-fns';
import { cn } from '@/components/ds-primitives/utils';
import { DateTimePicker } from '@/components/ds-primitives/date-time-picker';
import { Segmented } from './Segmented';

export type DateRangePreset = 'all' | 'ytd' | '7d' | '30d' | '1y' | 'custom';

export interface DateRangeValue {
  preset: DateRangePreset;
  /** Only meaningful when preset === 'custom'. ISO yyyy-mm-dd, '' = unset. */
  custom: { from: string; to: string };
}

export interface DateRangePresetOption {
  value: Exclude<DateRangePreset, 'custom'>;
  label: string;
}

interface DateRangeFilterProps {
  value: DateRangeValue;
  onChange: (value: DateRangeValue) => void;
  /** The preset buttons (e.g. All / YTD / 7D / 30D / 1Y). */
  presets: DateRangePresetOption[];
  /** All visible copy — passed in so the DS layer stays i18n-agnostic. */
  labels: {
    /** Optional leading tag (e.g. "Closed"). Hidden in compact mode. */
    rangeLabel?: string;
    custom: string;
    customTitle: string;
    /** Empty-field hints for the from / to date pickers. */
    fromPlaceholder: string;
    toPlaceholder: string;
    clear: string;
    apply: string;
  };
  /** Compact mode drops the leading label and lets the control flex-fill. */
  compact?: boolean;
  className?: string;
}

const ISO = 'yyyy-MM-dd';
const toDate = (iso: string): Date | null =>
  iso ? parse(iso, ISO, new Date()) : null;
const fmtShort = (iso: string): string =>
  iso ? format(parse(iso, ISO, new Date()), 'MMM d') : '';

/**
 * Date-range filter: a preset window picker (reusing the compact Segmented)
 * plus a "Custom" trigger that opens a from/to popover. A single segmented
 * control can't host a free range, so Custom lives alongside the presets. The
 * from/to fields are the shared DateTimePicker (same calendar the dialogs use).
 *
 * Presentation-only: it emits the chosen preset / custom span (ISO yyyy-mm-dd);
 * the consumer owns what each window means.
 */
export function DateRangeFilter({
  value,
  onChange,
  presets,
  labels,
  compact = false,
  className,
}: DateRangeFilterProps) {
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState<Date | null>(
    toDate(value.custom.from),
  );
  const [draftTo, setDraftTo] = useState<Date | null>(toDate(value.custom.to));
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Element | null;
      // The DateTimePicker calendars are portalled out of `ref`; a click on a
      // calendar day must NOT close this popover.
      if (target?.closest('[data-slot="popover-content"]')) return;
      if (ref.current && !ref.current.contains(target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const customActive =
    value.preset === 'custom' && !!value.custom.from && !!value.custom.to;

  const apply = () => {
    if (!draftFrom || !draftTo) return;
    const inOrder = draftFrom.getTime() <= draftTo.getTime();
    onChange({
      preset: 'custom',
      custom: {
        from: format(inOrder ? draftFrom : draftTo, ISO),
        to: format(inOrder ? draftTo : draftFrom, ISO),
      },
    });
    setOpen(false);
  };

  const clear = () => {
    setDraftFrom(null);
    setDraftTo(null);
    onChange({ preset: 'all', custom: { from: '', to: '' } });
    setOpen(false);
  };

  return (
    <div className={cn('ds-daterange', className)} ref={ref}>
      {!compact && labels.rangeLabel && (
        <span className="ds-daterange-label">{labels.rangeLabel}</span>
      )}
      <Segmented<DateRangePreset>
        compact
        className={compact ? 'flex-1' : undefined}
        options={presets}
        value={value.preset}
        onChange={(preset) => onChange({ preset, custom: value.custom })}
        aria-label={labels.customTitle}
      />
      <button
        type="button"
        className="ds-custom-btn"
        data-active={customActive ? 'true' : 'false'}
        onClick={() => {
          setDraftFrom(toDate(value.custom.from));
          setDraftTo(toDate(value.custom.to));
          setOpen((v) => !v);
        }}
      >
        <Calendar className="h-3.5 w-3.5" />
        {customActive
          ? `${fmtShort(value.custom.from)} – ${fmtShort(value.custom.to)}`
          : labels.custom}
      </button>
      {open && (
        <div className="ds-rangepop">
          <div className="ds-rangepop-title">{labels.customTitle}</div>
          <div className="ds-rangepop-field">
            <DateTimePicker
              value={draftFrom}
              onChange={setDraftFrom}
              placeholder={labels.fromPlaceholder}
            />
          </div>
          <div className="ds-rangepop-field">
            <DateTimePicker
              value={draftTo}
              onChange={setDraftTo}
              placeholder={labels.toPlaceholder}
            />
          </div>
          <div className="ds-rangepop-actions">
            <button type="button" className="ds-rangepop-clear" onClick={clear}>
              {labels.clear}
            </button>
            <button
              type="button"
              className="ds-rangepop-apply"
              onClick={apply}
              disabled={!draftFrom || !draftTo}
            >
              {labels.apply}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
