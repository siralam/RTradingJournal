import { useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Tag as TagIcon } from 'lucide-react';
import type { Tag } from '../../../types';
import { useCloseOnOutside } from './useCloseOnOutside';

interface TagPickerProps {
  tags: readonly Tag[];
  /** Selected tag id, or null for the whole portfolio. */
  selected: string | null;
  onChange: (tagId: string | null) => void;
}

/**
 * The chart's "compare by tag" SINGLE-select. Picking a tag replaces the
 * portfolio line with that tag's basket time-weighted return; "Whole
 * portfolio" clears it back. Mirrors `BenchmarkPicker`'s trigger + popover
 * shell (shared `.pc-trig` / `.pc-pop` / `.pc-bm-*` styles); the only extra is
 * the per-tag colour dot.
 */
export function TagPicker({ tags, selected, onChange }: TagPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useCloseOnOutside(wrap, open, () => setOpen(false));

  const activeTag = selected
    ? tags.find((tg) => tg.id === selected)
    : undefined;
  const valueLabel = activeTag ? activeTag.name : t('dashboard.tagAll');

  const pick = (tagId: string | null) => {
    onChange(tagId);
    setOpen(false);
  };

  return (
    <div className="pc-pop-wrap" ref={wrap}>
      <button
        type="button"
        className={`pc-trig${open ? ' is-open' : ''}${
          selected ? ' is-active' : ''
        }`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        <span className="pc-trig-icon">
          <TagIcon size={13} strokeWidth={2.4} />
        </span>
        <span className="pc-trig-label">{t('dashboard.byTag')}</span>
        <span className="pc-trig-value pc-trig-value-tag">{valueLabel}</span>
        <ChevronDown className="pc-trig-chev" size={12} strokeWidth={2.4} />
      </button>

      {open && (
        <div className="pc-pop pc-bm-pop" role="listbox">
          <div className="pc-bm-head">
            <div className="pc-bm-title">{t('dashboard.tagPickTitle')}</div>
          </div>
          <div className="pc-bm-list">
            {/* Whole-portfolio reset row (clears the tag filter). */}
            <div
              className={`pc-bm-item${selected === null ? ' is-on' : ''}`}
              onClick={() => pick(null)}
              role="option"
              aria-selected={selected === null}
            >
              <span className="pc-bm-cb">
                {selected === null && <Check size={12} strokeWidth={3} />}
              </span>
              <div className="pc-bm-meta">
                <div className="pc-bm-ticker">{t('dashboard.tagNone')}</div>
              </div>
            </div>

            {tags.length === 0 ? (
              <div className="pc-tag-empty">{t('dashboard.tagEmpty')}</div>
            ) : (
              tags.map((tg) => {
                const on = tg.id === selected;
                return (
                  <div
                    key={tg.id}
                    className={`pc-bm-item${on ? ' is-on' : ''}`}
                    style={{ '--_swatch': tg.color } as CSSProperties}
                    onClick={() => pick(tg.id)}
                    role="option"
                    aria-selected={on}
                  >
                    <span className="pc-bm-cb">
                      {on && <Check size={12} strokeWidth={3} />}
                    </span>
                    <span
                      className="pc-tag-swatch"
                      style={{ background: tg.color }}
                    />
                    <div className="pc-bm-meta">
                      <div className="pc-bm-ticker">{tg.name}</div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
