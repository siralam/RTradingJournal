import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PreviewFrame } from './PreviewFrame';

// jsdom has no layout: every size is 0. Give the frame and the stage the
// sizes a browser would measure. (Real browsers ignore the CSS scale in
// `clientWidth` / `offsetHeight` too.)
function fakeSizes(frameWidth: number, stageHeight: number) {
  const sizes: Record<string, (el: HTMLElement) => number> = {
    clientWidth: (el) => (el.classList.contains('lp-preview') ? frameWidth : 0),
    offsetHeight: (el) =>
      el.classList.contains('lp-preview-stage') ? stageHeight : 0,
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

describe('PreviewFrame', () => {
  const originalMatchMedia = window.matchMedia;
  let restore = () => {};
  afterEach(() => {
    restore();
    window.matchMedia = originalMatchMedia;
  });

  it('shrinks the stage to the frame width, and takes the shrunk height', () => {
    // A desktop screen: the stage is drawn 1280px wide.
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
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
});
