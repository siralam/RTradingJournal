import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { createRef, useRef } from 'react';
import type { ComponentRef } from 'react';
import { Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';
import {
  isRechartsTouchTarget,
  useChartTouchTooltip,
  type RechartsTouchTarget,
} from './useChartTouchTooltip';

/**
 * A touch event jsdom will accept: the hook reads `changedTouches`, `touches`,
 * `cancelable`, `preventDefault` and `stopPropagation`.
 */
function touchEvent(
  type: string,
  pageX: number,
  pageY: number,
  opts: { id?: number; touches?: number; alsoChanged?: number[] } = {},
): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  const touch = { identifier: opts.id ?? 1, pageX, pageY };
  const changed = [
    touch,
    // Further fingers changing in the same event (two landing together).
    ...(opts.alsoChanged ?? []).map((identifier) => ({
      identifier,
      pageX,
      pageY,
    })),
  ];
  Object.defineProperty(e, 'changedTouches', { value: changed });
  Object.defineProperty(e, 'touches', {
    value: new Array<unknown>(opts.touches ?? changed.length).fill(touch),
  });
  return e;
}

const DEFAULT_OFFSET = { left: 20, top: 20, width: 400, height: 200 };

/**
 * Plot area spans pages x 100..500, y 50..250 at scale 1.
 *
 * `scale` stubs the CSS scale recharts derives from `boundingRect.width /
 * offsetWidth` — and it scales the WIDTH ONLY. That asymmetry is the point:
 * recharts divides both axes by that one width-derived number, so a fixture
 * whose height scaled in step would make a (wrong) height-derived
 * implementation numerically identical to the right one, and the vertical
 * tests could not tell them apart. `.pc-canvas-inner` has a fixed pixel
 * height in production, so an unscaled height is also the realistic case.
 */
function fakeChart(scale = 1, offset: typeof DEFAULT_OFFSET = DEFAULT_OFFSET) {
  const container = document.createElement('div');
  const offsetWidth = 440;
  const offsetHeight = 240;
  container.getBoundingClientRect = () =>
    ({
      left: 80,
      top: 30,
      width: offsetWidth * scale,
      height: offsetHeight,
    }) as DOMRect;
  Object.defineProperty(container, 'offsetWidth', { value: offsetWidth });
  Object.defineProperty(container, 'offsetHeight', { value: offsetHeight });
  return {
    container,
    state: { offset },
    handleTouchMove: vi.fn(),
    handleMouseLeave: vi.fn(),
  };
}

function Host({ chart }: { chart: unknown }) {
  const chartRef = useRef<unknown>(chart);
  const setHost = useChartTouchTooltip(chartRef);
  return <div data-testid="host" ref={setHost} style={{ width: 400 }} />;
}

function renderHost(chart: unknown) {
  const view = render(<Host chart={chart} />);
  return { host: view.getByTestId('host'), view };
}

/** jsdom never really scrolls, so the page offset is stubbed. */
function setPageScroll(y: number) {
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
}

afterEach(() => {
  setPageScroll(0);
});

