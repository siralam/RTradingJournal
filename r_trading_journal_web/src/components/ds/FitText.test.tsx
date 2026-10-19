import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FitText } from './FitText';

/**
 * jsdom has no layout engine (scrollWidth/clientWidth are 0), so the
 * shrink-to-fit branch is exercised by stubbing the geometry getters with
 * mutable closures, then re-rendering (FitText re-fits on every commit).
 */
function stubGeometry(text: HTMLElement, container: HTMLElement) {
  const geo = { natural: 0, available: 0 };
  Object.defineProperty(text, 'scrollWidth', {
    configurable: true,
    get: () => geo.natural,
  });
  Object.defineProperty(container, 'clientWidth', {
    configurable: true,
    get: () => geo.available,
  });
  return geo;
}

function renderFitText(initial = 'value') {
  const view = render(<FitText maxFontSize={20}>{initial}</FitText>);
  const text = screen.getByText(initial);
  const geo = stubGeometry(text, text.parentElement!);
  return { view, text, geo };
}

describe('FitText', () => {
  it('keeps the max font size when the content fits', () => {
    const { view, text, geo } = renderFitText();
    geo.natural = 80;
    geo.available = 100;
    view.rerender(<FitText maxFontSize={20}>value</FitText>);
    expect(text.style.fontSize).toBe('20px');
  });

  it('shrinks proportionally when the content overflows', () => {
    const { view, text, geo } = renderFitText();
    geo.natural = 200;
    geo.available = 100;
    view.rerender(<FitText maxFontSize={20}>value</FitText>);
    // 20px × (100 / 200)
    expect(text.style.fontSize).toBe('10px');
  });

  it('grows back to the max when shorter content replaces long content', () => {
    const { view, text, geo } = renderFitText();
    geo.natural = 200;
    geo.available = 100;
    view.rerender(<FitText maxFontSize={20}>value</FitText>);
    expect(text.style.fontSize).toBe('10px');

    // The fit resets to max before measuring, so the shrunk size does not
    // stick once the content fits again.
    geo.natural = 60;
    view.rerender(<FitText maxFontSize={20}>ok</FitText>);
    expect(text.style.fontSize).toBe('20px');
  });

  it('leaves the max font size when geometry is unmeasurable (0)', () => {
    const { view, text, geo } = renderFitText();
    geo.natural = 0;
    geo.available = 0;
    view.rerender(<FitText maxFontSize={20}>value</FitText>);
    expect(text.style.fontSize).toBe('20px');
  });
});
