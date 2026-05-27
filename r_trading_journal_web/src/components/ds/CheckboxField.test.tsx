import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CheckboxField } from './CheckboxField';

describe('CheckboxField', () => {
  it('renders title and description', () => {
    render(
      <CheckboxField
        id="test-cb"
        checked={false}
        onCheckedChange={vi.fn()}
        title="Enable feature"
        description="This enables the feature."
      />,
    );
    expect(screen.getByText('Enable feature')).toBeDefined();
    expect(screen.getByText('This enables the feature.')).toBeDefined();
  });

  it('renders without description', () => {
    render(
      <CheckboxField
        id="test-cb"
        checked={false}
        onCheckedChange={vi.fn()}
        title="Enable feature"
      />,
    );
    expect(screen.getByText('Enable feature')).toBeDefined();
  });

  it('label htmlFor links to checkbox id', () => {
    render(
      <CheckboxField
        id="link-test"
        checked={false}
        onCheckedChange={vi.fn()}
        title="Link test"
      />,
    );
    const label = screen.getByText('Link test');
    expect(
      label.getAttribute('for') ?? label.closest('label')?.getAttribute('for'),
    ).toBe('link-test');
  });

  it('calls onCheckedChange when clicked', () => {
    const handler = vi.fn();
    render(
      <CheckboxField
        id="click-test"
        checked={false}
        onCheckedChange={handler}
        title="Click test"
      />,
    );
    // Click the label — this should toggle the checkbox via htmlFor.
    fireEvent.click(screen.getByText('Click test'));
    expect(handler).toHaveBeenCalled();
  });

  it('does not fire onCheckedChange when disabled', () => {
    const handler = vi.fn();
    render(
      <CheckboxField
        id="disabled-test"
        checked={false}
        onCheckedChange={handler}
        title="Disabled"
        disabled
      />,
    );
    fireEvent.click(screen.getByText('Disabled'));
    expect(handler).not.toHaveBeenCalled();
  });
});
