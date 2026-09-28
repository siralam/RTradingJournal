import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PreviewFrame } from './PreviewFrame';

// jsdom has no layout: every size is 0. Give the frame and the stage the
// sizes a browser would measure. (Real browsers ignore the CSS scale in
// `clientWidth` / `offsetHeight` too.)
// `stageScrollHeight` is the height including what sticks out below the
// content (a browser gives the content height when nothing does).
function fakeSizes(
  frameWidth: number,
  stageHeight: number,
  stageScrollHeight = stageHeight,
) {
  const isStage = (el: HTMLElement) =>
    el.classList.contains('lp-preview-stage');
  const sizes: Record<string, (el: HTMLElement) => number> = {
    clientWidth: (el) => (el.classList.contains('lp-preview') ? frameWidth : 0),
    offsetHeight: (el) => (isStage(el) ? stageHeight : 0),
    scrollHeight: (el) => (isStage(el) ? stageScrollHeight : 0),
  };
  const proto = HTMLElement.prototype;
  // jsdom keeps some of these on HTMLElement and some further up (Element).
  const originals = Object.keys(sizes).map(
    (name) => [name, Object.getOwnPropertyDescriptor(proto, name)] as const,
  );
  for (const [name, size] of Object.entries(sizes)) {
    Object.defineProperty(proto, name, {
      configurable: true,
      get(this: HTMLElement) {
        return size(this);
      },
    });
  }
  return () => {
    for (const [name, original] of originals) {
      if (original) Object.defineProperty(proto, name, original);
      else delete (proto as unknown as Record<string, unknown>)[name];
    }
  };
}

/** A desktop screen: the stage is drawn 1280px wide. */
function setDesktopScreen() {
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

describe('PreviewFrame', () => {
  const originalMatchMedia = window.matchMedia;
  let restore = () => {};
  afterEach(() => {
    restore();
    window.matchMedia = originalMatchMedia;
  });

  it('shrinks the stage to the frame width, and takes the shrunk height', () => {
    setDesktopScreen();
    restore = fakeSizes(640, 900);
    const { container } = render(
      <PreviewFrame label="A picture">
        <p>content</p>
      </PreviewFrame>,
    );
    const frame = screen.getByRole('img', { name: 'A picture' });
    const stage = container.querySelector<HTMLElement>('.lp-preview-stage')!;
    expect(stage.style.width).toBe('1280px');
    expect(stage.style.transform).toBe('scale(0.5)');
    expect(stage.style.visibility).toBe('');
    expect(frame.style.height).toBe('450px');
  });

  it('grows to show what sticks out below the content, with some room', () => {
    // A tooltip hangs 100px under the content: the frame takes it plus
    // 16px of room, shrunk by half.
    setDesktopScreen();
    restore = fakeSizes(640, 900, 1000);
    render(
      <PreviewFrame label="A picture">
        <p>content</p>
      </PreviewFrame>,
    );
    expect(screen.getByRole('img', { name: 'A picture' }).style.height).toBe(
      '508px',
    );
  });

  it('with a focus, draws at real size and slides the focus into view', () => {
    setDesktopScreen();
    restore = fakeSizes(600, 900);
    // The focus sits from 900px to 1100px across the 1280px wide stage.
    const originalBox = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      return this.classList.contains('focus')
        ? new DOMRect(900, 0, 200, 50)
        : new DOMRect(0, 0, 0, 0);
    };
    try {
      const { container } = render(
        <PreviewFrame label="A picture" focus=".focus">
          <p className="focus">content</p>
        </PreviewFrame>,
      );
      const frame = screen.getByRole('img', { name: 'A picture' });
      const stage = container.querySelector<HTMLElement>('.lp-preview-stage')!;
      // Its middle (1000px) would need a 700px slide, but the stage ends
      // at 1280px, so the slide stops at 1280 - 600 = 680px.
      expect(stage.style.transform).toBe('translateX(-680px) scale(1)');
      expect(frame.style.height).toBe('900px');
      expect(frame.classList.contains('is-zoomed')).toBe(true);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalBox;
    }
  });
});
