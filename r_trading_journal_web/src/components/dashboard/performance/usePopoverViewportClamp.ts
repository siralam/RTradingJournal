import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Fallback gutter (px) for the space kept between the popover and the screen
 * edge. The real value is the `--pc-pop-gutter` custom property on the
 * popover, so the CSS `max-width` ceiling and this clamp cannot drift apart;
 * this constant only covers a popover that has not been styled yet.
 */
const FALLBACK_GUTTER = 12;

const clampTo = (v: number, lo: number, hi: number) =>
  Math.min(Math.max(v, lo), hi);

/**
 * A custom property computes to an unresolved token stream, not a length, so
 * `getPropertyValue` hands back whatever was typed — `0.75rem` would
 * `parseFloat` to a perfectly finite 0.75 and silently become three quarters
 * of ONE pixel. Only an explicit px value is accepted; anything else falls
 * back rather than quietly mis-clamping.
 */
const PX_VALUE = /^\s*(\d*\.?\d+)px\s*$/;

function gutterOf(pop: HTMLElement): number {
  const raw = getComputedStyle(pop).getPropertyValue('--pc-pop-gutter');
  const declared = PX_VALUE.exec(raw);
  return declared ? Number(declared[1]) : FALLBACK_GUTTER;
}

/**
 * The part of the layout viewport the user can actually see, in the same
 * coordinates `getBoundingClientRect()` reports. They differ once the page is
 * pinch-zoomed: the visual viewport is then a smaller window scrolled around
 * inside the layout viewport. `clientWidth` (not `innerWidth`) because
 * `innerWidth` counts the scrollbar as usable space.
 *
 * Note this is a NARROWER band than the CSS `max-width` ceiling, which is
 * `100vw`-based: that counts a classic scrollbar and ignores pinch-zoom. The
 * two share the gutter VALUE, not the viewport they measure — the ceiling is
 * a coarse "never absurdly wide" guard, this is the accurate one.
 */
function visibleBand(): { left: number; width: number } {
  const vv = window.visualViewport;
  if (vv) return { left: vv.offsetLeft, width: vv.width };
  return { left: 0, width: document.documentElement.clientWidth };
}

/**
 * Keep a `.pc-pop` popover inside the viewport.
 *
 * The popovers are CSS-anchored `right: 0` under their trigger, which has no
 * idea how wide the screen is: on a phone a 240–320px panel anchored to a
 * trigger near the left edge grows straight off the left side of the screen.
 * This measures the popover once it is open and, only when it would overflow,
 * slides it back by adjusting its `right` offset.
 *
 * `right` (not `transform`) because `.pc-pop`'s open animation animates
 * `transform`, and a running CSS animation overrides an inline transform.
 * Adjusting the SAME edge the CSS already anchors — rather than switching to
 * `left` — keeps the correction independent of the wrapper's own box: a
 * border or padding added to `.pc-pop-wrap` later cannot skew it.
 *
 * Returns the ref to put on the popover element.
 */
export function usePopoverViewportClamp(
  open: boolean,
): RefObject<HTMLDivElement | null> {
  const popRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;

    const apply = () => {
      const pop = popRef.current;
      if (!pop) return;

      // Measure from the CSS default position, so every pass re-decides from
      // scratch instead of compounding the previous correction — that is what
      // un-clamps the popover again when the viewport grows.
      pop.style.right = '';
      const rect = pop.getBoundingClientRect();
      // Not laid out yet (or jsdom) — nothing meaningful to clamp.
      if (rect.width === 0) return;

      const gutter = gutterOf(pop);
      const view = visibleBand();
      // A popover wider than the usable width can only start at the gutter;
      // `Math.max` keeps `maxLeft` from dropping below it in that case.
      const minLeft = view.left + gutter;
      const maxLeft = Math.max(
        view.left + view.width - gutter - rect.width,
        minLeft,
      );
      const shift = clampTo(rect.left, minLeft, maxLeft) - rect.left;
      if (Math.abs(shift) < 0.5) return;

      // Moving the panel right by `shift` means pulling its right edge the
      // same distance away from the anchor.
      pop.style.right = `${-shift}px`;
    };

    apply();
    // The panel's own width can change after open — a late web-font swap, a
    // longer translated label — without any viewport event firing.
    const observer = new ResizeObserver(apply);
    if (popRef.current) observer.observe(popRef.current);
    window.addEventListener('resize', apply);
    window.addEventListener('orientationchange', apply);
    // Pinch-zoom moves and resizes the visible band without firing `resize`.
    window.visualViewport?.addEventListener('resize', apply);
    window.visualViewport?.addEventListener('scroll', apply);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', apply);
      window.removeEventListener('orientationchange', apply);
      window.visualViewport?.removeEventListener('resize', apply);
      window.visualViewport?.removeEventListener('scroll', apply);
    };
  }, [open]);

  return popRef;
}
