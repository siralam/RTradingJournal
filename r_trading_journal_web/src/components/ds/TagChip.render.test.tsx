import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { TagChip } from './TagChip';

describe('TagChip inline --tag-hue', () => {
  it('sets --tag-hue from a hex color', () => {
    const { container } = render(<TagChip label="Green" color="#16a34a" />);
    const el = container.firstChild as HTMLElement;
    expect(el.style.getPropertyValue('--tag-hue')).toBe('142');
  });
  it('different colors produce different hues', () => {
    const { container: c1 } = render(<TagChip label="Blue" color="#2563eb" />);
    const { container: c2 } = render(<TagChip label="Red" color="#dc2626" />);
    const h1 = (c1.firstChild as HTMLElement).style.getPropertyValue('--tag-hue');
    const h2 = (c2.firstChild as HTMLElement).style.getPropertyValue('--tag-hue');
    expect(h1).not.toBe('');
    expect(h1).not.toBe(h2);
  });
});
