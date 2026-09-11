import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { usePopoverViewportClamp } from './usePopoverViewportClamp';

/**
 * jsdom lays nothing out, so the popover's box is stubbed. `popLeft` is where
 * CSS `right: 0` would put it before any clamping.
 */
let popBox = { left: 0, width: 0 };
const realRect = Element.prototype.getBoundingClientRect;
const realStyle = window.getComputedStyle;

/** The gutter the hook must read off the element, not off a constant. */
let cssGutter = '12px';

beforeEach(() => {
  document.documentElement.style.width = '';
  Object.defineProperty(document.documentElement, 'clientWidth', {
    value: 390,
    configurable: true,
  });
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const el = this as HTMLElement;
    if (el.dataset.testid !== 'pop') return realRect.call(this);
    // Model the LAYOUT, not just a box: `popBox.left` is where the panel sits
    // with the CSS default `right: 0`, and an inline `right` moves it. A
    // position-blind stub would let the hook measure its own previous
    // correction and still look right, hiding a compounding bug.
    const shifted = popBox.left - parseFloat(el.style.right || '0');
    return {
      left: shifted,
      width: popBox.width,
      right: shifted + popBox.width,
      top: 0,
      bottom: 0,
      height: 0,
    } as DOMRect;
  };
  window.getComputedStyle = ((el: Element) => {
    const real = realStyle(el);
    return {
      ...real,
      getPropertyValue: (prop: string) =>
        prop === '--pc-pop-gutter' ? cssGutter : real.getPropertyValue(prop),
    } as CSSStyleDeclaration;
  }) as typeof window.getComputedStyle;
});

afterEach(() => {
  Element.prototype.getBoundingClientRect = realRect;
  window.getComputedStyle = realStyle;
  cssGutter = '12px';
});

function Harness({ open = true }: { open?: boolean }) {
  const pop = usePopoverViewportClamp(open);
  // The real components mount the panel only while open — the closed state
  // must therefore be exercised with nothing to measure.
  return (
    <div data-testid="wrap">{open && <div data-testid="pop" ref={pop} />}</div>
  );
}

function renderPop(popLeft: number, popWidth: number) {
  popBox = { left: popLeft, width: popWidth };
  return render(<Harness />);
}

const pop = (view: ReturnType<typeof render>) =>
  view.getByTestId('pop') as HTMLElement;

describe('usePopoverViewportClamp', () => {
  it('slides a popover that overflows the left edge back on screen', () => {
    // A 320px right-aligned panel that starts at -40 needs to move +52…
    const view = renderPop(-40, 320);
    // …which means pulling its right edge 52px away from the anchor.
    expect(pop(view).style.right).toBe('-52px');
  });

  it('slides a popover that overflows the right edge back on screen', () => {
    // Rightmost start that still fits: 390 - 12 - 320 = 58, so move -242.
    const view = renderPop(300, 320);
    expect(pop(view).style.right).toBe('242px');
  });

  it('leaves a popover that already fits alone', () => {
    const view = renderPop(40, 320);
    expect(pop(view).style.right).toBe('');
  });

  it('pins a popover wider than the screen to the gutter', () => {
    const view = renderPop(-200, 500);
    expect(pop(view).style.right).toBe('-212px');
  });

  it('does nothing before layout gives the popover a width', () => {
    const view = renderPop(0, 0);
    expect(pop(view).style.right).toBe('');
  });

  /** The CSS custom property is the single source for the gutter. */
  it('takes the gutter from the popover, not from a constant', () => {
    cssGutter = '20px';
    const view = renderPop(-40, 320);
    expect(pop(view).style.right).toBe('-60px');
  });

  it('un-clamps again when the viewport grows', () => {
    const view = renderPop(-40, 320);
    expect(pop(view).style.right).toBe('-52px');

    Object.defineProperty(document.documentElement, 'clientWidth', {
      value: 1440,
      configurable: true,
    });
    // Desktop: the panel is measured from its CSS default position again and
    // needs no correction at all.
    popBox = { left: 900, width: 320 };
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });

    expect(pop(view).style.right).toBe('');
  });

  it('re-clamps when a pinch-zoom moves the visible band', () => {
    const vv = {
      offsetLeft: 0,
      width: 390,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(window, 'visualViewport', {
      value: vv,
      configurable: true,
    });
    const view = renderPop(40, 320);
    expect(pop(view).style.right).toBe('');

    // Zoomed in: a narrower band, scrolled to the right.
    vv.offsetLeft = 100;
    vv.width = 200;
    const onResize = vv.addEventListener.mock.calls.find(
      ([type]) => type === 'resize',
    )?.[1] as () => void;
    act(() => {
      onResize();
    });

    // Widest fit inside 100..300 starts at 112 (it is wider than the band).
    expect(pop(view).style.right).toBe('-72px');
    Object.defineProperty(window, 'visualViewport', {
      value: undefined,
      configurable: true,
    });
  });

  /**
   * A custom property computes to the tokens as typed, so a non-px length
   * would `parseFloat` to a finite number in the WRONG unit — 0.75rem would
   * silently become 0.75 of a pixel.
   */
  it('falls back when the gutter is not an explicit px length', () => {
    cssGutter = '0.75rem';
    const view = renderPop(-40, 320);
    expect(pop(view).style.right).toBe('-52px');
  });

  /** A negative gutter would push the panel OUT — the opposite of the job. */
  it('falls back when the gutter is negative', () => {
    cssGutter = '-40px';
    const view = renderPop(-40, 320);
    expect(pop(view).style.right).toBe('-52px');
  });

  it('re-clamps when the popover itself changes width', () => {
    const observed: Element[] = [];
    let notify = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          notify = cb;
        }
        observe(el: Element) {
          observed.push(el);
        }
        disconnect = disconnect;
      },
    );

    const view = renderPop(40, 320);
    expect(observed).toContain(pop(view));
    expect(pop(view).style.right).toBe('');

    // A late web-font swap widens the panel past the screen: too wide to fit,
    // so it is pinned to the gutter — moved 28px LEFT of where it sat.
    popBox = { left: 40, width: 500 };
    act(() => {
      notify();
    });
    expect(pop(view).style.right).toBe('28px');

    view.unmount();
    expect(disconnect).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  /**
   * The three pickers open and close the same popover repeatedly. A closed
   * popover must not leave viewport listeners attached, and re-opening must
   * clamp again from scratch.
   */
  it('does nothing while closed, and clamps again on re-open', () => {
    const add = vi.spyOn(window, 'addEventListener');
    popBox = { left: -40, width: 320 };
    const view = render(<Harness open={false} />);

    expect(view.queryByTestId('pop')).toBeNull();
    expect(add.mock.calls.map(([type]) => type)).not.toContain(
      'orientationchange',
    );

    view.rerender(<Harness open />);
    expect((view.getByTestId('pop') as HTMLElement).style.right).toBe('-52px');
    add.mockRestore();
  });

  it('stops listening once the popover closes', () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    const view = renderPop(-40, 320);
    view.unmount();

    const removed = remove.mock.calls.map(([type]) => type);
    expect(removed).toContain('resize');
    expect(removed).toContain('orientationchange');
    remove.mockRestore();
  });
});
