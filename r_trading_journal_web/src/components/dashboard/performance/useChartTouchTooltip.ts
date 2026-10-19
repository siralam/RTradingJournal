import { useEffect, useState, type RefObject } from 'react';

/** Movement (px) before a drag is committed to "reading the chart" or "scrolling the page". */
const AXIS_LOCK_THRESHOLD = 6;

interface TouchPoint {
  pageX: number;
  pageY: number;
}

/**
 * The narrow slice of the Recharts chart instance this hook drives.
 *
 * Recharts 2.x offers no way to clamp or control the tooltip from props, so
 * the hook calls the instance directly. The contract is checked in two
 * places, deliberately: `isRechartsTouchTarget` covers the CALL surface (the
 * methods must exist before we invoke them), while the GEOMETRY — `container`
 * and `state.offset` — is validated per move by `plotPageRect`, which is
 * where it is read and which returns `null` when it is not there. Either way
 * a Recharts upgrade that renames something disables the hook and leaves
 * touch at today's behaviour instead of throwing; the contract test asserts a
 * real LineChart still satisfies BOTH halves, so such an upgrade fails a test
 * rather than silently shipping.
 */
export interface RechartsTouchTarget {
  container: HTMLElement | null;
  state: {
    offset?: { left: number; top: number; width: number; height: number };
  };
  handleTouchMove: (event: { changedTouches: TouchPoint[] }) => void;
  handleMouseLeave: (event?: unknown) => void;
}

export function isRechartsTouchTarget(
  chart: unknown,
): chart is RechartsTouchTarget {
  if (typeof chart !== 'object' || chart === null) return false;
  const c = chart as Partial<RechartsTouchTarget>;
  return (
    typeof c.handleTouchMove === 'function' &&
    typeof c.handleMouseLeave === 'function' &&
    typeof c.state === 'object' &&
    c.state !== null
  );
}

/** The inclusive page-coordinate bounds of the plot area. */
interface PageRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The plot area (inside the axes) in PAGE coordinates — the same space
 * Recharts' own hit test works in, since it compares `touch.pageX` against
 * the container's page offset plus `state.offset`.
 *
 * The edges are the LAST page coordinates Recharts still accepts, worked out
 * in its own terms rather than trimmed by a safety inset: it rounds the
 * offset-relative coordinate to a whole pixel and then divides by ONE
 * width-derived CSS scale — `getMouseInfo` computes
 * `boundingRect.width / offsetWidth` and `inRange` divides BOTH axes by it —
 * so the bounds are whole pixels floored/ceiled through that same scale on
 * both axes. A blunt 1px inset would be wrong here: a year-long daily series
 * packs its points about 1px apart, so one pixel of slack means the card pins
 * to YESTERDAY when the finger runs off the right edge.
 */
function plotPageRect(chart: RechartsTouchTarget): PageRect | null {
  const el = chart.container;
  const offset = chart.state.offset;
  if (!el || !offset || offset.width <= 0 || offset.height <= 0) return null;
  const box = el.getBoundingClientRect();
  // Parity with Recharts' own `width / offsetWidth || 1`: a 0, NaN or
  // infinite ratio (a collapsed or hidden ancestor) falls back to the
  // identity scale. Not an invented default — 1 IS the unscaled value.
  const ratio = box.width / el.offsetWidth;
  const scale = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  // The `<html>` border terms are Recharts' own (`getOffset`); zero in this
  // app, kept so the two formulas stay bit-for-bit identical.
  const root = document.documentElement;
  const pageLeft = box.left + window.scrollX - root.clientLeft;
  const pageTop = box.top + window.scrollY - root.clientTop;
  return {
    left: pageLeft + Math.ceil(scale * offset.left),
    right: pageLeft + Math.floor(scale * (offset.left + offset.width)),
    top: pageTop + Math.ceil(scale * offset.top),
    bottom: pageTop + Math.floor(scale * (offset.top + offset.height)),
  };
}

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(Math.max(v, lo), hi);

/** The one finger that owns the current read, and where it started. */
interface Gesture {
  id: number;
  startX: number;
  startY: number;
  mode: 'undecided' | 'chart' | 'scroll';
}

const findTouch = (list: TouchList, id: number): Touch | null => {
  for (let i = 0; i < list.length; i++) {
    if (list[i].identifier === id) return list[i];
  }
  return null;
};

/**
 * Make the chart's touch tooltip behave the way a finger expects.
 *
 * Recharts hides the tooltip the moment the touch point leaves the plot
 * rectangle, so sweeping to the right edge to read "today" loses the card
 * exactly when it reaches the last point. This hook intercepts `touchmove` in
 * the CAPTURE phase and, for a point outside the plot, keeps the event away
 * from Recharts and feeds it the point clamped to the plot edge instead — so
 * the card stays on the nearest data point until the finger is lifted.
 *
 * It also locks the axis: once a drag is clearly horizontal it is a chart
 * read, and page scrolling is blocked for the rest of the gesture; anything
 * else is left alone so the chart never traps the page.
 *
 * Exactly ONE finger owns a read. A second finger on the chart (a pinch to
 * zoom) abandons the gesture and hands the whole thing back to the browser,
 * and every touch is matched by `Touch.identifier` — otherwise lifting the
 * second finger would end the first finger's read while it is still down.
 *
 * Lifting the finger (or a cancelled touch) hides the card.
 *
 * Returns a ref callback for the element wrapping the chart. It is a callback
 * ref held in state, not a plain ref: that element only mounts once the data
 * has loaded, and an effect reading a plain ref would run (and find nothing)
 * while the skeleton is still showing.
 */
