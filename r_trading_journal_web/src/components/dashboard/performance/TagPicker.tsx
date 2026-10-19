import { useId, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Tag as TagIcon } from 'lucide-react';
import type { Tag } from '../../../types';
import { useCloseOnOutside } from './useCloseOnOutside';
import { useListboxNav } from './useListboxNav';
import { usePopoverViewportClamp } from './usePopoverViewportClamp';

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
 * shell (shared `.pc-trig` / `.pc-pop` / `.pc-bm-*` styles + the same
 * `useListboxNav` keyboard handling); the only extra is the per-tag colour
 * dot. Option index 0 is the whole-portfolio reset row; tag i sits at i + 1.
 */
export function TagPicker({ tags, selected, onChange }: TagPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const listId = useId();
  useCloseOnOutside(wrap, open, () => setOpen(false));
  const pop = usePopoverViewportClamp(open);

  const activeTag = selected
    ? tags.find((tg) => tg.id === selected)
    : undefined;
  const valueLabel = activeTag ? activeTag.name : t('dashboard.tagAll');

  // Picking closes the popover, so focus must come home to the trigger —
  // otherwise it falls to <body> when the focused option unmounts.
  const pick = (tagId: string | null) => {
    onChange(tagId);
    setOpen(false);
    trigger.current?.focus();
  };

  const selectedTagIndex = selected
    ? tags.findIndex((tg) => tg.id === selected)
    : -1;
  const { getOptionProps } = useListboxNav({
    open,
    count: tags.length + 1,
    // A stale selected id (findIndex -1) lands on the whole-portfolio row.
    initialIndex: selectedTagIndex === -1 ? 0 : selectedTagIndex + 1,
    onActivate: (i) => pick(i === 0 ? null : tags[i - 1].id),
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
        className={`pc-trig${open ? ' is-open' : ''}${
          selected ? ' is-active' : ''
        }`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
      >
        <span className="pc-trig-icon">
          <TagIcon size={13} strokeWidth={2.4} />
        </span>
        <span className="pc-trig-label">{t('dashboard.byTag')}</span>
        <span className="pc-trig-value pc-trig-value-tag">{valueLabel}</span>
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
              {t('dashboard.tagPickTitle')}
            </div>
          </div>
          {/* The listbox is the option list only — the title (and the no-tags
              hint below) stay outside so every child is an option. */}
          <div
            className="pc-bm-list"
            id={listId}
            role="listbox"
            aria-labelledby={titleId}
          >
            {/* Whole-portfolio reset row (clears the tag filter). */}
            <div
              className={`pc-bm-item${selected === null ? ' is-on' : ''}`}
              onClick={() => pick(null)}
              role="option"
              aria-selected={selected === null}
              {...getOptionProps(0)}
            >
              <span className="pc-bm-cb">
                {selected === null && <Check size={12} strokeWidth={3} />}
              </span>
              <div className="pc-bm-meta">
                <div className="pc-bm-ticker">{t('dashboard.tagNone')}</div>
              </div>
            </div>

            {tags.map((tg, i) => {
              const on = tg.id === selected;
              return (
                <div
                  key={tg.id}
                  className={`pc-bm-item${on ? ' is-on' : ''}`}
                  style={{ '--_swatch': tg.color } as CSSProperties}
                  onClick={() => pick(tg.id)}
                  role="option"
                  aria-selected={on}
                  {...getOptionProps(i + 1)}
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
            })}
          </div>
          {tags.length === 0 && (
            <div className="pc-tag-empty">{t('dashboard.tagEmpty')}</div>
          )}
        </div>
      )}
    </div>
  );
}
