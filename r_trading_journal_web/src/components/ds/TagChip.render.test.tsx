import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { TagChip } from './TagChip';
import { TAG_DARK_INK } from './tag-hue';

describe('TagChip inline --tag-color', () => {
  it('sets --tag-color to the exact stored RGB', () => {
    const { container } = render(<TagChip label="Green" color="#16a34a" />);
    const el = container.firstChild as HTMLElement;
    expect(el.style.getPropertyValue('--tag-color')).toBe('rgb(22, 163, 74)');
  });

  it('picks white text on dark solid fills', () => {
    const { container } = render(
      <TagChip label="Blue" color="#2563eb" variant="solid" />,
    );
    const el = container.firstChild as HTMLElement;
    expect(el.style.getPropertyValue('--tag-contrast-fg')).toBe('#ffffff');
  });

  it('keeps page foreground on light solid fills', () => {
    const { container } = render(
      <TagChip label="Sand" color="#f5deb3" variant="solid" />,
    );
    const el = container.firstChild as HTMLElement;
    expect(el.style.getPropertyValue('--tag-contrast-fg')).toBe(TAG_DARK_INK);
  });

  it('different colors produce different fills', () => {
    const { container: c1 } = render(<TagChip label="Blue" color="#2563eb" />);
    const { container: c2 } = render(<TagChip label="Red" color="#dc2626" />);
    const f1 = (c1.firstChild as HTMLElement).style.getPropertyValue(
      '--tag-color',
    );
    const f2 = (c2.firstChild as HTMLElement).style.getPropertyValue(
      '--tag-color',
    );
    expect(f1).not.toBe('');
    expect(f1).not.toBe(f2);
  });
});