export function useChartTouchTooltip(
  chartRef: RefObject<unknown>,
): (node: HTMLElement | null) => void {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!host) return;

    let gesture: Gesture | null = null;

    const chartOrNull = (): RechartsTouchTarget | null =>
      isRechartsTouchTarget(chartRef.current) ? chartRef.current : null;

    /** End the read and take the card down with it. */
    const release = () => {
      gesture = null;
      chartOrNull()?.handleMouseLeave();
    };

    const onTouchStart = (e: TouchEvent) => {
      // A second finger ON THE CHART while a read is running means a pinch,
      // not a read: drop the gesture so the browser keeps its zoom, and do
      // not leave a stale card behind. The abandoned read is not resumed —
      // a pinch and a read are different intentions, and guessing which one
      // a half-finished gesture became would be worse. A LATER finger may
      // still start a fresh read (the condition is "no read in progress",
      // not "no fingers down"), which is the right behaviour: that finger
      // made a new, deliberate contact with the chart.
      //
      // Deliberately NOT keyed on the global `touches.length`: a thumb
      // resting elsewhere on the page (common one-handed) is not a pinch on
      // the chart, and must not silently disable reading.
      if (gesture) {
        release();
        return;
      }
      // Two fingers landing together, though, is a pinch from the start.
      // Residual: `changedTouches` is not scoped to this element, so a finger
      // landing here in the SAME event as an unrelated finger elsewhere is
      // also refused. Rare, and it costs one gesture, not a stuck state.
      if (e.changedTouches.length > 1) return;
      const touch = e.changedTouches[0];
      if (!touch) return;
      gesture = {
        id: touch.identifier,
        startX: touch.pageX,
        startY: touch.pageY,
        mode: 'undecided',
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const chart = chartOrNull();
      if (!chart || !gesture) return;
      // Only the finger that started the read drives it.
      const touch = findTouch(e.changedTouches, gesture.id);
      if (!touch) return;

      if (gesture.mode === 'undecided') {
        const dx = Math.abs(touch.pageX - gesture.startX);
        const dy = Math.abs(touch.pageY - gesture.startY);
        if (Math.max(dx, dy) > AXIS_LOCK_THRESHOLD) {
          // A tie goes to the page: taking over the scroll is the intrusive
          // choice, so it needs a clearly horizontal drag to earn it.
          gesture.mode = dx > dy ? 'chart' : 'scroll';
        }
      }
      // The page is scrolling — the chart must not fight it.
      if (gesture.mode === 'scroll') return;

      const rect = plotPageRect(chart);
      // Measured before `preventDefault`: if the chart cannot tell us where
      // its plot is, the gesture is not ours to take over.
      if (!rect) return;

      // Reading the chart: the finger owns the gesture, not the scroller.
      if (gesture.mode === 'chart' && e.cancelable) e.preventDefault();

      const pageX = clamp(touch.pageX, rect.left, rect.right);
      const pageY = clamp(touch.pageY, rect.top, rect.bottom);
      // Inside the plot: Recharts' own handler is already correct.
      if (pageX === touch.pageX && pageY === touch.pageY) return;

      // Outside: keep the real (out-of-range) point away from Recharts — it
      // would read it as "no longer on the chart" and hide the card. This
      // stops the native event for every ancestor too, not just Recharts:
      // nothing between the chart and the React root handles touch today.
      e.stopPropagation();
      chart.handleTouchMove({ changedTouches: [{ pageX, pageY }] });
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!gesture) return;
      // Defensive: a touch is always delivered to the element it STARTED on,
      // and a second finger starting here would already have released the
      // gesture — so this should not fire for an untracked finger. If it
      // ever does, the running read is not the one that ended.
      if (!findTouch(e.changedTouches, gesture.id)) return;
      // Suppress the ghost mouse events iOS synthesises after a touch that
      // moved, which would otherwise re-open the card we are closing.
      if (gesture.mode === 'chart' && e.cancelable) e.preventDefault();
      release();
    };

    // A cancelled touch ends the read whatever it carries: the browser took
    // the gesture (a system swipe, a zoom), and the card must not be left
    // pinned by a finger that is no longer being tracked.
    const onTouchCancel = () => {
      if (gesture) release();
    };

    host.addEventListener('touchstart', onTouchStart, { capture: true });
    host.addEventListener('touchmove', onTouchMove, {
      capture: true,
      passive: false,
    });
    host.addEventListener('touchend', onTouchEnd, {
      capture: true,
      passive: false,
    });
    host.addEventListener('touchcancel', onTouchCancel, { capture: true });
    return () => {
      host.removeEventListener('touchstart', onTouchStart, { capture: true });
      host.removeEventListener('touchmove', onTouchMove, { capture: true });
      host.removeEventListener('touchend', onTouchEnd, { capture: true });
      host.removeEventListener('touchcancel', onTouchCancel, {
        capture: true,
      });
    };
  }, [host, chartRef]);

  return setHost;
}
