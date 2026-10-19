import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';

interface ListboxNavOptions {
  open: boolean;
  /** Total option count (enabled + disabled). */
  count: number;
  /** Option that receives roving focus when the popover opens. */
  initialIndex: number;
  /** Disabled options are skipped by keyboard navigation. */
  isDisabled?: (index: number) => boolean;
  /** Enter / Space on the focused option. */
  onActivate: (index: number) => void;
}

/**
 * Roving-tabindex keyboard support for the chart popovers' hand-rolled
 * `role="option"` divs (the APG listbox pattern): ArrowUp/ArrowDown move
 * focus among enabled options, Home/End jump to the edges, Enter/Space
 * activate. Closing (Escape, outside click) and trigger focus restore stay
 * the caller's job — `useCloseOnOutside` plus a container-level Escape
 * handler — so this hook owns only in-list navigation.
 */
export function useListboxNav({
  open,
  count,
  initialIndex,
  isDisabled,
  onActivate,
}: ListboxNavOptions) {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLElement | null)[]>([]);
  const wasOpen = useRef(false);

  const enabled = (i: number) => !(isDisabled?.(i) ?? false);

  // Move roving focus into the list when the popover opens. The was-open guard
  // keeps re-renders while open (e.g. a selection toggle changing
  // `initialIndex`) from yanking focus back to the initial option.
  useEffect(() => {
    if (open && !wasOpen.current && count > 0) {
      const idx = Math.min(Math.max(initialIndex, 0), count - 1);
      setActive(idx);
      refs.current[idx]?.focus();
    }
    wasOpen.current = open;
  }, [open, count, initialIndex]);

  const focusIndex = (i: number) => {
    setActive(i);
    refs.current[i]?.focus();
  };

  /** Next enabled index walking from `from` in `dir`, or null at the edge. */
  const step = (from: number, dir: 1 | -1): number | null => {
    for (let i = from + dir; i >= 0 && i < count; i += dir) {
      if (enabled(i)) return i;
    }
    return null;
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLElement>, index: number) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (enabled(index)) onActivate(index);
      return;
    }
    let target: number | null;
    switch (e.key) {
      case 'ArrowDown':
        target = step(index, 1);
        break;
      case 'ArrowUp':
        target = step(index, -1);
        break;
      case 'Home':
        target = enabled(0) ? 0 : step(0, 1);
        break;
      case 'End':
        target = enabled(count - 1) ? count - 1 : step(count - 1, -1);
        break;
      default:
        return;
    }
    // Swallow the navigation key even with no move (at an edge) so the
    // scrollable list / page never scrolls underneath the popover.
    e.preventDefault();
    if (target !== null) focusIndex(target);
  };

  // Clamp so a shrinking option list can never leave the list untabbable
  // (no option would match a stale out-of-range active index).
  const activeIndex = Math.min(active, count - 1);

  const getOptionProps = (index: number) => ({
    ref: (el: HTMLElement | null) => {
      refs.current[index] = el;
    },
    tabIndex: index === activeIndex ? 0 : -1,
    // Click also focuses the option (divs with tabIndex focus on mousedown);
    // syncing here keeps the roving tabindex on whatever was last focused.
    onFocus: () => setActive(index),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => handleKeyDown(e, index),
  });

  return { getOptionProps };
}
