import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Plus } from 'lucide-react';
import {
  BENCHMARK_CATALOG,
  BENCHMARK_SLOT_COLORS,
  MAX_BENCHMARKS,
} from './benchmarkCatalog';
import { useCloseOnOutside } from './useCloseOnOutside';
import { useListboxNav } from './useListboxNav';
import { usePopoverViewportClamp } from './usePopoverViewportClamp';

interface BenchmarkPickerProps {
  /** Selected symbols in selection order (order = slot color). */
  selected: readonly string[];
  onChange: (selected: string[]) => void;
}

/**
 * The chart's "Compare" multi-select (design `pc-bm-pop`): the curated
 * 9-symbol whitelist with friendly name + kind badge, max 3 picks. A
 * selected entry's checkbox takes its slot color; unselected entries grey
 * out at the cap. Keyboard: `useListboxNav` roving focus over the options;
 * Escape closes and returns focus to the trigger.
 */
export function BenchmarkPicker({ selected, onChange }: BenchmarkPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const listId = useId();
  useCloseOnOutside(wrap, open, () => setOpen(false));
  const pop = usePopoverViewportClamp(open);

  const atMax = selected.length >= MAX_BENCHMARKS;

  const toggle = (symbol: string) => {
    if (selected.includes(symbol)) {
      onChange(selected.filter((s) => s !== symbol));
    } else if (!atMax) {
      onChange([...selected, symbol]);
    }
  };

  const firstSelected = BENCHMARK_CATALOG.findIndex((entry) =>
    selected.includes(entry.symbol),
  );
  const { getOptionProps } = useListboxNav({
    open,
    count: BENCHMARK_CATALOG.length,
    initialIndex: firstSelected === -1 ? 0 : firstSelected,
    isDisabled: (i) => !selected.includes(BENCHMARK_CATALOG[i].symbol) && atMax,
    onActivate: (i) => toggle(BENCHMARK_CATALOG[i].symbol),
  });

  const closeAndRefocus = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    <div className="pc-pop-wrap" ref={wrap}>
      <button
        type="button"
        ref={trigger}
        className={`pc-trig${open ? ' is-open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
      >
        <span className="pc-trig-icon">
          <Plus size={13} strokeWidth={2.4} />
        </span>
        <span className="pc-trig-label">{t('dashboard.compare')}</span>
        <span className="pc-trig-value">
          {selected.length} / {MAX_BENCHMARKS}
        </span>
        <ChevronDown className="pc-trig-chev" size={12} strokeWidth={2.4} />
      </button>

      {open && (
        <div
          className="pc-pop pc-bm-pop"
          ref={pop}
          onKeyDown={(e) => {
            if (e.key === 'Escape') closeAndRefocus();
          }}
        >
          <div className="pc-bm-head">
            <div className="pc-bm-title" id={titleId}>
              {t('dashboard.compareAgainst')}
            </div>
            <div className={`pc-bm-counter${atMax ? ' is-max' : ''}`}>
              {selected.length} / {MAX_BENCHMARKS}
            </div>
          </div>
          {/* The listbox is the option list only — head/foot stay outside so
              every child of the listbox is an option. */}
          <div
            className="pc-bm-list"
            id={listId}
            role="listbox"
            aria-multiselectable
            aria-labelledby={titleId}
          >
            {BENCHMARK_CATALOG.map((entry, i) => {
              const on = selected.includes(entry.symbol);
              const slot = selected.indexOf(entry.symbol);
              const disabled = !on && atMax;
              return (
                <div
                  key={entry.symbol}
                  className={`pc-bm-item${on ? ' is-on' : ''}${
                    disabled ? ' is-disabled' : ''
                  }`}
                  style={
                    on
                      ? ({
                          '--_swatch': BENCHMARK_SLOT_COLORS[slot],
                        } as React.CSSProperties)
                      : undefined
                  }
                  onClick={() => !disabled && toggle(entry.symbol)}
                  role="option"
                  aria-selected={on}
                  aria-disabled={disabled || undefined}
                  {...getOptionProps(i)}
                >
                  <span className="pc-bm-cb">
                    {on && <Check size={12} strokeWidth={3} />}
                  </span>
                  <div className="pc-bm-meta">
                    <div className="pc-bm-ticker">{entry.symbol}</div>
                    <div className="pc-bm-name">{t(entry.nameKey)}</div>
                  </div>
                  <div className="pc-bm-kind">
                    {t(`dashboard.benchKind.${entry.kind}`)}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="pc-bm-foot">
            <span>{t('dashboard.pickUpTo', { max: MAX_BENCHMARKS })}</span>
            <button
              type="button"
              className="pc-bm-clear"
              onClick={() => onChange([])}
              disabled={selected.length === 0}
            >
              {t('dashboard.compareClear')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