describe('useChartTouchTooltip', () => {
  it('leaves an in-plot touch to recharts', () => {
    const chart = fakeChart();
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 200, 150));
    host.dispatchEvent(touchEvent('touchmove', 300, 152));

    expect(chart.handleTouchMove).not.toHaveBeenCalled();
  });

  it('clamps a touch past the right edge back onto the plot', () => {
    const chart = fakeChart();
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 300, 150));
    const move = touchEvent('touchmove', 900, 150);
    const stop = vi.spyOn(move, 'stopPropagation');
    host.dispatchEvent(move);

    // The plot's right edge is page x=500 — the exact last coordinate
    // recharts still reads as "on the chart", so the card pins to the LAST
    // point rather than the one before it.
    expect(chart.handleTouchMove).toHaveBeenCalledWith({
      changedTouches: [{ pageX: 500, pageY: 150 }],
    });
    // Recharts must never see the real (out-of-plot) point — it would
    // read it as "off the chart" and hide the tooltip.
    expect(stop).toHaveBeenCalled();
  });

  it('clamps vertically too, so sliding off the top keeps the card', () => {
    const chart = fakeChart();
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 300, 150));
    host.dispatchEvent(touchEvent('touchmove', 900, 0));

    expect(chart.handleTouchMove).toHaveBeenCalledWith({
      changedTouches: [{ pageX: 500, pageY: 50 }],
    });
  });

  /**
   * Recharts derives ONE scale from the width and divides BOTH axes by it.
   * Clamping the vertical bounds through a height-derived scale instead would
   * hand back a point recharts rejects — the card would vanish exactly where
   * the hook is supposed to hold it. The fixture leaves the height unscaled
   * precisely so the two implementations give different answers here.
   */
  it('clamps both axes through the width-derived css scale', () => {
    const chart = fakeChart(1.25);
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 300, 150));
    host.dispatchEvent(touchEvent('touchmove', 9000, 0));

    // x: 80 + floor(1.25 * 420) = 605 · y: 30 + ceil(1.25 * 20) = 55
    // A height-derived scale would say 50, and recharts would reject it.
    expect(chart.handleTouchMove).toHaveBeenCalledWith({
      changedTouches: [{ pageX: 605, pageY: 55 }],
    });
  });

  /**
   * The whole no-safety-inset argument rests on rounding DIRECTION: the
   * bounds must be the last whole pixel recharts still accepts, so they round
   * inwards — ceil at the low edge, floor at the high one. Every scaled
   * offset here is fractional, which is the normal case on a real device and
   * the only input where direction is visible; with whole products, round,
   * floor, ceil and trunc all agree and prove nothing.
   */
  it('rounds the plot bounds inwards, never outwards', () => {
    // 1.1 × 13 = 14.3 · 1.1 × 415 = 456.5 · 1.1 × 4 = 4.4 · 1.1 × 207 = 227.7
    const chart = fakeChart(1.1, { left: 13, top: 4, width: 402, height: 203 });
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 300, 150));
    // Lock the axis horizontally first, so the diagonal sweeps below are read
    // as chart drags rather than page scrolls.
    host.dispatchEvent(touchEvent('touchmove', 400, 150));

    // High edges floor: x 80 + 456, y 30 + 227. Rounding would overshoot to
    // 457 / 228 — one pixel recharts reads as "off the chart".
    host.dispatchEvent(touchEvent('touchmove', 9999, 9999));
    expect(chart.handleTouchMove).toHaveBeenLastCalledWith({
      changedTouches: [{ pageX: 536, pageY: 257 }],
    });

    // Low edges ceil: x 80 + 15, y 30 + 5.
    host.dispatchEvent(touchEvent('touchmove', -9999, -9999));
    expect(chart.handleTouchMove).toHaveBeenLastCalledWith({
      changedTouches: [{ pageX: 95, pageY: 35 }],
    });
  });

  it('works on a scrolled page', () => {
    const chart = fakeChart();
    const { host } = renderHost(chart);
    // getBoundingClientRect is viewport-relative; touch coords are page ones.
    setPageScroll(400);

    host.dispatchEvent(touchEvent('touchstart', 300, 550));
    host.dispatchEvent(touchEvent('touchmove', 900, 550));

    expect(chart.handleTouchMove).toHaveBeenCalledWith({
      changedTouches: [{ pageX: 500, pageY: 550 }],
    });
  });

  it('hands control back to recharts when the finger re-enters the plot', () => {
    const chart = fakeChart();
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 300, 150));
    host.dispatchEvent(touchEvent('touchmove', 900, 150));
    expect(chart.handleTouchMove).toHaveBeenCalledTimes(1);

    const back = touchEvent('touchmove', 300, 150);
    const stop = vi.spyOn(back, 'stopPropagation');
    host.dispatchEvent(back);

    expect(chart.handleTouchMove).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
  });

  it('blocks page scrolling once the drag is horizontal', () => {
    const chart = fakeChart();
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 200, 150));
    const move = touchEvent('touchmove', 260, 154);
    host.dispatchEvent(move);

    expect(move.defaultPrevented).toBe(true);
  });

  /**
   * The lock needs a CLEARLY horizontal drag: taking the page's scroll away
   * is the intrusive choice, so an exact diagonal goes to the page. Pinned
   * because `>` vs `>=` here is a one-character, silent behaviour change.
   */
  it('gives an exact diagonal to the page, not the chart', () => {
    const chart = fakeChart();
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 200, 150));
    const move = touchEvent('touchmove', 250, 200);
    host.dispatchEvent(move);

    expect(move.defaultPrevented).toBe(false);
    host.dispatchEvent(touchEvent('touchmove', 900, 200));
    expect(chart.handleTouchMove).not.toHaveBeenCalled();
  });

  /**
   * Where the gesture COMMITS decides whether the page or the chart wins, so
   * the threshold itself is pinned: a drag at the threshold is still
   * undecided, one past it locks.
   */
  it('does not lock the axis until the drag passes the threshold', () => {
    const chart = fakeChart();
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 200, 150));
    const atThreshold = touchEvent('touchmove', 206, 150);
    host.dispatchEvent(atThreshold);
    expect(atThreshold.defaultPrevented).toBe(false);

    const past = touchEvent('touchmove', 207, 150);
    host.dispatchEvent(past);
    expect(past.defaultPrevented).toBe(true);
  });

  it('leaves a vertical drag to the page scroller', () => {
    const chart = fakeChart();
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 200, 150));
    const move = touchEvent('touchmove', 204, 230);
    host.dispatchEvent(move);

    expect(move.defaultPrevented).toBe(false);
    // …and a later sideways wander must not hijack the scroll mid-gesture.
    host.dispatchEvent(touchEvent('touchmove', 900, 400));
    expect(chart.handleTouchMove).not.toHaveBeenCalled();
  });

  it('hides the card when the finger is lifted', () => {
    const chart = fakeChart();
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 200, 150));
    host.dispatchEvent(touchEvent('touchmove', 900, 150));
    const end = touchEvent('touchend', 900, 150);
    host.dispatchEvent(end);

    expect(chart.handleMouseLeave).toHaveBeenCalled();
    // Suppresses the ghost mouse events iOS fires after a moved touch, which
    // would re-open the card straight after it was closed.
    expect(end.defaultPrevented).toBe(true);
  });

  it('hides the card when the browser cancels the touch', () => {
    const chart = fakeChart();
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 200, 150));
    host.dispatchEvent(touchEvent('touchcancel', 900, 150));

    expect(chart.handleMouseLeave).toHaveBeenCalled();
  });

  describe('multi-touch', () => {
    it('gives a pinch on the chart back to the browser', () => {
      const chart = fakeChart();
      const { host } = renderHost(chart);

      host.dispatchEvent(touchEvent('touchstart', 200, 150, { id: 1 }));
      host.dispatchEvent(touchEvent('touchmove', 900, 150, { id: 1 }));
      // A second finger landing on the chart is a zoom, not a read.
      host.dispatchEvent(
        touchEvent('touchstart', 300, 150, { id: 2, touches: 2 }),
      );
      // The card comes down rather than hanging over the zoom gesture…
      expect(chart.handleMouseLeave).toHaveBeenCalled();

      // …and no finger owns a read any more, so the chart never fights the
      // zoom. Reading resumes only after every finger has been lifted.
      chart.handleTouchMove.mockClear();
      const move = touchEvent('touchmove', 950, 400, { id: 1, touches: 2 });
      host.dispatchEvent(move);
      expect(move.defaultPrevented).toBe(false);
      expect(chart.handleTouchMove).not.toHaveBeenCalled();
    });

    it('gives up when two fingers land together', () => {
      const chart = fakeChart();
      const { host } = renderHost(chart);

      host.dispatchEvent(
        touchEvent('touchstart', 200, 150, { id: 1, alsoChanged: [2] }),
      );
      host.dispatchEvent(touchEvent('touchmove', 900, 150, { id: 1 }));

      expect(chart.handleTouchMove).not.toHaveBeenCalled();
    });

    /**
     * A thumb resting on the screen while the index finger reads the chart is
     * ordinary one-handed use — the gesture must not key on the GLOBAL touch
     * count, or the whole feature would silently switch itself off.
     */
    it('still reads with another finger already resting elsewhere', () => {
      const chart = fakeChart();
      const { host } = renderHost(chart);

      host.dispatchEvent(touchEvent('touchstart', 200, 150, { touches: 2 }));
      host.dispatchEvent(touchEvent('touchmove', 900, 150, { touches: 2 }));

      expect(chart.handleTouchMove).toHaveBeenCalledTimes(1);
    });

    /**
     * Defensive only: a touch is delivered to the element it STARTED on, and
     * a second finger starting here would already have released the gesture —
     * so an untracked finger should never reach these handlers.
     */
    it('ignores events from a finger it is not tracking', () => {
      const chart = fakeChart();
      const { host } = renderHost(chart);

      host.dispatchEvent(touchEvent('touchstart', 200, 150, { id: 1 }));
      host.dispatchEvent(touchEvent('touchmove', 900, 150, { id: 7 }));
      expect(chart.handleTouchMove).not.toHaveBeenCalled();

      host.dispatchEvent(touchEvent('touchend', 900, 150, { id: 7 }));
      expect(chart.handleMouseLeave).not.toHaveBeenCalled();
    });
  });

  it('stops listening once the chart unmounts', () => {
    const chart = fakeChart();
    const { host, view } = renderHost(chart);
    view.unmount();

    host.dispatchEvent(touchEvent('touchstart', 200, 150));
    const move = touchEvent('touchmove', 900, 150);
    host.dispatchEvent(move);

    expect(chart.handleTouchMove).not.toHaveBeenCalled();
    expect(move.defaultPrevented).toBe(false);
  });

  it('does nothing when the chart does not match the expected shape', () => {
    const { host } = renderHost({ state: {} });
    expect(() => {
      host.dispatchEvent(touchEvent('touchstart', 200, 150));
      host.dispatchEvent(touchEvent('touchmove', 900, 150));
      host.dispatchEvent(touchEvent('touchend', 900, 150));
    }).not.toThrow();
  });

  it('never takes over the scroll when the plot cannot be located', () => {
    // Passes the shape guard, but has no usable geometry.
    const chart = {
      container: null,
      state: {},
      handleTouchMove: vi.fn(),
      handleMouseLeave: vi.fn(),
    };
    const { host } = renderHost(chart);

    host.dispatchEvent(touchEvent('touchstart', 200, 150));
    const move = touchEvent('touchmove', 900, 154);
    host.dispatchEvent(move);

    expect(move.defaultPrevented).toBe(false);
    expect(chart.handleTouchMove).not.toHaveBeenCalled();
  });

  /**
   * The guard above is the whole safety net for driving Recharts' instance
   * directly. This asserts a REAL chart still satisfies it — so a Recharts
   * upgrade that renames these internals fails here instead of silently
   * turning the touch tooltip back into today's broken behaviour.
   */
  it('a real recharts LineChart satisfies the internal contract', () => {
    const ref = createRef<ComponentRef<typeof LineChart>>();
    render(
      <LineChart
        ref={ref}
        width={400}
        height={300}
        data={[
          { date: 'a', v: 1 },
          { date: 'b', v: 2 },
        ]}
      >
        <XAxis dataKey="date" />
        <YAxis />
        <Tooltip />
        <Line dataKey="v" />
      </LineChart>,
    );

    expect(isRechartsTouchTarget(ref.current)).toBe(true);
    const chart = ref.current as unknown as RechartsTouchTarget;
    expect(chart.container).toBeTruthy();
    const offset = chart.state.offset;
    expect(offset).toBeDefined();
    expect(offset!.width).toBeGreaterThan(0);
    expect(offset!.height).toBeGreaterThan(0);
  });
});
