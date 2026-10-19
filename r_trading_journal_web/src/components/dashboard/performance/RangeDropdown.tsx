import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar, ChevronDown } from 'lucide-react';
import { todayUtcDay } from '@rtj/shared';
import { CHART_TIMEFRAMES, type ChartTimeframePreset } from './chartWindow';
import type { ChartRangeState } from './usePerformanceChartState';
import { useCloseOnOutside } from './useCloseOnOutside';
import { usePopoverViewportClamp } from './usePopoverViewportClamp';

interface RangeDropdownProps {
  value: ChartRangeState;
  onChange: (value: ChartRangeState) => void;
  /** Earliest pickable custom day (portfolio inception); null → unbounded. */
  minDay: string | null;
}

/** Preset → its i18n label key + the mono hint shown on the right. */
const PRESET_LABEL_KEYS: Record<ChartTimeframePreset, string> = {
  '7D': 'dashboard.range7d',
  '1M': 'dashboard.range1m',
  '3M': 'dashboard.range3m',
  '6M': 'dashboard.range6m',
  YTD: 'dashboard.rangeYtd',
  '1Y': 'dashboard.range1y',
};

/**
 * The chart's "Range" dropdown (design `pc-trig` / `pc-pop`): a preset list
 * (7D…1Y, YTD default) plus a custom from–to section with an explicit Apply.
 * Custom drafts are local state so typing never fires onChange per keystroke.
 */
export function RangeDropdown({ value, onChange, minDay }: RangeDropdownProps) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useCloseOnOutside(wrap, open, () => setOpen(false));
  const pop = usePopoverViewportClamp(open);

  // Same Escape treatment as the Compare / by-tag pickers: close AND return
  // focus to the trigger (focus may sit on a date input inside the popover).
  const closeAndRefocus = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  const [draftFrom, setDraftFrom] = useState(value.customFrom);
  const [draftTo, setDraftTo] = useState(value.customTo);

  const maxDay = todayUtcDay();
  const draftValid =
    draftFrom !== '' &&
    draftTo !== '' &&
    draftFrom <= draftTo &&
    draftTo <= maxDay &&
    (minDay === null || draftFrom >= minDay);

  const fmtShort = (iso: string) =>
    new Intl.DateTimeFormat(i18n.language, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${iso}T00:00:00Z`));

  const triggerValue =
    value.timeframe === 'CUSTOM'
      ? `${fmtShort(value.customFrom)} – ${fmtShort(value.customTo)}`
      : t(PRESET_LABEL_KEYS[value.timeframe]);

  return (
    <div className="pc-pop-wrap" ref={wrap}>
      <button
        type="button"
        ref={trigger}
        className={`pc-trig${open ? ' is-open' : ''}`}
        onClick={() => {
          setDraftFrom(value.customFrom);
          setDraftTo(value.customTo);
          setOpen((o) => !o);
        }}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <span className="pc-trig-icon">
          <Calendar size={13} strokeWidth={2} />
        </span>
        <span className="pc-trig-label">{t('dashboard.range')}</span>
        <span className="pc-trig-value">{triggerValue}</span>
        <ChevronDown className="pc-trig-chev" size={12} strokeWidth={2.4} />
      </button>

      {open && (
        <div
          className="pc-pop"
          ref={pop}
          role="menu"
          onKeyDown={(e) => {
            if (e.key === 'Escape') closeAndRefocus();
          }}
        >
          <div className="pc-tf-list">
            {CHART_TIMEFRAMES.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`pc-tf-item${
                  value.timeframe === preset ? ' is-active' : ''
                }`}
                onClick={() => {
                  onChange({ ...value, timeframe: preset });
                  setOpen(false);
                }}
              >
                <span>{t(PRESET_LABEL_KEYS[preset])}</span>
                <span className="pc-tf-item-hint">{preset}</span>
              </button>
            ))}
          </div>
          <div className="pc-tf-custom">
            <div className="pc-tf-custom-label">
              {t('dashboard.customRange')}
            </div>
            <div className="pc-tf-custom-grid">
              <label className="pc-tf-custom-field">
                <span className="pc-tf-custom-field-label">
                  {t('dashboard.customFrom')}
                </span>
                <input
                  type="date"
                  value={draftFrom}
                  min={minDay ?? undefined}
                  max={maxDay}
                  onChange={(e) => setDraftFrom(e.target.value)}
                />
              </label>
              <label className="pc-tf-custom-field">
                <span className="pc-tf-custom-field-label">
                  {t('dashboard.customTo')}
                </span>
                <input
                  type="date"
                  value={draftTo}
                  min={minDay ?? undefined}
                  max={maxDay}
                  onChange={(e) => setDraftTo(e.target.value)}
                />
              </label>
            </div>
            <div className="pc-tf-apply-row">
              <button
                type="button"
                className="pc-tf-apply"
                disabled={!draftValid}
                onClick={() => {
                  if (!draftValid) return;
                  onChange({
                    timeframe: 'CUSTOM',
                    customFrom: draftFrom,
                    customTo: draftTo,
                  });
                  setOpen(false);
                }}
              >
                {t('dashboard.customApply')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
